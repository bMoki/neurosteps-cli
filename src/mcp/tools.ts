import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import {
  type BranchStatus,
  type DbResetPreview,
  type DbRestorePreview,
  LOG_LINES_DEFAULT,
  LOG_LINES_MAX,
  type NsContext,
  type RmPreview,
  type Snapshot,
  type SnapshotGroup,
  type StatusResult,
  nullIfNotFound,
  uncommittedError,
} from "../core";
import { formatCommand } from "../lib/shell";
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
  /** Tool destrutiva: o adapter pergunta ao humano o que se perde antes de chamar a operação (ADR 0004). */
  confirm?: Confirmation;
}

type ToolInput = Record<string, any>;

/** O que a operação vai fazer: a pergunta ao humano e o input com o que ela mostra fixado (o `latest` resolvido). */
export interface Confirmed {
  question?: string;   // sem ela, não há o que se perder, e a operação segue sem perguntar
  input: ToolInput;
}

export interface Confirmation {
  /** Monta a pergunta com os previews do registro, a partir do input já validado. */
  preview: (input: ToolInput, operations: NsOperations, ctx: NsContext) => Promise<Confirmed>;
  /** O mesmo comando no terminal, onde o ns também pergunta: a dica quando o humano não confirma. */
  terminal: (input: ToolInput) => string;
}

const READ_ONLY: ToolAnnotations = { readOnlyHint: true, idempotentHint: true, openWorldHint: false };
const mutating = (annotations: Omit<ToolAnnotations, "readOnlyHint" | "destructiveHint">): ToolAnnotations =>
  ({ readOnlyHint: false, destructiveHint: false, ...annotations });
const destructive = (annotations: Pick<ToolAnnotations, "title" | "idempotentHint">): ToolAnnotations =>
  ({ readOnlyHint: false, destructiveHint: true, openWorldHint: false, ...annotations });

