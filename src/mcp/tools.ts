import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import type { BranchStatus, StatusResult } from "../core";
import type { NsOperations } from "../rpc/operations";

/**
 * Uma tool do `ns mcp`: metadado do adapter por cima de uma operação do registro.
 * A projeção pode tirar campos e mudar o formato do resultado, nunca calcular dado novo (ADR 0004).
 */
export interface McpTool {
  name: string;
  operation: keyof NsOperations;
  description: string;
  annotations: ToolAnnotations;
  projection?: (result: unknown, input: Record<string, unknown>) => Record<string, unknown>;
}

const READ_ONLY: ToolAnnotations = { readOnlyHint: true, idempotentHint: true, openWorldHint: false };

export const MCP_TOOLS: McpTool[] = [
  {
    name: "status",
    operation: "status",
    description: [
      "Estado das Branches de workspace: o Estado de serviço de cada Serviço (banco, backend, frontend, manager, report-server: Rodando, Iniciando, Falhou ou Parado), o Apelido, as flags e o dia do último commit e do último uso do ns.",
      "Sem `branch`, devolve só esse resumo de todas as branches (Serviço ausente em `states` é o que a branch não tem); portas, URLs do Portless, sessões tmux, Repos, o motivo de um Serviço que Falhou e as datas completas só vêm com `branch`.",
      "Use antes de iniciar, parar ou repetir uma operação, para ver o estado real. Só lê: não sobe nem para nada.",
    ].join(" "),
    annotations: { title: "Status das branches", ...READ_ONLY },
    projection: (result, input) => projectStatus(result as StatusResult, typeof input.branch === "string"),
  },
];

/**
 * Sem `branch`, o resumo de cada branch; com `branch`, o detalhe dela. Sai o que duplica `states` e `flags`.
 * O resumo é enxuto para caber no contexto do agente com dezenas de branches: sem campos nulos
 * (Serviço nulo é o que não existe na branch), datas só com o dia e sem `createdAt`.
 */
export function projectStatus(result: StatusResult, detail: boolean): Record<string, unknown> {
  if (detail) {
    const [branch] = result.branches;
    return branch ? statusDetail(branch) : {};
  }
  return { branches: result.branches.map(statusSummary) };
}

function statusSummary(status: BranchStatus) {
  return withoutNulls({
    branch: status.branch,
    nickname: status.nickname,
    states: withoutNulls(status.services),
    flags: status.flags,
    lastCommitAt: dayOf(status.lastCommitAt),
    lastCliUsedAt: dayOf(status.lastCliUsedAt),
  });
}

function statusDetail(status: BranchStatus) {
  const { services, stale: _stale, repos, ...rest } = status;
  return {
    ...rest,
    states: services,
    repos: Object.fromEntries(repos.map(({ repo, gitBranch }) => [repo, gitBranch])),
  };
}

/** `AAAA-MM-DD` de uma data ISO. */
function dayOf(iso: string | null): string | null {
  return iso?.slice(0, "AAAA-MM-DD".length) ?? null;
}

function withoutNulls<T extends object>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([, field]) => field !== null)) as Partial<T>;
}
