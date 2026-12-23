import { describe, expect, test } from "bun:test";
import { join } from "path";
import { PassThrough } from "stream";
import { serveMcp } from "../../commands/mcp";
import type { StatusResult } from "../../core";
import { createRpcOperations } from "../../rpc/operations";

const REPO_ROOT = join(import.meta.dir, "..", "..", "..");

const INITIALIZE = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "teste", version: "0" } },
};
const INITIALIZED = { jsonrpc: "2.0", method: "notifications/initialized" };
const LIST_TOOLS = { jsonrpc: "2.0", id: 2, method: "tools/list" };
const CALL_STATUS = { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "status", arguments: {} } };

const ndjson = (...messages: unknown[]) => messages.map((message) => `${JSON.stringify(message)}\n`).join("");

async function collect(stream: PassThrough): Promise<string> {
  let text = "";
  for await (const chunk of stream) text += String(chunk);
  return text;
}

describe("ns mcp pelo stdio", () => {
  test("stdout só recebe mensagens do protocolo, mesmo quando a operação usa console.log", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const stderrLines: unknown[][] = [];
    const originalError = console.error;
    console.error = (...args: unknown[]) => { stderrLines.push(args); };
    const operations = createRpcOperations({
      runStatus: async (): Promise<StatusResult> => {
        console.log("log solto");
        return { worktreesDir: "/w", baseRepos: [], branches: [] };
      },
    });

    try {
      const serving = serveMcp({ input, output, operations, version: "1.0.0" });
      input.end(ndjson(INITIALIZE, INITIALIZED, CALL_STATUS));
      await serving;
      output.end();
    } finally {
      console.error = originalError;
    }

    const lines = (await collect(output)).trim().split("\n").map((line) => JSON.parse(line));
    expect(lines.map((message) => message.id)).toEqual([1, 3]);
    expect(lines[1].result.structuredContent).toEqual({ branches: [] });
    expect(stderrLines).toEqual([["log solto"]]);
  });

  test("chamada cancelada não trava o fechamento: a operação termina e não é respondida", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    let release!: () => void;
    let finished = false;
    const operations = createRpcOperations({
      runPull: async (pull) => {
        await new Promise<void>((resolve) => { release = resolve; });
        finished = true;
        return { branch: pull.branch, repos: [] };
      },
    });
    const callPull = { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "pull", arguments: { branch: "x" } } };
    const cancelled = { jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 3, reason: "interrompido" } };

    const serving = serveMcp({ input, output, operations, version: "1.0.0" });
    input.write(ndjson(INITIALIZE, INITIALIZED, callPull));
    while (!release) await Bun.sleep(1);
    input.end(ndjson(cancelled));
    await Bun.sleep(10);
    expect(finished).toBe(false);
    release();
    await serving;
    output.end();

    expect(finished).toBe(true);
    const lines = (await collect(output)).trim().split("\n").map((line) => JSON.parse(line));
    expect(lines.map((message) => message.id)).toEqual([1]);
  });

  test("o processo ns mcp lista as tools e termina quando o stdin fecha", async () => {
    const child = Bun.spawn([process.execPath, "run", "src/index.ts", "mcp"], {
      cwd: REPO_ROOT,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });

    child.stdin.write(ndjson(INITIALIZE, INITIALIZED, LIST_TOOLS));
    child.stdin.end();

    const [stdout, exitCode] = await Promise.all([new Response(child.stdout).text(), child.exited]);
    const lines = stdout.trim().split("\n").map((line) => JSON.parse(line));

    expect(exitCode).toBe(0);
    expect(lines[0].result).toMatchObject({ protocolVersion: "2025-11-25", serverInfo: { name: "ns", version: "1.1.0" } });
    expect(lines[1].result.tools.map((tool: { name: string }) => tool.name)).toContain("start");
  }, 20_000);
});
