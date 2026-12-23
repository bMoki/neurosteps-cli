import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  type CallToolResult,
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { type NsContext, applyWhenUnavailable } from "../core";
import { RpcInputError, type NsOperations } from "../rpc/operations";
import type { RpcErrorBody } from "../rpc/protocol";
import { toErrorBody } from "../rpc/server";
import { MCP_TOOLS, type McpTool } from "./tools";

export interface McpServerDeps {
  version: string;
  logError?: (error: unknown) => void;
  tools?: McpTool[];
}

/**
 * Servidor do `ns mcp` (ADR 0004): cada tool chama uma operação do registro do `ns rpc`.
 * Erro de domínio e input inválido voltam como resultado com `isError`, para o modelo se corrigir;
 * só tool desconhecida é erro de protocolo.
 */
export function createMcpServer(operations: NsOperations, deps: McpServerDeps): Server {
  const { version, logError = () => {}, tools = MCP_TOOLS } = deps;
  const server = new Server({ name: "ns", version }, { capabilities: { tools: {} } });

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: tools.map((tool): Tool => ({
      name: tool.name,
      description: tool.description,
      inputSchema: inputSchemaOf(operations[tool.operation].schema),
      annotations: tool.annotations,
    })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request): Promise<CallToolResult> => {
    const tool = tools.find(({ name }) => name === request.params.name);
    if (!tool) {
      throw new McpError(ErrorCode.InvalidParams, `Tool desconhecida: '${request.params.name}'.`);
    }
    const input = request.params.arguments ?? {};
    try {
      const result = await operations[tool.operation](input, silentContext());
      return success(tool.projection ? tool.projection(result, input) : asRecord(result));
    } catch (error) {
      return failure(errorOf(error, operations[tool.operation].schema, logError));
    }
  });

  return server;
}

/** Progresso e perguntas ainda não chegam ao cliente: perguntas caem no `whenUnavailable`. */
function silentContext(): NsContext {
  return {
    emit() {},
    ask: async (question) => applyWhenUnavailable(question),
  };
}

function inputSchemaOf(schema: z.ZodType): Tool["inputSchema"] {
  const { $schema: _, ...json } = z.toJSONSchema(schema, { io: "input" });
  return json as Tool["inputSchema"];
}

/**
 * O corpo de erro do `ns rpc`, com o que o modelo precisa para se corrigir: input inválido lista os
 * campos aceitos, e erro interno diz que é do ns.
 */
function errorOf(error: unknown, schema: z.ZodType, logError: (error: unknown) => void): RpcErrorBody {
  const body = toErrorBody(error, logError);
  if (error instanceof RpcInputError) {
    const fields = Object.keys(inputSchemaOf(schema).properties ?? {});
    return fields.length ? { ...body, hint: `Campos aceitos: ${fields.join(", ")}.` } : body;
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
