import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { RequestId } from "@modelcontextprotocol/sdk/types.js";
import type { NsContext } from "../core";
import type { NsOperations, ValidatedOperation } from "../rpc/operations";

/** Transporte que acompanha as requisições do cliente ainda sem resposta, para fechar só depois delas. */
export class DrainingTransport implements Transport {
  onclose?: () => void;
  onerror?: (error: Error) => void;
  onmessage?: Transport["onmessage"];
  private readonly pending = new Set<RequestId>();
  private readonly waiting: Array<() => void> = [];

  constructor(private readonly inner: Transport) {
    inner.onmessage = (message, extra) => {
      if ("method" in message && "id" in message) this.pending.add(message.id);
      // Requisição cancelada não tem resposta: o SDK a descarta.
      const cancelled = "method" in message && message.method === "notifications/cancelled" ? message.params?.requestId : undefined;
      if (typeof cancelled === "string" || typeof cancelled === "number") this.answered(cancelled);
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
      if (!("method" in message) && "id" in message && message.id !== undefined) this.answered(message.id);
    }
  }

  private answered(id: RequestId): void {
    this.pending.delete(id);
    if (this.pending.size === 0) this.waiting.splice(0).forEach((resolve) => resolve());
  }

  drained(): Promise<void> {
    return this.pending.size === 0 ? Promise.resolve() : new Promise((resolve) => { this.waiting.push(resolve); });
  }
}

/** As operações em andamento, para o servidor só fechar depois delas, inclusive das que o cliente cancelou. */
export class RunningOperations {
  private readonly running = new Set<Promise<unknown>>();

  track(operations: NsOperations): NsOperations {
    const track = (operation: ValidatedOperation): ValidatedOperation =>
      Object.assign((input: unknown, ctx: NsContext) => {
        const run = operation(input, ctx);
        this.running.add(run);
        void run.catch(() => {}).finally(() => this.running.delete(run));
        return run;
      }, { schema: operation.schema });
    return Object.fromEntries(Object.entries(operations).map(([op, operation]) => [op, track(operation)])) as NsOperations;
  }

  async settled(): Promise<void> {
    await Promise.allSettled([...this.running]);
  }
}
