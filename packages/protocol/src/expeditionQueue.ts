/** Ranked-queue wire contract for `/expedition`.
 * The host accepts these intents only when `rankedLive()` is true.
 * A live human pairing starts a duel on the existing host path. A live
 * calibration-bot pairing uses the same team preview / bring path.
 * Reconnect within grace resumes a queue ticket. Nearby friendly duels
 * stay unrated.
 * This module does not open ranked. */

export type RankedQueuePhase = "placement" | "established";
export type RankedSeatPhase = RankedQueuePhase | "bot";
export type RankedOpponentKind = "human" | "calibration-bot";

export type RankedStakesPreview = {
  rated: boolean;
  win: number | null;
  loss: number | null;
  draw: number | null;
  placementGame: number | null;
  placementGames: number;
  note: string;
};

export type RankedOpponentPreview = {
  playerId: string;
  kind: RankedOpponentKind;
  phase: RankedSeatPhase;
  publicRating: number;
};

/** Shown while a ticket is waiting. Opponent and stakes stay unknown. */
export type RankedQueuePreview = {
  playerId: string;
  game: string;
  format: string;
  waitMs: number;
  window: number;
  publicRating: number;
  phase: RankedQueuePhase;
  opponent: null;
  stakes: null;
  nextWidenMs: number | null;
};

/** Shown after a pairing is found and before play starts. */
export type RankedMatchPreview = {
  playerId: string;
  waitMs: number;
  window: number;
  publicRating: number;
  phase: RankedQueuePhase;
  opponent: RankedOpponentPreview;
  stakes: RankedStakesPreview;
};

export type RankedQueueIntent =
  | { t: "queue" }
  | { t: "queueLeave" }
  | { t: "queuePreview" };

export function isRankedQueueIntent(t: unknown): t is RankedQueueIntent["t"] {
  return t === "queue" || t === "queueLeave" || t === "queuePreview";
}
