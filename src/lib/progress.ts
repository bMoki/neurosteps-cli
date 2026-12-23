import type { NsProgressEvent } from "../core";

/** O rótulo de um evento de progresso do núcleo, com `[passo/total]` quando o evento traz os dois. */
export function progressLabel(event: NsProgressEvent): string {
  if (event.index === undefined || event.total === undefined) {
    return event.label;
  }
  return `[${event.index}/${event.total}] ${event.label}`;
}
