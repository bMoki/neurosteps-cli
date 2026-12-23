import { Command } from "commander";
import { createInterface } from "readline";
import type { Readable, Writable } from "stream";
import { reserveStdoutForProtocol } from "../lib/shell";
import { type RpcOperations, servedOperations } from "../rpc/operations";
import { createRpcServer } from "../rpc/server";

export interface ServeStdioOptions {
  input: Readable;
  output: Writable;
  operations: RpcOperations;
}

export function rpcCommand(): Command {
  return new Command("rpc")
    .description("Serve as operações do núcleo em NDJSON pelo stdin/stdout, para IDEs e outros adapters")
    .action(async () => {
      // Cliente que fecha a leitura antes de nós (EPIPE) não pode derrubar as operações em andamento.
      process.stdout.on("error", () => {});
      await serveStdio({ input: process.stdin, output: process.stdout, operations: servedOperations() });
    });
}

/**
 * Lê uma mensagem por linha da entrada e escreve só mensagens do protocolo na saída.
 * Enquanto serve, `console.log` e a saída de processos filhos vão para o stderr, para não corromper o protocolo.
 */
export async function serveStdio(options: ServeStdioOptions): Promise<void> {
  const restoreStdout = reserveStdoutForProtocol();
  try {
    const server = createRpcServer(options.operations, {
      write: (message) => options.output.write(`${JSON.stringify(message)}\n`),
      logError: (error) => console.error(error),
    });
    server.ready();

    const lines = createInterface({ input: options.input, crlfDelay: Infinity });
    for await (const line of lines) {
      server.receive(line);
    }
    await server.end();
  } finally {
    restoreStdout();
  }
}
