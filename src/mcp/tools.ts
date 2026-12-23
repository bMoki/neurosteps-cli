import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import { type BranchStatus, LOG_LINES_DEFAULT, LOG_LINES_MAX, type StatusResult } from "../core";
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
  /** Campo de input que responde antes as perguntas da operação; a dica aponta para ele quando não há quem responda. */
  answeredBy?: string;
}

const READ_ONLY: ToolAnnotations = { readOnlyHint: true, idempotentHint: true, openWorldHint: false };
const mutating = (annotations: Omit<ToolAnnotations, "readOnlyHint" | "destructiveHint">): ToolAnnotations =>
  ({ readOnlyHint: false, destructiveHint: false, ...annotations });

/** Dito nas tools longas: o `notifications/cancelled` não para a operação no núcleo. */
const LONG_RUNNING = "Se a chamada for interrompida, a operação segue até o fim: consulte `status` antes de repetir.";

/** Tool longa que pode perguntar se instala dependências: a descrição diz como decidir antes, e a dica aponta o campo. */
function askingDeps(sentences: string[]): Pick<McpTool, "description" | "answeredBy"> {
  return {
    description: [
      ...sentences,
      "Dependências que faltam: `installMissingDeps` decide (`ask`, o padrão, pergunta ao humano; `always` instala; `never` deixa faltando e lista em `depsMissing`).",
      LONG_RUNNING,
    ].join(" "),
    answeredBy: "installMissingDeps",
  };
}

