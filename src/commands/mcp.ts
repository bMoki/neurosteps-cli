import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { RequestId } from "@modelcontextprotocol/sdk/types.js";
import { Command } from "commander";
import type { Readable, Writable } from "stream";
import { reserveStdoutForProtocol } from "../lib/shell";
import { createMcpServer } from "../mcp/server";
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
 * Serve o MCP até o cliente fechar a entrada; as requisições já recebidas terminam e são respondidas
 * antes de o servidor fechar. Enquanto serve, `console.log` e a saída de processos filhos vão para o
 * stderr, para não corromper o protocolo.
 */
export async function serveMcp(options: ServeMcpOptions): Promise<void> {
  const restoreStdout = reserveStdoutForProtocol();
  try {
    const server = createMcpServer(options.operations, {
      version: options.version,
      logError: (error) => console.error(error),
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
    void ended.then(() => transport.drained()).then(() => server.close());
    await closed;
  } finally {
    restoreStdout();
  }
}

/** Transporte que acompanha as requisições do cliente ainda sem resposta, para fechar só depois delas. */
class DrainingTransport implements Transport {
  onclose?: () => void;
  onerror?: (error: Error) => void;
  onmessage?: Transport["onmessage"];
  private readonly pending = new Set<RequestId>();
  private readonly waiting: Array<() => void> = [];

  constructor(private readonly inner: Transport) {
    inner.onmessage = (message, extra) => {
      if ("method" in message && "id" in message) this.pending.add(message.id);
      this.onmessage?.(message, extra);
    };
    inner.onclose = () => this.onclose?.();
    inner.onerror = (error) => this.onerror?.(error);
  }

  start(): Promise<void> {
    return this.inner.start();
  }

  close(): Promise<void> {
    return this.inner.close();
  }

  async send(...args: Parameters<Transport["send"]>): Promise<void> {
    const [message] = args;
    try {
      await this.inner.send(...args);
    } finally {
      if (!("method" in message) && "id" in message && message.id !== undefined) {
        this.pending.delete(message.id);
        if (this.pending.size === 0) this.waiting.splice(0).forEach((resolve) => resolve());
      }
    }
  }

  drained(): Promise<void> {
    return this.pending.size === 0 ? Promise.resolve() : new Promise((resolve) => { this.waiting.push(resolve); });
  }
}
