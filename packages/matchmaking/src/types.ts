export type QueuePhase = "placement" | "established";
export type SeatPhase = QueuePhase | "bot";
export type OpponentKind = "human" | "calibration-bot";

export interface QueueTicket {
  playerId: string;
  game: string;
  format: string;
  phase: QueuePhase;
  /** Public rating used for proximity. Placers present the provisional 1500. */
  publicRating: number;
  placementGamesPlayed?: number;
  /** Established players default to opting out of placement-helper duty. */
  helperOptOut: boolean;
  queuedAt: number;
}

export interface CalibrationBot {
  botId: string;
  publicRating: number;
}

export interface StakesPreview {
  rated: boolean;
  win: number | null;
  loss: number | null;
  draw: number | null;
  placementGame: number | null;
  placementGames: number;
  note: string;
}

export interface OpponentPreview {
  playerId: string;
  kind: OpponentKind;
  phase: SeatPhase;
  publicRating: number;
}

/** Shown while a ticket is waiting. Opponent and stakes stay unknown. */
export interface QueuePreview {
  playerId: string;
  game: string;
  format: string;
  waitMs: number;
  window: number;
  publicRating: number;
  phase: QueuePhase;
  opponent: null;
  stakes: null;
  nextWidenMs: number | null;
}

/** Shown after a pairing is found and before play starts. */
export interface MatchPreview {
  playerId: string;
  waitMs: number;
  window: number;
  publicRating: number;
  phase: QueuePhase;
  opponent: OpponentPreview;
  stakes: StakesPreview;
}

export interface MatchedSeat {
  playerId: string;
  kind: OpponentKind;
  phase: SeatPhase;
  publicRating: number;
  preview: MatchPreview;
}

export interface MatchProposal {
  matchId: string;
  game: string;
  format: string;
  a: MatchedSeat;
  b: MatchedSeat;
  ratingGap: number;
  windowUsed: number;
}

export interface MatchmakingOptions {
  now?: () => number;
  placerIsolation?: boolean;
  bots?: readonly CalibrationBot[];
  calibrationBotAfterMs?: number;
  allowEstablishedBots?: boolean;
}
