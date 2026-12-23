import { z } from "zod";
import {
  DEPS_REPOS,
  LOG_LINES_DEFAULT,
  LOG_LINES_MAX,
  OPTIONAL_REPOS,
  type NsContext,
  type PrepareInput,
  type PrepareResult,
  type ServiceId,
  ferramentaExterna,
  preCondicao,
  runAddRepo as defaultRunAddRepo,
  runDbOpen as defaultRunDbOpen,
  runDbReset as defaultRunDbReset,
  runDbResetPreview as defaultRunDbResetPreview,
  runDbRestore as defaultRunDbRestore,
  runDbRestorePreview as defaultRunDbRestorePreview,
  runDbRmSnapshot as defaultRunDbRmSnapshot,
  runDbSnapshot as defaultRunDbSnapshot,
  runDbSnapshotFind as defaultRunDbSnapshotFind,
  runDbSnapshots as defaultRunDbSnapshots,
  runDepsStatus as defaultRunDepsStatus,
  runInstallDeps as defaultRunInstallDeps,
  runLogs as defaultRunLogs,
  runNew as defaultRunNew,
  runPrepare as defaultRunPrepare,
  runPull as defaultRunPull,
  runRm as defaultRunRm,
  runRmPreview as defaultRunRmPreview,
  runSetNickname as defaultRunSetNickname,
  runStatus as defaultRunStatus,
  runStop as defaultRunStop,
  servicesToStart,
} from "../core";
import { SERVICE_IDS } from "../lib/config";
import { isConfigured } from "../lib/env";
import { listListeningPorts } from "../lib/ports";
import { hasTmux, startService } from "../lib/services";
import { exec } from "../lib/shell";
import { describeIssues } from "./protocol";

/** Uma operação servida pelo `ns rpc`. Recebe o `input` cru da mensagem e valida por conta própria. */
export type RpcOperation = (input: unknown, ctx: NsContext) => Promise<unknown>;

export type RpcOperations = Record<string, RpcOperation>;

/** Operação que carrega o schema com que valida o input, para outro adapter (o `ns mcp`) publicá-lo. */
export type ValidatedOperation = RpcOperation & { readonly schema: z.ZodType };

/** Input que não passa no schema da operação. O servidor o devolve como erro de protocolo. */
export class RpcInputError extends Error {}

/** O `input` cru validado pelo schema, com os padrões aplicados. */
export function parseInput<I>(schema: z.ZodType<I>, raw: unknown): I {
  const parsed = schema.safeParse(raw ?? {});
  if (!parsed.success) {
    throw new RpcInputError(`Input inválido: ${describeIssues(parsed.error)}`);
  }
  return parsed.data;
}

/** Valida o `input` com o schema antes de chamar a operação. */
export function withInput<I>(
  schema: z.ZodType<I>,
  run: (input: I, ctx: NsContext) => Promise<unknown>,
): ValidatedOperation {
  const operation: RpcOperation = async (raw, ctx) => run(parseInput(schema, raw), ctx);
  return Object.assign(operation, { schema });
}

export interface RpcOperationDeps {
  runStatus: typeof defaultRunStatus;
  runPrepare: typeof defaultRunPrepare;
  runStop: typeof defaultRunStop;
  runNew: typeof defaultRunNew;
  runAddRepo: typeof defaultRunAddRepo;
  runPull: typeof defaultRunPull;
  runRmPreview: typeof defaultRunRmPreview;
  runRm: typeof defaultRunRm;
  runDbOpen: typeof defaultRunDbOpen;
  runDepsStatus: typeof defaultRunDepsStatus;
  runInstallDeps: typeof defaultRunInstallDeps;
  runDbSnapshots: typeof defaultRunDbSnapshots;
  runDbSnapshot: typeof defaultRunDbSnapshot;
  runDbSnapshotFind: typeof defaultRunDbSnapshotFind;
  runDbRestorePreview: typeof defaultRunDbRestorePreview;
  runDbRestore: typeof defaultRunDbRestore;
  runDbRmSnapshot: typeof defaultRunDbRmSnapshot;
  runSetNickname: typeof defaultRunSetNickname;
  runLogs: typeof defaultRunLogs;
  runDbResetPreview: typeof defaultRunDbResetPreview;
  runDbReset: typeof defaultRunDbReset;
  runTmux: typeof exec;
  listListeningPorts: () => Promise<Set<number>>;
}

