// F08 rating storage helpers.
// Isolated (game, format) ladders, unique match result IDs, and exactly-once
// settlement. Persistence lives in a host store; this module stays free of
// Prisma, files, matchmaking, and UI.

import {
  PLACEMENT_GAMES,
  isEstablished,
  isPlacing,
  settleMatch,
  type GameOutcome,
  type PlacementGame,
  type RatedPlayer,
} from "./rating";

export type { GameOutcome, PlacementGame, RatedPlayer };

export const RATING_STORE_VERSION = 1;

/** Guest bearer keys and save digests must never become rating player IDs. */
export const GUEST_KEY_PATTERN = /^[0-9a-f]{64}$/i;

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

export interface LadderId {
  game: string;
  format: string;
}

export interface MatchResult {
  id: string;
  game: string;
  format: string;
  playerId: string;
  opponentId: string;
  /** Outcome from `playerId`'s seat. */
  outcome: GameOutcome;
}

export interface StoredRating {
  playerId: string;
  game: string;
  format: string;
  player: RatedPlayer;
}

export interface SettlementReceipt {
  matchId: string;
  /** True only on the call that applied the rating delta. */
  applied: boolean;
  game: string;
  format: string;
  playerId: string;
  opponentId: string;
  outcome: GameOutcome;
  playerBefore: RatedPlayer;
  opponentBefore: RatedPlayer;
  playerAfter: RatedPlayer;
  opponentAfter: RatedPlayer;
}

export interface RatingLedger {
  ratings: Map<string, RatedPlayer>;
  settled: Map<string, SettlementReceipt>;
}

export interface RatingStore {
  getRating(playerId: string, game: string, format: string): Promise<RatedPlayer>;
  getSettlement(matchId: string): Promise<SettlementReceipt | undefined>;
  settle(result: MatchResult): Promise<SettlementReceipt>;
}

export function emptyRatedPlayer(): RatedPlayer {
  return { phase: "placement", games: [] };
}

export function cloneRatedPlayer(player: RatedPlayer): RatedPlayer {
  if (isEstablished(player)) {
    return { phase: "established", rating: player.rating };
  }
  return {
    phase: "placement",
    games: player.games.map((game) => ({
      opponentRating: game.opponentRating,
      outcome: game.outcome,
    })),
  };
}

export function cloneReceipt(receipt: SettlementReceipt, applied = receipt.applied): SettlementReceipt {
  return {
    matchId: receipt.matchId,
    applied,
    game: receipt.game,
    format: receipt.format,
    playerId: receipt.playerId,
    opponentId: receipt.opponentId,
    outcome: receipt.outcome,
    playerBefore: cloneRatedPlayer(receipt.playerBefore),
    opponentBefore: cloneRatedPlayer(receipt.opponentBefore),
    playerAfter: cloneRatedPlayer(receipt.playerAfter),
    opponentAfter: cloneRatedPlayer(receipt.opponentAfter),
  };
}

export function ladderKey(game: string, format: string): string {
  return `${game}\0${format}`;
}

export function ratingKey(playerId: string, game: string, format: string): string {
  return `${playerId}\0${game}\0${format}`;
}

export function emptyLedger(): RatingLedger {
  return { ratings: new Map(), settled: new Map() };
}

function invalid(message: string): never {
  throw new Error(message);
}

export function assertToken(value: unknown, label: string): string {
  if (typeof value !== "string" || !ID_PATTERN.test(value)) {
    invalid(`${label} must be a short opaque id`);
  }
  if (GUEST_KEY_PATTERN.test(value)) {
    invalid(`${label} must not be a guest key or save digest`);
  }
  return value;
}

export function assertOutcome(value: unknown): GameOutcome {
  if (value === "win" || value === "draw" || value === "loss") return value;
  invalid("outcome must be win, draw, or loss");
}

export function validateMatchResult(raw: unknown): MatchResult {
  if (!raw || typeof raw !== "object") invalid("Invalid match result");
  const value = raw as Record<string, unknown>;
  const result: MatchResult = {
    id: assertToken(value.id, "match result id"),
    game: assertToken(value.game, "game"),
    format: assertToken(value.format, "format"),
    playerId: assertToken(value.playerId, "playerId"),
    opponentId: assertToken(value.opponentId, "opponentId"),
    outcome: assertOutcome(value.outcome),
  };
  if (result.playerId === result.opponentId) {
    invalid("Match result requires two distinct players");
  }
  return result;
}

