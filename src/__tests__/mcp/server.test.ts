import { describe, expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { type ElicitRequest, ElicitRequestSchema, type ElicitResult } from "@modelcontextprotocol/sdk/types.js";
import {
  type BranchStatus,
  type NsQuestion,
  type PrepareResult,
  type Snapshot,
  type StatusResult,
  cancelado,
  naoEncontrado,
} from "../../core";
import { createMcpServer } from "../../mcp/server";
import { type NsOperations, type RpcOperationDeps, createRpcOperations, unconfigured } from "../../rpc/operations";

interface ConnectOptions {
  logError?: (error: unknown) => void;
  closing?: AbortSignal;
  /** Responde as elicitations como o humano; sem ele, o cliente não declara elicitation. */
  elicit?: (request: ElicitRequest["params"]) => ElicitResult | Promise<ElicitResult>;
}

async function connect(operations: NsOperations, options: ConnectOptions = {}) {
  const { elicit, ...deps } = options;
  const server = createMcpServer(operations, { version: "9.9.9", ...deps });
  const client = new Client({ name: "teste", version: "0" }, { capabilities: elicit ? { elicitation: {} } : {} });
  if (elicit) client.setRequestHandler(ElicitRequestSchema, (request) => elicit(request.params));
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return client;
}

const withDeps = (deps: Partial<RpcOperationDeps>) => connect(createRpcOperations(deps));

function branchStatus(overrides: Partial<BranchStatus> = {}): BranchStatus {
  return {
    branch: "NS-1433",
    nickname: "agenda-recorrente",
    slug: "ns-1433",
    path: "/w/NS-1433",
    dbContainer: "ns-1433-db",
    ports: { db: 5438, backend: 8084, frontend: 3015, manager: 3016 },
    services: { db: "rodando", backend: "falhou", frontend: "rodando", manager: "parado", reportServer: null },
    aliases: { backend: "ns-1433.api", frontend: "ns-1433", manager: "ns-1433.manager" },
    urls: { backend: "https://ns-1433.api.localhost/api", frontend: "https://ns-1433.localhost" },
    sessions: { backend: "ns-ns-1433-backend", frontend: "ns-ns-1433-frontend", manager: "ns-ns-1433-manager" },
    errors: { backend: "Port 8084 already in use" },
    repos: [{ repo: "backend", gitBranch: "NS-1433" }, { repo: "frontend", gitBranch: null }],
    flags: ["stale"],
    stale: true,
    lastCommitAt: "2026-12-01T10:00:00.000Z",
    lastCliUsedAt: null,
    createdAt: "2026-11-30T09:00:00.000Z",
    ...overrides,
  };
}

const status = (...branches: BranchStatus[]): StatusResult => ({ worktreesDir: "/w", baseRepos: [{ repo: "backend", path: "/b" }], branches });

const prepared = (branch = "NS-1433"): PrepareResult => ({
  branch,
  ports: { db: 5438, backend: 8084, frontend: 3015 },
  urls: { backend: "https://ns-1433.api.localhost/api", frontend: "https://ns-1433.localhost" },
  services: [],
  depsInstalled: [],
  depsReused: [],
  depsMissing: [],
});

const INSTALL_DEPS: NsQuestion = {
  id: "prepare.install-deps.frontend",
  message: "node_modules do frontend não encontrado. Instalar dependências agora?",
  default: true,
  whenUnavailable: "default",
};

/** Um `prepare` que faz a pergunta e devolve a resposta em `depsInstalled`. */
const askingPrepare = (question: NsQuestion): Partial<RpcOperationDeps> => ({
  runPrepare: async (input, ctx) => ({ ...prepared(input.branch), depsInstalled: (await ctx.ask(question)) ? ["frontend"] : [] }),
});

const textOf = (result: Awaited<ReturnType<Client["callTool"]>>) => (result.content as Array<{ text: string }>)[0]!.text;

describe("ns mcp: tools", () => {
  test("lista as tools com as annotations da tabela do plano", async () => {
    const client = await withDeps({});
    const { tools } = await client.listTools();

    const table = Object.fromEntries(tools.map(({ name, annotations: a }) =>
      [name, [a?.readOnlyHint, a?.destructiveHint, a?.idempotentHint, a?.openWorldHint]]));
    expect(table).toEqual({
      status: [true, undefined, true, false],
      logs: [true, undefined, true, false],
      prepare: [false, false, true, true],
      start: [false, false, true, true],
      stop: [false, false, true, false],
      new: [false, false, false, true],
      add_repo: [false, false, false, true],
      pull: [false, false, false, true],
      deps: [true, undefined, true, false],
      install_deps: [false, false, true, true],
      set_nickname: [false, false, true, false],
      snapshots: [true, undefined, true, false],
      snapshot: [false, true, false, false],
      restore: [false, true, true, false],
      rm_snapshot: [false, true, false, false],
      db_reset: [false, true, true, false],
      rm: [false, true, false, false],
    });
    expect(tools.every((tool) => tool.description && tool.annotations?.title)).toBe(true);
  });

  test("as descrições dizem o que a tool não faz e, nas longas, o que fazer depois de uma interrupção", async () => {
    const client = await withDeps({});
    const { tools } = await client.listTools();
    const description = (name: string) => tools.find((tool) => tool.name === name)!.description!;

    expect(description("prepare")).toContain("Não põe nenhum Serviço no ar");
    expect(description("start")).toContain("Serviço que já atende na porta (subiu pelo terminal ou pela IDE) fica como está");
    for (const name of ["new", "start", "prepare", "install_deps", "pull", "db_reset"]) {
      expect(description(name)).toContain("consulte `status` antes de repetir");
    }
  });

  test("lista o schema de input do registro", async () => {
    const client = await withDeps({});
    const { tools } = await client.listTools();

    const tool = tools.find(({ name }) => name === "status");
    expect(tool!.description).toContain("só vêm com `branch`");
    expect(tool!.inputSchema).toMatchObject({
      type: "object",
      properties: { branch: { type: "string", minLength: 1 } },
      additionalProperties: false,
    });
    expect(tool!.inputSchema.required).toBeUndefined();
  });

  test("o servidor se apresenta como ns, com a versão do binário", async () => {
    const client = await withDeps({});
    expect(client.getServerVersion()).toEqual({ name: "ns", version: "9.9.9" });
  });
});

describe("ns mcp: status", () => {
  test("sem branch, devolve só o resumo de cada branch, sem nulos e com as datas só no dia", async () => {
    const client = await withDeps({ runStatus: async () => status(branchStatus()) });
    const result = await client.callTool({ name: "status", arguments: {} });

    expect(result.isError).toBeUndefined();
    expect(result.structuredContent).toEqual({
      branches: [{
        branch: "NS-1433",
        nickname: "agenda-recorrente",
        states: { db: "rodando", backend: "falhou", frontend: "rodando", manager: "parado" },
        flags: ["stale"],
        lastCommitAt: "2026-12-01",
      }],
    });
    expect(result.content).toEqual([{ type: "text", text: JSON.stringify(result.structuredContent) }]);
  });

  test("com branch, devolve o detalhe sem o que duplica states e flags, e repos como mapa", async () => {
    const calls: unknown[] = [];
    const client = await withDeps({ runStatus: async (input) => { calls.push(input); return status(branchStatus()); } });
    const result = await client.callTool({ name: "status", arguments: { branch: "NS-1433" } });

    expect(calls).toEqual([{ branch: "NS-1433" }]);
    const detail = result.structuredContent as Record<string, unknown>;
    expect(detail).toMatchObject({
      branch: "NS-1433",
      ports: { db: 5438, backend: 8084 },
      urls: { frontend: "https://ns-1433.localhost" },
      states: { backend: "falhou" },
      errors: { backend: "Port 8084 already in use" },
      repos: { backend: "NS-1433", frontend: null },
      flags: ["stale"],
    });
    expect(detail).toMatchObject({ lastCommitAt: "2026-12-01T10:00:00.000Z", createdAt: "2026-11-30T09:00:00.000Z" });
    expect(detail).not.toHaveProperty("stale");
    expect(detail).not.toHaveProperty("services");
    expect(detail).not.toHaveProperty("worktreesDir");
  });

  test("a lista de 40 branches fica abaixo de 8 KB", async () => {
    const many = Array.from({ length: 40 }, (_, i) => branchStatus({ branch: `NS-${1400 + i}`, nickname: `apelido-${i}` }));
    const client = await withDeps({ runStatus: async () => status(...many) });
    const result = await client.callTool({ name: "status", arguments: {} });

    const [content] = result.content as Array<{ text: string }>;
    expect(content!.text.length).toBeLessThan(8 * 1024);
  });
});

describe("ns mcp: erros", () => {
  test("NsError volta como isError, com a categoria e a dica", async () => {
    const client = await withDeps({
      runStatus: async () => { throw naoEncontrado("Worktree não encontrada para 'x'", "Rode 'ns status' para ver as branches disponíveis."); },
    });
    const result = await client.callTool({ name: "status", arguments: { branch: "x" } });

    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{
      type: "text",
      text: "[nao-encontrado] Worktree não encontrada para 'x'\nDica: Rode 'ns status' para ver as branches disponíveis.",
    }]);
    expect(result.structuredContent).toEqual({
      category: "nao-encontrado",
      message: "Worktree não encontrada para 'x'",
      hint: "Rode 'ns status' para ver as branches disponíveis.",
    });
  });

  test("input inválido volta como isError, com o campo, e a operação não é chamada", async () => {
    let called = false;
    const client = await withDeps({ runStatus: async () => { called = true; return status(); } });

    const wrongType = await client.callTool({ name: "status", arguments: { branch: 42 } });
    const unknownField = await client.callTool({ name: "status", arguments: { brnach: "x" } });

    expect(wrongType.isError).toBe(true);
    expect((wrongType.content as Array<{ text: string }>)[0]!.text).toStartWith("[protocolo] Input inválido: branch:");
    expect((unknownField.content as Array<{ text: string }>)[0]!.text).toContain("brnach");
    expect(unknownField.structuredContent).toMatchObject({ category: "protocolo", hint: "Campos aceitos: branch." });
    expect(called).toBe(false);
  });

  test("input inválido de enum diz os valores aceitos", async () => {
    const client = await withDeps({});

    const result = await client.callTool({ name: "stop", arguments: { branch: "x", service: "db" } });

    expect(result.isError).toBe(true);
    const [content] = result.content as Array<{ text: string }>;
    expect(content!.text).toContain("service:");
    expect(content!.text).toContain('"report-server"');
  });

  test("erro que não é NsError volta como erro interno, com o stack no log, e o servidor segue", async () => {
    const logged: unknown[] = [];
    let calls = 0;
    const client = await connect(createRpcOperations({
      runStatus: async () => {
        calls++;
        if (calls === 1) throw new TypeError("boom");
        return status();
      },
    }), { logError: (error) => logged.push(error) });

    const failed = await client.callTool({ name: "status", arguments: {} });
    const next = await client.callTool({ name: "status", arguments: {} });

    expect(failed.isError).toBe(true);
    expect(failed.structuredContent).toEqual({ category: "interno", message: "Erro interno do ns: boom" });
    expect(logged).toHaveLength(1);
    expect(logged[0]).toBeInstanceOf(TypeError);
    expect(next.structuredContent).toEqual({ branches: [] });
  });

  test("tool desconhecida é erro de protocolo", async () => {
    const client = await withDeps({});
    await expect(client.callTool({ name: "deploy", arguments: {} })).rejects.toThrow("Tool desconhecida");
  });

  test("sem configuração, lista as tools e status responde pre-condicao com a dica de ns init", async () => {
    const client = await connect(unconfigured(createRpcOperations()));

    const { tools } = await client.listTools();
    const result = await client.callTool({ name: "status", arguments: {} });

    expect(tools[0]!.inputSchema.properties).toHaveProperty("branch");
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toEqual({
      category: "pre-condicao",
      message: "CLI não configurado.",
      hint: "Rode 'ns init' para configurar.",
    });
  });
});