export const MCP_TOOLS: McpTool[] = [
  {
    name: "status",
    operation: "status",
    description: [
      "Estado das Branches de workspace: o Estado de serviço de cada Serviço (banco, backend, frontend, manager, report-server: Rodando, Iniciando, Falhou ou Parado), o Apelido, as flags e o dia do último commit e do último uso do ns.",
      "Sem `branch`, devolve só esse resumo de todas as branches (Serviço ausente em `states` é o que a branch não tem); portas, URLs do Portless, sessões tmux, Repos, o motivo de um Serviço que Falhou e as datas completas só vêm com `branch`.",
      "Use antes de iniciar, parar ou repetir uma operação, para ver o estado real; para saber por que um Serviço Falhou, `logs`. Só lê: não sobe nem para nada.",
    ].join(" "),
    annotations: { title: "Status das branches", ...READ_ONLY },
    projection: (result, input) => projectStatus(result as StatusResult, typeof input.branch === "string"),
  },
  {
    name: "logs",
    operation: "logs",
    description: [
      "Lê o fim do Log de serviço de um Serviço (`service`: backend, frontend, manager ou report-server) de uma Branch de workspace: a saída do Serviço, sem as cores do terminal, gravada desde o último `start`.",
      `Use quando o \`status\` diz que um Serviço Falhou ou não sai de Iniciando: o \`status\` diz o estado, o \`logs\` diz por quê. \`lines\` (padrão ${LOG_LINES_DEFAULT}, até ${LOG_LINES_MAX}) limita as linhas; \`grep\` (expressão regular, sem diferenciar maiúsculas, ex.: \`error|exception\`) filtra antes de limitar.`,
      "Devolve `exists: false` se o Serviço nunca subiu por `start` (não há log); `truncated` diz se havia mais linhas que as devolvidas. O log do banco não está aqui. Só lê.",
    ].join(" "),
    annotations: { title: "Log de um Serviço", ...READ_ONLY },
  },
  {
    name: "prepare",
    operation: "prepare",
    ...askingDeps([
      "Prepara uma Branch de workspace para os Serviços subirem: aloca as portas, sobe o banco, registra os aliases do Portless e instala as dependências (reaproveitando as da master quando dá). Devolve o Plano de serviços, com portas, URLs e o comando de cada Serviço.",
      "Não põe nenhum Serviço no ar; para isso, use `start`, que já prepara antes. Use `prepare` quando o humano for subir os Serviços por conta própria (IDE, terminal) ou para preparar para testes.",
    ]),
    annotations: { title: "Preparar a branch", ...mutating({ idempotentHint: true, openWorldHint: true }) },
  },
  {
    name: "start",
    operation: "start",
    ...askingDeps([
      "Inicia uma Branch de workspace: prepara (como `prepare`) e sobe cada Serviço do Plano de serviços numa sessão tmux, que continua rodando depois que a chamada termina. Com `service`, sobe só aquele Serviço.",
      "Serviço que já atende na porta (subiu pelo terminal ou pela IDE) fica como está: não é reiniciado. Para reiniciar, `stop` antes.",
      "Devolve quando os Serviços foram disparados, não quando atendem: o backend leva minutos para ficar Rodando; acompanhe com `status` e a `branch`. Precisa de tmux.",
    ]),
    annotations: { title: "Iniciar a branch", ...mutating({ idempotentHint: true, openWorldHint: true }) },
  },
  {
    name: "stop",
    operation: "stop",
    description: [
      "Para os Serviços de uma Branch de workspace, ou só o `service` informado, venham de onde vierem (tmux, terminal, IDE): a identidade do Serviço é a porta.",
      "Sem `service`, para também o banco e tira os aliases do Portless. Não apaga dado nenhum: o banco volta como estava no próximo `start`.",
      "Não use para remover a branch, que fica para o terminal (`ns rm`). Depois, `status` para conferir.",
    ].join(" "),
    annotations: { title: "Parar Serviços", ...mutating({ idempotentHint: true, openWorldHint: false }) },
  },
  {
    name: "new",
    operation: "new",
    ...askingDeps([
      "Cria uma Branch de workspace nova: worktrees dos Repos (backend, frontend, docs e os `repos` opcionais, por padrão o manager), banco próprio e já prepara (como `prepare`). A branch git é a do remoto, se já existir; senão, sai de `baseBranch` (padrão: master).",
      "O manager, quando pedido, é obrigatório: se faltar, a branch não é criada. Os outros Repos opcionais que não entram não desfazem a branch: aparecem em `missingRepos`, e dá para incluí-los depois com `add_repo`.",
      "Não sobe os Serviços; depois, `start`. Para uma branch que já existe, use `start` ou `prepare`; para incluir um Repo numa branch existente, `add_repo`. `nickname` dá o Apelido.",
    ]),
    annotations: { title: "Criar uma branch", ...mutating({ idempotentHint: false, openWorldHint: true }) },
  },
  {
    name: "add_repo",
    operation: "addRepo",
    description: [
      "Inclui um Repo opcional (`repo`) numa Branch de workspace que já existe, com a worktree na mesma branch git (do remoto, se existir, ou criada a partir de `base`).",
      "Não use para criar a branch (isso é `new`, que já inclui os `repos` pedidos). Não instala as dependências nem sobe o Serviço do Repo; depois, `prepare` ou `start`.",
    ].join(" "),
    annotations: { title: "Incluir um Repo", ...mutating({ idempotentHint: false, openWorldHint: true }) },
  },
  {
    name: "pull",
    operation: "pull",
    description: [
      "Atualiza cada Repo de uma Branch de workspace com a Branch principal dele (`git pull` da `master` ou `main` do remoto para dentro da branch), não com a própria branch no remoto. Diz o resultado de cada Repo (`updated`, `up-to-date`, `conflict`, `skipped`, `failed`).",
      "Falha de um Repo não para os outros; conflito fica em aberto no Repo, com os arquivos listados, para o humano resolver.",
      "Não instala as dependências que mudaram; para isso, `deps` e `install_deps`, ou `prepare`.",
      LONG_RUNNING,
    ].join(" "),
    annotations: { title: "Atualizar os Repos", ...mutating({ idempotentHint: false, openWorldHint: true }) },
  },
  {
    name: "deps",
    operation: "deps",
    description: [
      "Diz, por Repo de uma Branch de workspace, o estado das dependências: `instaladas`, `da-master` (reaproveitadas e iguais ao que a branch declara), `da-master-divergentes` ou `faltando`. Só lê: não instala nada.",
      "Não precisa antes de `prepare` ou `start`, que já cuidam das dependências. Depois, `install_deps` no Repo `faltando` ou `da-master-divergentes`.",
    ].join(" "),
    annotations: { title: "Estado das dependências", ...READ_ONLY },
  },
  {
    name: "install_deps",
    operation: "installDeps",
    description: [
      "Instala as dependências de um Repo (`repo`) de uma Branch de workspace, sem perguntar. Não reinicia o Serviço do Repo: se ele estiver Rodando, pode precisar de `stop` e `start` para ver as dependências novas.",
      LONG_RUNNING,
    ].join(" "),
    annotations: { title: "Instalar dependências", ...mutating({ idempotentHint: true, openWorldHint: true }) },
  },
  {
    name: "set_nickname",
    operation: "setNickname",
    description: [
      "Dá, troca ou tira (`nickname` vazio) o Apelido de uma Branch de workspace. É só um rótulo para ver: não muda o nome da branch, a pasta, o banco, as portas nem as URLs.",
      "As outras tools continuam recebendo o nome da branch, nunca o Apelido; para achar a branch de um Apelido, `status`.",
    ].join(" "),
    annotations: { title: "Apelido da branch", ...mutating({ idempotentHint: true, openWorldHint: false }) },
  },
  {
    name: "snapshots",
    operation: "dbSnapshots",
    description: [
      "Lista os Snapshots do banco, agrupados pela branch de origem, inclusive os órfãos; com `branch`, só os daquela branch. Só lê.",
      "Cada um é endereçado pela Referência de snapshot `branch:nome`. Tirar, restaurar e remover snapshots ainda não são tools: pelo terminal (`ns db snapshot`, `ns db restore`, `ns db rm-snapshot`).",
    ].join(" "),
    annotations: { title: "Snapshots do banco", ...READ_ONLY },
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
