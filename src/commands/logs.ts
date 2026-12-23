import { Command, InvalidArgumentError } from "commander";
import { LOG_LINES_DEFAULT, LOG_LINES_MAX, type LogsDeps, type ServiceId, createSilentContext, runLogs } from "../core";
import { SERVICE_IDS } from "../lib/config";
import { hint, warn } from "../lib/logger";

interface LogsOptions {
  lines?: number;
  grep?: string;
}

export function logsCommand(): Command {
  return new Command("logs")
    .description("Mostra o fim do log de um serviço da branch (a saída gravada desde o último ns start)")
    .argument("<branch>", "nome da branch")
    .argument("<serviço>", `serviço (${SERVICE_IDS.join(", ")})`, parseService)
    .option("-n, --lines <n>", `quantas linhas, de 1 a ${LOG_LINES_MAX} (padrão: ${LOG_LINES_DEFAULT})`, Number)
    .option("-g, --grep <regex>", "só as linhas que casam com a expressão, sem diferenciar maiúsculas")
    .action((branch: string, service: ServiceId, opts: LogsOptions) => logsAction(branch, service, opts));
}

/** As linhas vão para o stdout, para o `|` funcionar; o resto, para o stderr. */
export async function logsAction(
  branch: string,
  service: ServiceId,
  opts: LogsOptions,
  deps: Partial<LogsDeps> = {},
): Promise<void> {
  const result = await runLogs({ branch, service, ...opts }, createSilentContext(), deps);
  if (!result.exists) {
    warn(`Não há log do ${service} de ${branch} em ${result.file}: ele nunca subiu pelo ns start, ou a branch não o tem`);
    return;
  }
  for (const line of result.lines) console.log(line);
  if (result.truncated) hint(`Últimas ${result.lines.length} de ${result.total} linhas. Log completo: ${result.file}`);
  else if (result.total === 0) hint(opts.grep ? `Nenhuma linha casa com '${opts.grep}' em ${result.file}` : `Log vazio: ${result.file}`);
}

function parseService(value: string): ServiceId {
  if (!(SERVICE_IDS as readonly string[]).includes(value)) {
    throw new InvalidArgumentError(`Serviço desconhecido: ${value} (use ${SERVICE_IDS.join(", ")})`);
  }
  return value as ServiceId;
}