describe("ns mcp: progresso", () => {
  test("com progressToken, cada evento do núcleo chega como notifications/progress", async () => {
    const client = await withDeps({
      runPrepare: async (input, ctx) => {
        ctx.emit({ step: "database:start", label: "Iniciando PostgreSQL..." });
        ctx.emit({ step: "prepare:deps", label: "Instalando dependências do frontend...", index: 2, total: 3 });
        return prepared(input.branch);
      },
    });
    const progress: Array<{ progress: number; message?: string }> = [];

    const result = await client.callTool({ name: "prepare", arguments: { branch: "NS-1433" } }, undefined, {
      onprogress: ({ progress: step, message }) => progress.push({ progress: step, message }),
    });

    expect(result.isError).toBeUndefined();
    expect(progress).toEqual([
      { progress: 1, message: "Iniciando PostgreSQL..." },
      { progress: 2, message: "[2/3] Instalando dependências do frontend..." },
    ]);
  });

  test("sem progressToken, os eventos são descartados", async () => {
    const client = await withDeps({
      runPrepare: async (input, ctx) => {
        ctx.emit({ step: "database:start", label: "Iniciando PostgreSQL..." });
        return prepared(input.branch);
      },
    });
    const notifications: unknown[] = [];
    client.fallbackNotificationHandler = async (notification) => { notifications.push(notification); };

    const result = await client.callTool({ name: "prepare", arguments: { branch: "NS-1433" } });

    expect(result.structuredContent).toMatchObject({ branch: "NS-1433" });
    expect(notifications).toEqual([]);
  });
});

