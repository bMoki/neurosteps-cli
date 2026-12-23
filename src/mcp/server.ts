import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import type { RequestHandlerExtra } from "@modelcontextprotocol/sdk/shared/protocol.js";
import {
  type CallToolRequest,
  type CallToolResult,
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
  type ServerNotification,
  type ServerRequest,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { type NsContext, type NsQuestion, NsError, applyWhenUnavailable, cancelado, createSilentContext, isNsError } from "../core";
import { progressLabel } from "../lib/progress";
import { RpcInputError, type NsOperations, parseInput } from "../rpc/operations";
import type { RpcErrorBody } from "../rpc/protocol";
import { toErrorBody } from "../rpc/server";
import { type Confirmation, MCP_TOOLS, type McpTool } from "./tools";

export interface McpServerDeps {
  version: string;
  logError?: (error: unknown) => void;
  /** Abortado quando o cliente fecha a entrada: pergunta aberta deixa de esperar resposta. */
  closing?: AbortSignal;
}

/**
 * Servidor do `ns mcp` (ADR 0004): cada tool chama uma operação do registro do `ns rpc`.
 * Erro de domínio e input inválido voltam como resultado com `isError`, para o modelo se corrigir;
 * só tool desconhecida é erro de protocolo. Tool destrutiva só chama a operação com o sim do humano.
 */
export function createMcpServer(operations: NsOperations, deps: McpServerDeps): Server {
  const { version, logError = () => {}, closing } = deps;
  const server = new Server({ name: "ns", version }, { capabilities: { tools: {} } });

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: MCP_TOOLS.map((tool): Tool => ({
      name: tool.name,
      description: tool.description,
      inputSchema: inputSchemaOf(operations[tool.operation].schema),
      annotations: tool.annotations,
    })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request, extra): Promise<CallToolResult> => {
    const tool = MCP_TOOLS.find(({ name }) => name === request.params.name);
    if (!tool) {
      throw new McpError(ErrorCode.InvalidParams, `Tool desconhecida: '${request.params.name}'.`);
    }
    const input = request.params.arguments ?? {};
    const operation = operations[tool.operation];
    const call: ToolCall = { server, tool, request, extra, logError, closing };
    try {
      const confirmed = tool.confirm
        ? await confirmWithHuman(call, tool.confirm, parseInput(operation.schema, input) as Record<string, unknown>, operations)
        : input;
      const result = await operation(confirmed, toolContext(call));
      return success(tool.projection ? tool.projection(result, input) : asRecord(result));
    } catch (error) {
      return failure(errorOf(error, tool, operation.schema, logError));
    }
  });

  return server;
}

/** Uma pergunta sem resposta do humano pode esperar; o timeout padrão do SDK (60 s) é curto para isso. */
const ELICITATION_TIMEOUT_MS = 10 * 60_000;

interface ToolCall {
  server: Server;
  tool: McpTool;
  request: CallToolRequest;
  extra: RequestHandlerExtra<ServerRequest, ServerNotification>;
  logError: (error: unknown) => void;
  closing?: AbortSignal;
}

/**
 * Progresso vira `notifications/progress`, se o cliente mandou `progressToken`; sem token, é descartado.
 * Pergunta vira elicitation de sim/não; sem elicitation, ou sem resposta, vale o `whenUnavailable`.
 * A operação ignora `notifications/cancelled`: termina, e o SDK descarta o resultado.
 */
function toolContext(call: ToolCall): NsContext {
  const { request, extra } = call;
  const progressToken = request.params._meta?.progressToken;
  let progress = 0;
  return {
    emit(event) {
      if (progressToken === undefined) return;
      progress++;
      extra
        .sendNotification({ method: "notifications/progress", params: { progressToken, progress, message: progressLabel(event) } })
        .catch(() => {});
    },
    ask: (question) => askHuman(call, question),
  };
}

/**
 * Sem resposta (cliente sem elicitation, chamada cancelada, entrada fechada, timeout), vale o
 * `whenUnavailable`. A dica do cancelamento, o campo de input que decide antes, entra em `errorOf`.
 */
