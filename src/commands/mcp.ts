import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { Command } from "commander";
import type { Readable, Writable } from "stream";
import { reserveStdoutForProtocol } from "../lib/shell";
import { createMcpServer } from "../mcp/server";
import { DrainingTransport, RunningOperations } from "../mcp/shutdown";
import { type NsOperations, servedOperations } from "../rpc/operations";

export interface ServeMcpOptions {
  input: Readable;
  output: Writable;
  operations: NsOperations;
  version: string;
}

export function mcpCommand(): Command {
  return new Command("mcp")
    .description("Serve as operações do núcleo como servidor MCP pelo stdin/stdout, para agentes como o Claude Code")
    .action(async (_options, command: Command) => {
      // Cliente que fecha a leitura antes de nós (EPIPE) não pode derrubar as operações em andamento.
      process.stdout.on("error", () => {});
      const version = command.parent?.version() ?? "desconhecida";
      await serveMcp({ input: process.stdin, output: process.stdout, operations: servedOperations(), version });
    });
}

/**
 * Serve o MCP até o cliente fechar a entrada; as operações já recebidas terminam, mesmo as canceladas,
 * e as não canceladas são respondidas antes de o servidor fechar; pergunta aberta deixa de esperar resposta. Enquanto serve, `console.log` e a
 * saída de processos filhos vão para o stderr, para não corromper o protocolo.
 */
export async function serveMcp(options: ServeMcpOptions): Promise<void> {
  const restoreStdout = reserveStdoutForProtocol();
  try {
    const running = new RunningOperations();
    const closing = new AbortController();
    const server = createMcpServer(running.track(options.operations), {
      version: options.version,
      logError: (error) => console.error(error),
      closing: closing.signal,
    });
    const closed = new Promise<void>((resolve) => {
      server.onclose = resolve;
    });
    // Escuta o fim antes de conectar: uma entrada curta pode terminar enquanto o connect resolve.
    // Cliente morto pode fechar a entrada sem `end`; `close` e `error` também encerram.
    const ended = new Promise<void>((resolve) => {
      for (const event of ["end", "close", "error"]) options.input.once(event, () => resolve());
    });
    const transport = new DrainingTransport(new StdioServerTransport(options.input, options.output));
    await server.connect(transport);
    void ended.then(() => closing.abort()).then(() => running.settled()).then(() => transport.drained()).then(() => server.close());
    await closed;
  } finally {
    restoreStdout();
  }
}