describe("ns mcp: perguntas", () => {
  test("ctx.ask vira elicitation sem campos, em que aceitar e recusar são o sim e o não, e a resposta chega ao núcleo", async () => {
    const asked: ElicitRequest["params"][] = [];
    const client = await connect(createRpcOperations(askingPrepare(INSTALL_DEPS)), {
      elicit: (request) => { asked.push(request); return { action: "decline" }; },
    });

    const result = await client.callTool({ name: "prepare", arguments: { branch: "NS-1433" } });

    expect(asked).toEqual([expect.objectContaining({ message: INSTALL_DEPS.message, requestedSchema: { type: "object", properties: {} } })]);
    expect(result.structuredContent).toMatchObject({ depsInstalled: [] });
  });

  test("aceita instala; recusada vale não", async () => {
    const answers: ElicitResult[] = [{ action: "accept" }, { action: "decline" }];
    const client = await connect(createRpcOperations(askingPrepare(INSTALL_DEPS)), { elicit: () => answers.shift()! });

    const accepted = await client.callTool({ name: "prepare", arguments: { branch: "NS-1433" } });
    const declined = await client.callTool({ name: "prepare", arguments: { branch: "NS-1433" } });

    expect(accepted.structuredContent).toMatchObject({ depsInstalled: ["frontend"] });
    expect(declined.structuredContent).toMatchObject({ depsInstalled: [] });
  });

  test("elicitation cancelada pelo humano cancela a operação, com a dica do campo que decide antes", async () => {
    const client = await connect(createRpcOperations(askingPrepare(INSTALL_DEPS)), { elicit: () => ({ action: "cancel" }) });

    const result = await client.callTool({ name: "prepare", arguments: { branch: "NS-1433" } });

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      category: "cancelado",
      hint: "Informe `installMissingDeps` para decidir sem perguntar.",
    });
  });

  test("sem elicitation no cliente, vale o whenUnavailable da pergunta", async () => {
    const client = await withDeps(askingPrepare(INSTALL_DEPS));

    const result = await client.callTool({ name: "prepare", arguments: { branch: "NS-1433" } });

    expect(result.structuredContent).toMatchObject({ depsInstalled: ["frontend"] });
  });

  test("sem elicitation, pergunta que aborta cancela com a dica do campo que decide antes, mesmo quando a operação reescreve a dica", async () => {
    const question = { ...INSTALL_DEPS, whenUnavailable: "abort" } as const;
    // Como o núcleo do `new`: o erro do prepare sobe com a dica de que a branch foi criada.
    const client = await withDeps({
      runNew: async (_input, ctx) => {
        await ctx.ask(question).catch((error) => { throw cancelado(error.message, "A branch foi criada. Para preparar de novo: ns prepare NS-1433"); });
        throw new Error("não chega aqui");
      },
    });

    const result = await client.callTool({ name: "new", arguments: { branch: "NS-1433" } });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toStartWith("[cancelado] Cancelado: não há como responder");
    expect(result.structuredContent).toMatchObject({
      hint: "A branch foi criada. Para preparar de novo: ns prepare NS-1433 Informe `installMissingDeps` para decidir sem perguntar.",
    });
  });

  test("sem elicitation, a dica de terminal do núcleo dá lugar à do campo que decide antes", async () => {
    const client = await withDeps(askingPrepare({ ...INSTALL_DEPS, whenUnavailable: "abort" }));

    const result = await client.callTool({ name: "prepare", arguments: { branch: "NS-1433" } });

    expect(result.structuredContent).toMatchObject({ category: "cancelado", hint: "Informe `installMissingDeps` para decidir sem perguntar." });
  });

  test("quando o cliente fecha a entrada, a pergunta aberta deixa de esperar e vale o whenUnavailable", async () => {
    const closing = new AbortController();
    const asked = Promise.withResolvers<void>();
    const client = await connect(createRpcOperations(askingPrepare(INSTALL_DEPS)), {
      closing: closing.signal,
      elicit: () => { asked.resolve(); return new Promise<ElicitResult>(() => {}); },
    });

    const call = client.callTool({ name: "prepare", arguments: { branch: "NS-1433" } });
    await asked.promise;
    closing.abort();

    expect((await call).structuredContent).toMatchObject({ depsInstalled: ["frontend"] });
  });

  test("elicitation que falha no cliente vai para o log e vale o whenUnavailable", async () => {
    const logged: unknown[] = [];
    const client = await connect(createRpcOperations(askingPrepare(INSTALL_DEPS)), {
      logError: (error) => logged.push(error),
      elicit: () => { throw new Error("sem tela para perguntar"); },
    });

    const result = await client.callTool({ name: "prepare", arguments: { branch: "NS-1433" } });

    expect(result.structuredContent).toMatchObject({ depsInstalled: ["frontend"] });
    expect(logged).toHaveLength(1);
  });
});

