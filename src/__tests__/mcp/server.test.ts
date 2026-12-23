import { describe, expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { type BranchStatus, type StatusResult, naoEncontrado } from "../../core";
import { createMcpServer } from "../../mcp/server";
import { MCP_TOOLS, type McpTool } from "../../mcp/tools";
import { type NsOperations, type RpcOperationDeps, createRpcOperations, unconfigured } from "../../rpc/operations";

async function connect(operations: NsOperations, options: { logError?: (error: unknown) => void; tools?: McpTool[] } = {}) {
  const server = createMcpServer(operations, { version: "9.9.9", ...options });
  const client = new Client({ name: "teste", version: "0" });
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

describe("ns mcp: tools", () => {
  test("lista a tool status com descrição, annotations de leitura e o schema do registro", async () => {
    const client = await withDeps({});
    const { tools } = await client.listTools();

    expect(tools.map((tool) => tool.name)).toEqual(["status"]);
    const [tool] = tools;
    expect(tool!.annotations).toMatchObject({ readOnlyHint: true, idempotentHint: true, openWorldHint: false });
    expect(tool!.annotations?.destructiveHint).toBeUndefined();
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
    const stop: McpTool = { name: "stop", operation: "stop", description: "", annotations: {} };
    const client = await connect(createRpcOperations(), { tools: [...MCP_TOOLS, stop] });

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
