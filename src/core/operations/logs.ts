import { branchExists as defaultBranchExists, resolveServiceLogFile } from "../../lib/config";
import { stripTerminalCodes } from "../../lib/services";
import type { NsContext } from "../context";
import { naoEncontrado, preCondicao } from "../errors";
import type { ServiceId } from "./prepare";

export const LOG_LINES_DEFAULT = 200;
export const LOG_LINES_MAX = 2000;

export interface LogsInput {
  branch: string;
  service: ServiceId;
  lines?: number;                       // 1–LOG_LINES_MAX, padrão LOG_LINES_DEFAULT
  grep?: string;                        // expressão regular, sem diferenciar maiúsculas; filtra antes de cortar
}

export interface LogsResult {
  branch: string;
  service: ServiceId;
  file: string;                         // o Log de serviço que o Plano de serviços fixa
  exists: boolean;                      // false: o Serviço nunca subiu, e não há log
  lines: string[];                      // as últimas `lines` linhas, ou as últimas que casam com `grep`
  total: number;                        // quantas linhas havia (com `grep`, quantas casavam)
  truncated: boolean;                   // havia mais que as devolvidas
}

export interface LogsDeps {
  branchExists: typeof defaultBranchExists;
}

const defaultDeps: LogsDeps = { branchExists: defaultBranchExists };

/**
 * O fim do Log de serviço de um Serviço da branch, sem os códigos de cor e de cursor.
 * Lê o arquivo em pedaços e guarda só as últimas linhas: a memória não cresce com o log.
 * O arquivo inteiro passa pela leitura, porque `total` e `grep` precisam dele.
 * Serviço sem log (nunca subiu, ou a branch não o tem) não é erro: volta vazio, com `exists: false`.
 */
export async function runLogs(
  input: LogsInput,
  _ctx: NsContext,
  overrides: Partial<LogsDeps> = {},
): Promise<LogsResult> {
  const deps = { ...defaultDeps, ...overrides };
  if (!deps.branchExists(input.branch)) {
    throw naoEncontrado(`Worktree '${input.branch}' não encontrada`, "Veja as branches com: ns status");
  }
  const limit = input.lines ?? LOG_LINES_DEFAULT;
  if (!Number.isInteger(limit) || limit < 1 || limit > LOG_LINES_MAX) {
    throw preCondicao(`O número de linhas precisa ser um inteiro de 1 a ${LOG_LINES_MAX}`);
  }
  const matches = matcherOf(input.grep);
  const file = resolveServiceLogFile(input.branch, input.service);
  const log = Bun.file(file);
  const base = { branch: input.branch, service: input.service, file };
  if (!(await log.exists())) return { ...base, exists: false, lines: [], total: 0, truncated: false };

  const { lines, total } = await tailOf(log.stream(), limit, matches);
  return { ...base, exists: true, lines, total, truncated: total > lines.length };
}

/** Sem `grep`, nada filtra: as linhas só são limpas no fim, as que ficam. */
function matcherOf(grep: string | undefined): ((line: string) => boolean) | undefined {
  if (!grep) return undefined;
  try {
    const pattern = new RegExp(grep, "i");
    return (line) => pattern.test(line);
  } catch {
    throw preCondicao(`Expressão inválida em grep: ${grep}`, "Para buscar o texto literal, escape os caracteres especiais com \\.");
  }
}

/** As últimas `limit` linhas que casam, e quantas casavam ao todo. */
async function tailOf(
  stream: ReadableStream<Uint8Array>,
  limit: number,
  matches: ((line: string) => boolean) | undefined,
): Promise<{ lines: string[]; total: number }> {
  let kept: string[] = [];
  let total = 0;
  const take = (raw: string) => {
    const line = matches ? visibleLine(raw) : raw;
    if (matches && !matches(line)) return;
    total++;
    kept.push(line);
    // Corta de vez em quando, e não a cada linha: `shift` num array grande custa caro.
    if (kept.length >= limit * 2) kept = kept.slice(-limit);
  };

  const decoder = new TextDecoder();
  let rest = "";
  for await (const chunk of stream) {
    const parts = (rest + decoder.decode(chunk, { stream: true })).split("\n");
    rest = afterLastOverwrite(parts.pop() ?? "");
    parts.forEach(take);
  }
  rest += decoder.decode();
  if (rest) take(rest);
  const lines = kept.slice(-limit);
  return { lines: matches ? lines : lines.map(visibleLine), total };
}

/**
 * O que o terminal mostraria da linha: sem códigos de cor e de cursor, e só o texto depois do
 * último `\r`, que volta ao começo da linha e é escrito por cima (barras de progresso).
 */
function visibleLine(raw: string): string {
  const line = stripTerminalCodes(raw).replace(/\r$/, "");
  return line.slice(line.lastIndexOf("\r") + 1).trimEnd();
}

/**
 * Linha ainda sem `\n`: descarta o que já foi escrito por cima, para uma barra de progresso que
 * nunca quebra a linha não crescer sem limite. O `\r` no fim fica, porque pode ser o de um `\r\n`.
 */
function afterLastOverwrite(partial: string): string {
  const cut = partial.lastIndexOf("\r", partial.length - 2);
  return cut >= 0 ? partial.slice(cut + 1) : partial;
}