describe("ns mcp: interrupção", () => {
  test("notifications/cancelled não interrompe a operação: ela termina e o resultado é descartado", async () => {
    let release!: () => void;
    let finished = false;
    const started = Promise.withResolvers<void>();
    const client = await withDeps({
      runPull: async (input) => {
        started.resolve();
        await new Promise<void>((resolve) => { release = resolve; });
        finished = true;
        return { branch: input.branch, repos: [] };
      },
    });
    const abort = new AbortController();

    const call = client.callTool({ name: "pull", arguments: { branch: "NS-1433" } }, undefined, { signal: abort.signal });
    await started.promise;
    abort.abort("interrompido");
    await expect(call).rejects.toThrow();
    release();
    await Bun.sleep(0);

    expect(finished).toBe(true);
    expect((await client.listTools()).tools).not.toHaveLength(0);
  });
});

describe("ns mcp: logs", () => {
  test("a descrição liga o logs ao status: o status diz o estado, o logs diz por quê", async () => {
    const client = await withDeps({});
    const { tools } = await client.listTools();
    const description = (name: string) => tools.find((tool) => tool.name === name)!.description!;

    expect(description("logs")).toContain("o `status` diz o estado, o `logs` diz por quê");
    expect(description("status")).toContain("para saber por que um Serviço Falhou, `logs`");
  });

  test("devolve as linhas do núcleo; Serviço sem log não é erro", async () => {
    const client = await withDeps({
      runLogs: async (input) => ({ branch: input.branch, service: input.service, file: "/s/NS-1433/manager.log", exists: false, lines: [], total: 0, truncated: false }),
    });

    const result = await client.callTool({ name: "logs", arguments: { branch: "NS-1433", service: "manager" } });

    expect(result.isError).toBeUndefined();
    expect(result.structuredContent).toEqual({ branch: "NS-1433", service: "manager", file: "/s/NS-1433/manager.log", exists: false, lines: [], total: 0, truncated: false });
  });

  test("branch inexistente volta como nao-encontrado; serviço fora do Plano de serviços, com os valores aceitos", async () => {
    const client = await withDeps({ runLogs: async () => { throw naoEncontrado("Worktree 'NS-9' não encontrada", "Veja as branches com: ns status"); } });

    const missing = await client.callTool({ name: "logs", arguments: { branch: "NS-9", service: "backend" } });
    const db = await client.callTool({ name: "logs", arguments: { branch: "NS-9", service: "db" } });

    expect(missing.structuredContent).toMatchObject({ category: "nao-encontrado" });
    expect(db.isError).toBe(true);
    expect(textOf(db)).toContain("backend");
  });
});