async function askHuman(call: ToolCall, question: NsQuestion): Promise<boolean> {
  const { server, extra } = call;
  if (!canElicit(server)) return unanswered(question);
  const signal = call.closing ? AbortSignal.any([extra.signal, call.closing]) : extra.signal;
  const answer = await server
    .elicitInput(
      {
        message: question.message,
        requestedSchema: {
          type: "object",
          properties: { answer: { type: "boolean", title: "Sim", default: question.default } },
          required: ["answer"],
        },
      },
      { relatedRequestId: extra.requestId, timeout: ELICITATION_TIMEOUT_MS, signal },
    )
    .catch((error: unknown) => {
      if (!signal.aborted) call.logError(error);
      return undefined;
    });
  if (!answer) return unanswered(question);
  if (answer.action === "accept") return answer.content?.answer === true;
  if (answer.action === "decline") return false;
  throw cancelado(`Cancelado pelo humano: "${question.message}".`);
}

/**
 * Antes de uma tool destrutiva, mostra ao humano o que se perde e só segue com o sim dele. Sem
 * elicitation, recusa, cancelamento ou resposta, é `cancelado` e a operação não é chamada; a dica é
 * o mesmo comando no terminal. O agente não responde a uma elicitation, então não confirma por ele.
 * Devolve o input com o que a pergunta mostrou fixado, para a operação fazer o que o humano confirmou.
 */
async function confirmWithHuman(
  call: ToolCall,
  confirmation: Confirmation,
  input: Record<string, unknown>,
  operations: NsOperations,
): Promise<Record<string, unknown>> {
  const { question: message, input: confirmed } = await confirmation.preview(input, operations, createSilentContext());
  if (message === undefined) return confirmed;
  const hint = `Pelo terminal, onde o ns pergunta ao humano: ${confirmation.terminal(input)}`;
  if (!canElicit(call.server)) {
    throw cancelado("Nada foi feito: este cliente MCP não pergunta ao humano (sem elicitation), e o ns só faz isto com a confirmação dele.", hint);
  }
  const question: NsQuestion = { id: `${call.tool.name}.confirm`, message, default: false, whenUnavailable: "abort" };
  const accepted = await askHuman(call, question).catch((error: unknown) => {
    if (isNsError(error) && error.category === "cancelado") return false;
    throw error;
  });
  if (!accepted) throw cancelado("Nada foi feito: o humano não confirmou.", hint);
  return confirmed;
}

function canElicit(server: Server): boolean {
  return Boolean(server.getClientCapabilities()?.elicitation?.form);
}

/** Sem a dica do núcleo, que é de terminal ("rode em um terminal interativo"). */
function unanswered(question: NsQuestion): boolean {
  try {
    return applyWhenUnavailable(question);
  } catch (error) {
    if (error instanceof NsError && error.category === "cancelado") throw cancelado(error.message);
    throw error;
  }
}

function answerHint(tool: McpTool): string | undefined {
  return tool.answeredBy ? `Informe \`${tool.answeredBy}\` para decidir sem perguntar.` : undefined;
}

function inputSchemaOf(schema: z.ZodType): Tool["inputSchema"] {
  const { $schema: _, ...json } = z.toJSONSchema(schema, { io: "input" });
  return json as Tool["inputSchema"];
}

/**
 * O corpo de erro do `ns rpc`, com o que o modelo precisa para se corrigir: input inválido lista os
 * campos aceitos, erro interno diz que é do ns, e cancelamento de pergunta aponta o campo que decide
 * antes, mesmo quando a operação reescreveu a dica (o `new` diz que a branch foi criada).
 */
function errorOf(error: unknown, tool: McpTool, schema: z.ZodType, logError: (error: unknown) => void): RpcErrorBody {
  const body = toErrorBody(error, logError);
  if (error instanceof RpcInputError) {
    const fields = Object.keys(inputSchemaOf(schema).properties ?? {});
    return fields.length ? { ...body, hint: `Campos aceitos: ${fields.join(", ")}.` } : body;
  }
  const hint = answerHint(tool);
  if (body.category === "cancelado" && hint && !body.hint?.includes(hint)) {
    return { ...body, hint: body.hint ? `${body.hint} ${hint}` : hint };
  }
  return body.category === "interno" ? { ...body, message: `Erro interno do ns: ${body.message}` } : body;
}

function success(result: Record<string, unknown>): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result };
}

function failure(error: RpcErrorBody): CallToolResult {
  const text = error.hint ? `[${error.category}] ${error.message}\nDica: ${error.hint}` : `[${error.category}] ${error.message}`;
  return { isError: true, content: [{ type: "text", text }], structuredContent: { ...error } };
}

function asRecord(result: unknown): Record<string, unknown> {
  return typeof result === "object" && result !== null && !Array.isArray(result)
    ? (result as Record<string, unknown>)
    : { result: result ?? null };
}