/** Operações do núcleo servidas pelo `ns rpc`. Cada operação migrada para o núcleo entra aqui. */
export function createRpcOperations(deps: Partial<RpcOperationDeps> = {}) {
  const runStatus = deps.runStatus ?? defaultRunStatus;
  const runPrepare = deps.runPrepare ?? defaultRunPrepare;
  const runStop = deps.runStop ?? defaultRunStop;
  const runNew = deps.runNew ?? defaultRunNew;
  const runAddRepo = deps.runAddRepo ?? defaultRunAddRepo;
  const runPull = deps.runPull ?? defaultRunPull;
  const runRmPreview = deps.runRmPreview ?? defaultRunRmPreview;
  const runRm = deps.runRm ?? defaultRunRm;
  const runDbOpen = deps.runDbOpen ?? defaultRunDbOpen;
  const runDepsStatus = deps.runDepsStatus ?? defaultRunDepsStatus;
  const runInstallDeps = deps.runInstallDeps ?? defaultRunInstallDeps;
  const runDbSnapshots = deps.runDbSnapshots ?? defaultRunDbSnapshots;
  const runDbSnapshot = deps.runDbSnapshot ?? defaultRunDbSnapshot;
  const runDbSnapshotFind = deps.runDbSnapshotFind ?? defaultRunDbSnapshotFind;
  const runDbRestorePreview = deps.runDbRestorePreview ?? defaultRunDbRestorePreview;
  const runDbRestore = deps.runDbRestore ?? defaultRunDbRestore;
  const runDbRmSnapshot = deps.runDbRmSnapshot ?? defaultRunDbRmSnapshot;
  const runSetNickname = deps.runSetNickname ?? defaultRunSetNickname;
  const runLogs = deps.runLogs ?? defaultRunLogs;
  const runDbResetPreview = deps.runDbResetPreview ?? defaultRunDbResetPreview;
  const runDbReset = deps.runDbReset ?? defaultRunDbReset;
  const runTmux = deps.runTmux ?? exec;
  const listening = deps.listListeningPorts ?? (() => listListeningPorts());
  const installMissingDeps = z.enum(["always", "ask", "never"]).default("ask");
  const prepareInput = z.strictObject({
    branch: z.string().min(1),
    withManager: z.boolean().optional(),
    withReportServer: z.boolean().optional(),
    installMissingDeps,
  });
  const service = z.enum(SERVICE_IDS).optional();

  return {
    status: withInput(
      z.strictObject({ branch: z.string().min(1).optional() }),
      (input, ctx) => runStatus(input, ctx),
    ),
    prepare: withInput(prepareInput, (input, ctx) => runPrepare(input, ctx)),
    start: withInput(
      prepareInput.extend({ service }),
      ({ service, ...input }, ctx) => startBranch(input, service, ctx, { runPrepare, runTmux, listening }),
    ),
    stop: withInput(
      z.strictObject({ branch: z.string().min(1), service }),
      (input, ctx) => runStop(input, ctx),
    ),
    new: withInput(
      z.strictObject({
        branch: z.string().min(1),
        baseBranch: z.string().min(1).optional(),
        repos: z.array(z.enum(OPTIONAL_REPOS)).default(["manager"]),
        installMissingDeps,
        nickname: z.string().optional(),
      }),
      (input, ctx) => runNew(input, ctx),
    ),
    addRepo: withInput(
      z.strictObject({ branch: z.string().min(1), repo: z.enum(OPTIONAL_REPOS), base: z.string().min(1).optional() }),
      (input, ctx) => runAddRepo(input, ctx),
    ),
    deps: withInput(
      z.strictObject({ branch: z.string().min(1) }),
      (input, ctx) => runDepsStatus(input, ctx),
    ),
    installDeps: withInput(
      z.strictObject({ branch: z.string().min(1), repo: z.enum(DEPS_REPOS) }),
      (input, ctx) => runInstallDeps(input, ctx),
    ),
    pull: withInput(
      z.strictObject({ branch: z.string().min(1) }),
      (input, ctx) => runPull(input, ctx),
    ),
    rmPreview: withInput(
      z.strictObject({ branch: z.string().min(1) }),
      (input, ctx) => runRmPreview(input, ctx),
    ),
    // Sem `force`: pelo adapter, alterações não commitadas sempre bloqueiam a remoção.
    rm: withInput(
      z.strictObject({ branch: z.string().min(1), purge: z.boolean().default(false) }),
      (input, ctx) => runRm(input, ctx),
    ),
    // Sem `app`: pelo adapter abre sempre o app configurado no ns.
    dbOpen: withInput(
      z.strictObject({ branch: z.string().min(1) }),
      (input, ctx) => runDbOpen(input, ctx),
    ),
    dbSnapshots: withInput(
      z.strictObject({ branch: z.string().min(1).optional() }),
      (input, ctx) => runDbSnapshots(input, ctx),
    ),
    // `name` obrigatório: pelo adapter, o nome é sempre pedido ao desenvolvedor.
    // Nome repetido é `conflito`; o adapter confirma com o desenvolvedor antes de pedir `replace`.
    dbSnapshot: withInput(
      z.strictObject({ branch: z.string().min(1), name: z.string().min(1), replace: z.boolean().default(false) }),
      (input, ctx) => runDbSnapshot(input, ctx),
    ),
    // Acha um Snapshot da branch pelo nome, ou `latest`: o que o adapter mostra antes de remover ou substituir.
    dbSnapshotFind: withInput(
      z.strictObject({ branch: z.string().min(1), name: z.string().min(1) }),
      (input, ctx) => runDbSnapshotFind(input, ctx),
    ),
    dbRestorePreview: withInput(
      z.strictObject({ branch: z.string().min(1), ref: z.string().min(1) }),
      (input, ctx) => runDbRestorePreview(input, ctx),
    ),
    dbRestore: withInput(
      z.strictObject({ branch: z.string().min(1), ref: z.string().min(1) }),
      (input, ctx) => runDbRestore(input, ctx),
    ),
    dbRmSnapshot: withInput(
      z.strictObject({ branch: z.string().min(1), name: z.string().min(1) }),
      (input, ctx) => runDbRmSnapshot(input, ctx),
    ),
    dbResetPreview: withInput(
      z.strictObject({ branch: z.string().min(1) }),
      (input, ctx) => runDbResetPreview(input, ctx),
    ),
    // Sem confirmação: quem confirma é o adapter, com o `dbResetPreview`.
    dbReset: withInput(
      z.strictObject({ branch: z.string().min(1) }),
      (input, ctx) => runDbReset(input, ctx),
    ),
    // Vazio tira o Apelido; o tamanho é conferido pelo núcleo, depois de normalizar.
    setNickname: withInput(
      z.strictObject({ branch: z.string().min(1), nickname: z.string() }),
      (input, ctx) => runSetNickname(input, ctx),
    ),
    logs: withInput(
      z.strictObject({
        branch: z.string().min(1),
        service: z.enum(SERVICE_IDS),
        lines: z.number().int().min(1).max(LOG_LINES_MAX).default(LOG_LINES_DEFAULT),
        grep: z.string().min(1).optional(),
      }),
      (input, ctx) => runLogs(input, ctx),
    ),
  } satisfies Record<string, ValidatedOperation>;
}