describe("ns mcp: start", () => {
  test("sem tmux, responde pre-condicao antes de preparar", async () => {
    let preparedBranch = false;
    const client = await withDeps({
      runTmux: async () => { throw new Error("tmux: command not found"); },
      runPrepare: async (input) => { preparedBranch = true; return prepared(input.branch); },
    });

    const result = await client.callTool({ name: "start", arguments: { branch: "NS-1433" } });

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({ category: "pre-condicao", hint: "Instale com: brew install tmux" });
    expect(preparedBranch).toBe(false);
  });
});

const SNAPSHOT: Snapshot = { branch: "NS-1433", name: "antes", ref: "NS-1433:antes", createdAt: "2026-12-20T13:30:00.000Z", volume: "vol-antes" };

/** Os previews do registro e as operações destrutivas, que anotam em `calls` quando são chamadas. */
function destructiveDeps(calls: string[]): Partial<RpcOperationDeps> {
  return {
    runRmPreview: async ({ branch }) => ({ branch, path: "/w/NS-1433", repos: ["backend", "frontend"], volume: "db-1433", uncommitted: [] }),
    runDbSnapshots: async () => [{ branch: "NS-1433", orphan: false, snapshots: [SNAPSHOT] }],
    runDbSnapshotFind: async () => SNAPSHOT,
    runDbRestorePreview: async ({ branch }) => ({ branch, volume: "db-1433", snapshot: { ...SNAPSHOT, branch: "master", ref: "master:seed" } }),
    runDbResetPreview: async ({ branch }) => ({ branch, volume: "db-1433", seedVolume: "seed-vol" }),
    runRm: async ({ branch, purge = false }) => { calls.push("rm"); return { branch, purged: purge }; },
    runDbRestore: async ({ branch }) => { calls.push("dbRestore"); return { branch, volume: "db-1433", snapshot: SNAPSHOT }; },
    runDbRmSnapshot: async () => { calls.push("dbRmSnapshot"); return SNAPSHOT; },
    runDbSnapshot: async () => { calls.push("dbSnapshot"); return SNAPSHOT; },
    runDbReset: async ({ branch }) => { calls.push("dbReset"); return { branch, volume: "db-1433", seedVolume: "seed-vol" }; },
  };
}