/** Dito nas tools destrutivas: sem a confirmação do humano, nada acontece, e o agente não insiste. */
const CONFIRMED = "Sem a confirmação (cliente sem elicitation, ou humano que recusa), nada é feito e volta `cancelado`: não repita a chamada; passe ao humano o comando de terminal da dica.";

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
      "Não use para remover a branch, que é `rm`. Depois, `status` para conferir.",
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
      "Cada um é endereçado pela Referência de snapshot `branch:nome`, que o `restore` aceita. Para tirar, `snapshot`; para remover, `rm_snapshot`.",
    ].join(" "),
    annotations: { title: "Snapshots do banco", ...READ_ONLY },
  },
  {
    name: "snapshot",
    operation: "dbSnapshot",
    description: [
      "Tira um Snapshot do banco de uma Branch de workspace com o nome `name`: para o banco por alguns segundos, copia o volume e sobe o banco de novo. Devolve a Referência de snapshot `branch:nome`, que o `restore` aceita.",
      "Nome que a branch já usa é `conflito`, sem pergunta; com `replace: true`, o ns mostra ao humano o snapshot que será substituído e pede a confirmação dele.",
      CONFIRMED,
    ].join(" "),
    annotations: destructive({ title: "Tirar um Snapshot", idempotentHint: false }),
    confirm: {
      preview: async (input, operations, ctx) => {
        const { branch, name, replace } = input;
        // `latest` é recusado pela operação; aqui apontaria para outro Snapshot.
        if (!replace || name === "latest") return { input };
        const existing = (await operations.dbSnapshotFind({ branch, name }, ctx).catch(nullIfNotFound)) as Snapshot | null;
        // Sem o que substituir, segue sem `replace`: um snapshot de mesmo nome criado depois vira `conflito`, não é sobrescrito.
        if (!existing) return { input: { ...input, replace: false } };
        return {
          question: confirmQuestion(`Substituir o snapshot ${existing.ref}?`, [
            `Tirado em ${formatDateTime(existing.createdAt)}; o banco atual de ${branch} vai no lugar dele.`,
            "O que ele guarda hoje se perde.",
          ]),
          input,
        };
      },
      terminal: ({ branch, name }) => formatCommand(["ns", "db", "snapshot", branch, name]),
    },
  },
  {
    name: "restore",
    operation: "dbRestore",
    description: [
      "Substitui o banco de uma Branch de workspace (`branch`) por um Snapshot (`ref`). `ref` é a Referência de snapshot `branch:nome`, que pode ser de outra branch; sem `:`, é um snapshot da própria branch; `latest` no lugar do nome é o mais recente.",
      "O banco atual se perde: antes, o ns mostra ao humano o snapshot e o banco substituído e pede a confirmação dele. Só mexe no banco: os Serviços seguem como estão.",
      "Para achar a `ref`, `snapshots`; para guardar o banco atual antes, `snapshot`.",
      CONFIRMED,
    ].join(" "),
    annotations: destructive({ title: "Restaurar um Snapshot", idempotentHint: true }),
    confirm: {
      preview: async ({ branch, ref }, operations, ctx) => {
        const { volume, snapshot } = (await operations.dbRestorePreview({ branch, ref }, ctx)) as DbRestorePreview;
        return {
          question: confirmQuestion(`Restaurar o snapshot ${snapshot.ref} em ${branch}?`, [
            `Snapshot tirado em ${formatDateTime(snapshot.createdAt)}.`,
            `O banco atual de ${branch} (volume ${volume}) é substituído e se perde.`,
          ]),
          input: { branch, ref: snapshot.ref },
        };
      },
      terminal: ({ branch, ref }) => formatCommand(["ns", "db", "restore", branch, ref]),
    },
  },
  {
    name: "rm_snapshot",
    operation: "dbRmSnapshot",
    description: [
      "Remove um Snapshot (`name`, ou `latest`) de uma `branch` de origem, que pode já ter sido removida (snapshot órfão): apaga o volume, sem volta.",
      "Antes, o ns mostra ao humano o snapshot e pede a confirmação dele. Para ver os snapshots, inclusive os órfãos, `snapshots`.",
      CONFIRMED,
    ].join(" "),
    annotations: destructive({ title: "Remover um Snapshot", idempotentHint: false }),
    confirm: {
      preview: async ({ branch, name }, operations, ctx) => {
        const snapshot = (await operations.dbSnapshotFind({ branch, name }, ctx)) as Snapshot;
        return {
          question: confirmQuestion(`Remover o snapshot ${snapshot.ref}?`, [
            `Tirado em ${formatDateTime(snapshot.createdAt)}.`,
            `O volume ${snapshot.volume} é apagado, sem volta.`,
          ]),
          input: { branch, name: snapshot.name },
        };
      },
      terminal: ({ branch, name }) => formatCommand(["ns", "db", "rm-snapshot", branch, name]),
    },
  },
  {
    name: "db_reset",
    operation: "dbReset",
    description: [
      "Recria do zero o banco de uma Branch de workspace: apaga o volume e o recria como cópia do volume semente, o banco inicial de toda branch. Os Snapshots da branch ficam.",
      "Os dados da branch se perdem: antes, o ns mostra ao humano o banco que será apagado e pede a confirmação dele.",
      "Para guardar o banco atual antes, `snapshot`; para voltar a um estado salvo, e não ao inicial, `restore`. Precisa do Docker rodando.",
      CONFIRMED,
      LONG_RUNNING,
    ].join(" "),
    annotations: destructive({ title: "Recriar o banco", idempotentHint: true }),
    confirm: {
      preview: async (input, operations, ctx) => {
        const { volume, seedVolume } = (await operations.dbResetPreview({ branch: input.branch }, ctx)) as DbResetPreview;
        return {
          question: confirmQuestion(`Recriar o banco de ${input.branch}?`, [
            `O banco atual (volume ${volume}) é apagado e volta como cópia do volume semente ${seedVolume}.`,
            "Os snapshots da branch ficam.",
          ]),
          input,
        };
      },
      terminal: ({ branch }) => formatCommand(["ns", "db", "reset", branch]),
    },
  },
  {
    name: "rm",
    operation: "rm",
    description: [
      "Remove uma Branch de workspace: para os Serviços e o banco, e tira os aliases do Portless, as worktrees, as branches locais, os logs e a pasta. O banco (volume) e os Snapshots ficam, a não ser com `purge: true`.",
      "Antes, o ns mostra ao humano o que se perde e pede a confirmação dele. Repo com alterações não commitadas impede a remoção (`pre-condicao`), sem perguntar.",
      "Não use para só parar os Serviços, que é `stop`.",
      CONFIRMED,
    ].join(" "),
    annotations: destructive({ title: "Remover a branch", idempotentHint: false }),
    confirm: {
      preview: async (input, operations, ctx) => {
        const preview = (await operations.rmPreview({ branch: input.branch }, ctx)) as RmPreview;
        // A operação recusaria depois da pergunta: recusa antes, sem perguntar.
        if (preview.uncommitted.length > 0) throw uncommittedError(input.branch, preview.uncommitted);
        const [group] = (await operations.dbSnapshots({ branch: input.branch }, ctx)) as SnapshotGroup[];
        return { question: rmQuestion(preview, group?.snapshots ?? [], input.purge), input };
      },
      terminal: ({ branch, purge }) => formatCommand(["ns", "rm", branch, ...(purge ? ["--purge"] : [])]),
    },
  },
];

/** O que Remover branch apaga, e o que acontece com o banco e os Snapshots, com e sem `purge`. */
function rmQuestion(preview: RmPreview, snapshots: Snapshot[], purge: boolean): string {
  const refs = snapshots.map(({ ref }) => ref);
  const listed = refs.length > 0 ? `${refs.length === 1 ? "o snapshot" : `os ${refs.length} snapshots`} dela (${refs.join(", ")})` : "";
  const database = purge
    ? `Com purge, também o banco (volume ${preview.volume})${listed && ` e ${listed}`}, sem volta.`
    : `O banco (volume ${preview.volume}) fica${listed && `, e ${listed} ${refs.length === 1 ? "fica órfão" : "ficam órfãos"}`}.`;
  return confirmQuestion(`Remover a branch ${preview.branch}?`, [
    `Saem a pasta, as worktrees, as branches locais (${preview.repos.join(", ")}) e os logs.`,
    database,
  ]);
}

/** A pergunta numa linha curta e até dois itens curtos com o que se perde: o porquê está em docs/plans/mcp/02-adapter.md. */
function confirmQuestion(title: string, consequences: [string] | [string, string]): string {
  return [title, ...consequences.map((line) => `- ${line}`)].join("\n");
}

/** Dia e hora de uma data ISO, como o humano lê. */
function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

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
