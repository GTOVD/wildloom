import type { Companion, ExpeditionEvent, Journal, RoomSettings } from "@wildloom/protocol";

export type Ready = Extract<ExpeditionEvent, { t: "ready" }>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

function decodeJournal(value: unknown): Journal | undefined {
  if (!isRecord(value) || typeof value.name !== "string" || typeof value.level !== "number" ||
    typeof value.xp !== "number" || typeof value.needed !== "number" ||
    !Array.isArray(value.roster) || !Array.isArray(value.seen) || !Array.isArray(value.visited)) return;
  return value as Journal;
}

/** WP0-G: decode the host's room caps when present and sane. */
export function decodeRoomSettings(value: unknown): RoomSettings | undefined {
  if (!isRecord(value)) return;
  const { levelCap, slotCap } = value;
  if (typeof levelCap !== "number" || !Number.isInteger(levelCap) || levelCap < 1 || levelCap > 100) return;
  if (typeof slotCap !== "number" || !Number.isInteger(slotCap) || slotCap < 1 || slotCap > 6) return;
  return { levelCap, slotCap };
}

/** Accept a host `ready` event only when the join payload is complete. */
export function decodeReady(value: unknown): Ready | undefined {
  if (!isRecord(value) || value.t !== "ready") return;
  if (typeof value.id !== "string" || typeof value.seed !== "string" || typeof value.host !== "string") return;
  const journal = decodeJournal(value.journal);
  if (!journal || !Array.isArray(value.options)) return;
  if (!value.options.length && !journal.roster.length) return;
  const ready: Ready = { t: "ready", id: value.id, seed: value.seed, host: value.host, journal, options: value.options as Companion[] };
  if (typeof value.timeIndex === "number" && Number.isFinite(value.timeIndex)) ready.timeIndex = Math.trunc(value.timeIndex);
  if (value.commitReveal === true) ready.commitReveal = true;
  if (value.moderation === true) ready.moderation = true;
  if (value.moderator === true) ready.moderator = true;
  if (typeof value.ranked === "boolean") ready.ranked = value.ranked;
  if (typeof value.rankedRequested === "boolean") ready.rankedRequested = value.rankedRequested;
  const room = decodeRoomSettings(value.room);
  if (room) ready.room = room;
  return ready;
}