/** Cada tool destrutiva: input, operação, comando de terminal da dica e o que a pergunta precisa dizer. */
const DESTRUCTIVE = [
  ["rm", { branch: "NS-1433" }, "rm", "ns rm NS-1433", ["Remover a branch NS-1433?", "branches locais (backend, frontend)", "O banco (volume db-1433) fica", "o snapshot dela (NS-1433:antes) fica órfão"]],
  ["restore", { branch: "NS-1433", ref: "master:seed" }, "dbRestore", "ns db restore NS-1433 master:seed", ["Restaurar o snapshot master:seed", "em NS-1433?", "(volume db-1433) é substituído e se perde"]],
  ["rm_snapshot", { branch: "NS-1433", name: "antes" }, "dbRmSnapshot", "ns db rm-snapshot NS-1433 antes", ["Remover o snapshot NS-1433:antes", "volume vol-antes é apagado"]],
  ["snapshot", { branch: "NS-1433", name: "antes", replace: true }, "dbSnapshot", "ns db snapshot NS-1433 antes", ["Substituir o snapshot NS-1433:antes", "O que ele guarda hoje se perde"]],
  ["db_reset", { branch: "NS-1433" }, "dbReset", "ns db reset NS-1433", ["Recriar o banco de NS-1433?", "(volume db-1433) é apagado", "volume semente seed-vol"]],
] as const;

