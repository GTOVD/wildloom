import type { ExpeditionEvent } from "@wildloom/protocol";

/** Match the web client: omitted wilds/nodes keep the previous snapshot. */
export function rememberPresence(events: ExpeditionEvent[], text: string) {
  const event = JSON.parse(text) as ExpeditionEvent;
  if (event.t === "frame") {
    const prev = events.findLast((item): item is Extract<ExpeditionEvent, { t: "frame" }> => item.t === "frame");
    if (prev) {
      if (event.wilds === undefined) event.wilds = prev.wilds;
      if (event.nodes === undefined) event.nodes = prev.nodes;
    }
  }
  events.push(event);
}