export type NsOperations = ReturnType<typeof createRpcOperations>;

/** As operações que um adapter de protocolo serve: as do registro, ou, sem `ns init`, cada uma respondendo o erro. */
export function servedOperations(): NsOperations {
  return isConfigured() ? createRpcOperations() : unconfigured(createRpcOperations());
}

/**
 * Sem configuração, o `ns rpc` e o `ns mcp` sobem mesmo assim e respondem cada operação com o erro,
 * em vez de morrer calados. O schema de input fica, para o `ns mcp` continuar listando as tools.
 */
export function unconfigured<T extends RpcOperations>(operations: T): { [K in keyof T]: T[K] & RpcOperation } {
  const failing = (operation: RpcOperation): RpcOperation => {
    const fail: RpcOperation = async () => {
      throw preCondicao("CLI não configurado.", "Rode 'ns init' para configurar.");
    };
    return "schema" in operation ? Object.assign(fail, { schema: operation.schema }) : fail;
  };
  return Object.fromEntries(Object.entries(operations).map(([op, operation]) => [op, failing(operation)])) as { [K in keyof T]: T[K] & RpcOperation };
}


/**
 * Iniciar: Preparar e subir o Plano de serviços em sessões tmux, como o `ns start`, mas sem
 * abrir janelas. Sem tmux não há como o Serviço sobreviver ao cliente, então nem prepara.
 * Serviço que já atende na porta (subiu pelo terminal, pela IDE) fica como está.
 * Com `service`, sobe só aquele Serviço; a branch é preparada do mesmo jeito, porque o
 * Serviço precisa do banco e dos aliases.
 */
async function startBranch(
  input: PrepareInput,
  service: ServiceId | undefined,
  ctx: NsContext,
  deps: Pick<RpcOperationDeps, "runPrepare" | "runTmux"> & { listening: () => Promise<Set<number>> },
): Promise<PrepareResult> {
  const { runPrepare, runTmux } = deps;
  if (!(await hasTmux(runTmux))) {
    throw preCondicao("tmux não encontrado: os Serviços precisam dele para continuar rodando.", "Instale com: brew install tmux");
  }
  const result = await runPrepare(input, ctx);
  const planned = servicesToStart(result, service);
  const listening = await deps.listening();
  for (const plan of planned.filter(({ port }) => !listening.has(port))) {
    ctx.emit({ step: `start:${plan.id}`, label: `Iniciando ${plan.label}...` });
    await startService(plan, runTmux).catch((error) => {
      throw ferramentaExterna(error instanceof Error ? error.message : String(error), { cause: error });
    });
  }
  return result;
}