describe("ns mcp: tools destrutivas", () => {
  test.each(DESTRUCTIVE)("%s sem elicitation no cliente: cancelado com o comando de terminal, e a operação não é chamada", async (name, args, _op, terminal) => {
    const calls: string[] = [];
    const client = await withDeps(destructiveDeps(calls));

    const result = await client.callTool({ name, arguments: args });

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({ category: "cancelado", hint: `Pelo terminal, onde o ns pergunta ao humano: ${terminal}` });
    expect(textOf(result)).toContain("sem elicitation");
    expect(calls).toEqual([]);
  });

  test.each(DESTRUCTIVE)("%s recusada ou cancelada: cancelado, e a operação não é chamada", async (name, args) => {
    const calls: string[] = [];
    const answers: ElicitResult[] = [{ action: "decline" }, { action: "cancel" }];
    const client = await connect(createRpcOperations(destructiveDeps(calls)), { elicit: () => answers.shift()! });

    for (let i = 0; i < 2; i++) {
      const result = await client.callTool({ name, arguments: args });
      expect(result.structuredContent).toMatchObject({ category: "cancelado", message: "Nada foi feito: o humano não confirmou." });
    }
    expect(calls).toEqual([]);
  });

  test.each(DESTRUCTIVE)("%s aceita: a pergunta diz o que se perde em até três linhas, e a operação é chamada uma vez", async (name, args, op, _terminal, lost) => {
    const calls: string[] = [];
    const asked: string[] = [];
    const client = await connect(createRpcOperations(destructiveDeps(calls)), {
      elicit: ({ message }) => { asked.push(message); return { action: "accept" }; },
    });

    const result = await client.callTool({ name, arguments: args });

    expect(result.isError).toBeFalsy();
    expect(calls).toEqual([op]);
    expect(asked).toHaveLength(1);
    expect(asked[0]!.split("\n").length).toBeLessThanOrEqual(3);
    for (const part of lost) expect(asked[0]).toContain(part);
  });

  test("snapshot sem replace não pergunta, nem com replace num nome que ainda não existe", async () => {
    const calls: string[] = [];
    const asked: string[] = [];
    const client = await connect(createRpcOperations({
      ...destructiveDeps(calls),
      runDbSnapshotFind: async ({ branch, name }) => { throw naoEncontrado(`Snapshot '${branch}:${name}' não encontrado`); },
    }), { elicit: ({ message }) => { asked.push(message); return { action: "decline" }; } });

    await client.callTool({ name: "snapshot", arguments: { branch: "NS-1433", name: "antes" } });
    await client.callTool({ name: "snapshot", arguments: { branch: "NS-1433", name: "novo", replace: true } });

    expect(asked).toEqual([]);
    expect(calls).toEqual(["dbSnapshot", "dbSnapshot"]);
  });

  test("a operação recebe o snapshot que o humano confirmou, não `latest` resolvido de novo depois", async () => {
    const received: unknown[] = [];
    const client = await connect(createRpcOperations({
      ...destructiveDeps([]),
      runDbRestore: async (input) => { received.push(input); return { branch: input.branch, volume: "db-1433", snapshot: SNAPSHOT }; },
      runDbRmSnapshot: async (input) => { received.push(input); return SNAPSHOT; },
    }), { elicit: () => ({ action: "accept" }) });

    await client.callTool({ name: "restore", arguments: { branch: "NS-1433", ref: "master:latest" } });
    await client.callTool({ name: "rm_snapshot", arguments: { branch: "NS-1433", name: "latest" } });

    expect(received).toEqual([{ branch: "NS-1433", ref: "master:seed" }, { branch: "NS-1433", name: "antes" }]);
  });

  test("snapshot com replace num nome que não existe segue sem replace: um de mesmo nome criado depois vira conflito", async () => {
    const received: unknown[] = [];
    const client = await connect(createRpcOperations({
      ...destructiveDeps([]),
      runDbSnapshotFind: async ({ branch, name }) => { throw naoEncontrado(`Snapshot '${branch}:${name}' não encontrado`); },
      runDbSnapshot: async (input) => { received.push(input); return SNAPSHOT; },
    }), { elicit: () => ({ action: "accept" }) });

    await client.callTool({ name: "snapshot", arguments: { branch: "NS-1433", name: "novo", replace: true } });

    expect(received).toEqual([{ branch: "NS-1433", name: "novo", replace: false }]);
  });

  test("rm com purge diz que o banco e os snapshots vão junto, e a dica traz o --purge", async () => {
    const calls: string[] = [];
    const asked: string[] = [];
    const client = await connect(createRpcOperations(destructiveDeps(calls)), {
      elicit: ({ message }) => { asked.push(message); return { action: "decline" }; },
    });

    const result = await client.callTool({ name: "rm", arguments: { branch: "NS-1433", purge: true } });

    expect(asked[0]).toContain("Com purge, também o banco (volume db-1433) e o snapshot dela (NS-1433:antes), sem volta.");
    expect(result.structuredContent).toMatchObject({ hint: "Pelo terminal, onde o ns pergunta ao humano: ns rm NS-1433 --purge" });
  });

  test("rm com alterações não commitadas recusa sem perguntar", async () => {
    const calls: string[] = [];
    const asked: string[] = [];
    const client = await connect(createRpcOperations({
      ...destructiveDeps(calls),
      runRmPreview: async ({ branch }) => ({ branch, path: "/w/NS-1433", repos: ["backend"], volume: "db", uncommitted: [{ repo: "backend", files: ["A.java"] }] }),
    }), { elicit: ({ message }) => { asked.push(message); return { action: "accept" }; } });

    const result = await client.callTool({ name: "rm", arguments: { branch: "NS-1433" } });

    expect(result.structuredContent).toMatchObject({ category: "pre-condicao" });
    expect(textOf(result)).toContain("alterações não commitadas em backend (1 arquivo)");
    expect(asked).toEqual([]);
    expect(calls).toEqual([]);
  });

  test("erro do preview volta como está, sem perguntar; input inválido, com os campos da tool", async () => {
    const calls: string[] = [];
    const asked: string[] = [];
    const client = await connect(createRpcOperations({
      ...destructiveDeps(calls),
      runDbResetPreview: async ({ branch }) => { throw naoEncontrado(`Branch '${branch}' não encontrada`); },
    }), { elicit: ({ message }) => { asked.push(message); return { action: "accept" }; } });

    const missing = await client.callTool({ name: "db_reset", arguments: { branch: "sumiu" } });
    const invalid = await client.callTool({ name: "restore", arguments: { branch: "NS-1433" } });

    expect(missing.structuredContent).toMatchObject({ category: "nao-encontrado" });
    expect(invalid.structuredContent).toMatchObject({ category: "protocolo", hint: "Campos aceitos: branch, ref." });
    expect(asked).toEqual([]);
    expect(calls).toEqual([]);
  });
});