export function sameMatchPayload(receipt: SettlementReceipt, result: MatchResult): boolean {
  return (
    receipt.matchId === result.id &&
    receipt.game === result.game &&
    receipt.format === result.format &&
    receipt.playerId === result.playerId &&
    receipt.opponentId === result.opponentId &&
    receipt.outcome === result.outcome
  );
}

function readPlacementGame(raw: unknown): PlacementGame {
  if (!raw || typeof raw !== "object") invalid("Invalid placement game");
  const value = raw as Record<string, unknown>;
  if (typeof value.opponentRating !== "number" || !Number.isFinite(value.opponentRating)) {
    invalid("Invalid placement game");
  }
  return {
    opponentRating: value.opponentRating,
    outcome: assertOutcome(value.outcome),
  };
}

export function readRatedPlayer(raw: unknown): RatedPlayer {
  if (!raw || typeof raw !== "object") invalid("Invalid rated player");
  const value = raw as Record<string, unknown>;
  if (value.phase === "established") {
    if (typeof value.rating !== "number" || !Number.isFinite(value.rating)) {
      invalid("Invalid established rating");
    }
    return { phase: "established", rating: value.rating };
  }
  if (value.phase === "placement") {
    if (!Array.isArray(value.games) || value.games.length > PLACEMENT_GAMES) {
      invalid("Invalid placement record");
    }
    return { phase: "placement", games: value.games.map(readPlacementGame) };
  }
  invalid("Invalid rated player");
}

export function ratedPlayersEqual(a: RatedPlayer, b: RatedPlayer): boolean {
  if (a.phase !== b.phase) return false;
  if (isEstablished(a) && isEstablished(b)) return a.rating === b.rating;
  if (isPlacing(a) && isPlacing(b)) {
    if (a.games.length !== b.games.length) return false;
    return a.games.every((game, index) => {
      const other = b.games[index];
      return (
        other !== undefined &&
        game.opponentRating === other.opponentRating &&
        game.outcome === other.outcome
      );
    });
  }
  return false;
}

export function createSerialQueue(): <T>(work: () => Promise<T> | T) => Promise<T> {
  let chain = Promise.resolve();
  return function enqueue<T>(work: () => Promise<T> | T): Promise<T> {
    const run = chain.then(() => work());
    chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };
}

/**
 * Apply one match to an in-memory ledger.
 * A known match id returns the original receipt and does not change ratings.
 * A known id with a different payload is rejected.
 */
export function settleLedger(ledger: RatingLedger, raw: unknown): SettlementReceipt {
  const result = validateMatchResult(raw);
  const existing = ledger.settled.get(result.id);
  if (existing) {
    if (!sameMatchPayload(existing, result)) {
      invalid("Match result already settled with a different payload");
    }
    return cloneReceipt(existing, false);
  }

  const playerKey = ratingKey(result.playerId, result.game, result.format);
  const opponentKey = ratingKey(result.opponentId, result.game, result.format);
  const playerBefore = cloneRatedPlayer(ledger.ratings.get(playerKey) ?? emptyRatedPlayer());
  const opponentBefore = cloneRatedPlayer(ledger.ratings.get(opponentKey) ?? emptyRatedPlayer());
  const settled = settleMatch(playerBefore, opponentBefore, result.outcome);
  const receipt: SettlementReceipt = {
    matchId: result.id,
    applied: true,
    game: result.game,
    format: result.format,
    playerId: result.playerId,
    opponentId: result.opponentId,
    outcome: result.outcome,
    playerBefore,
    opponentBefore,
    playerAfter: cloneRatedPlayer(settled.player),
    opponentAfter: cloneRatedPlayer(settled.opponent),
  };
  ledger.ratings.set(playerKey, cloneRatedPlayer(receipt.playerAfter));
  ledger.ratings.set(opponentKey, cloneRatedPlayer(receipt.opponentAfter));
  ledger.settled.set(result.id, cloneReceipt(receipt, true));
  return cloneReceipt(receipt, true);
}

export function ledgerRating(
  ledger: RatingLedger,
  playerId: string,
  game: string,
  format: string,
): RatedPlayer {
  assertToken(playerId, "playerId");
  assertToken(game, "game");
  assertToken(format, "format");
  return cloneRatedPlayer(ledger.ratings.get(ratingKey(playerId, game, format)) ?? emptyRatedPlayer());
}
