// In-memory rating store used by package tests and as the ledger behind
// file snapshots. Settlement is serialized so duplicate races apply once.

import {
  assertOutcome,
  assertToken,
  cloneRatedPlayer,
  cloneReceipt,
  createSerialQueue,
  dropCalibrationBotRatingRows,
  emptyLedger,
  emptyRatedPlayer,
  isCalibrationBotRatingId,
  ledgerRating,
  ratingKey,
  readRatedPlayer,
  settleLedger,
  settlePublishedOpponentLedger,
  type MatchResult,
  type RatingLedger,
  type RatingStore,
  type SettlementReceipt,
} from "./storage";
import type { RatedPlayer } from "./rating";

export function createMemoryRatingStore(seed?: RatingLedger): RatingStore {
  const ledger = seed ?? emptyLedger();
  dropCalibrationBotRatingRows(ledger);
  const enqueue = createSerialQueue();

  return {
    getRating(playerId: string, game: string, format: string): Promise<RatedPlayer> {
      return enqueue(() => {
        dropCalibrationBotRatingRows(ledger);
        return ledgerRating(ledger, playerId, game, format);
      });
    },
    getSettlement(matchId: string): Promise<SettlementReceipt | undefined> {
      return enqueue(() => {
        const receipt = ledger.settled.get(matchId);
        return receipt ? cloneReceipt(receipt, false) : undefined;
      });
    },
    settle(result: MatchResult): Promise<SettlementReceipt> {
      return enqueue(() => settleLedger(ledger, result));
    },
    settlePublishedOpponent(result: MatchResult, opponentRating: number): Promise<SettlementReceipt> {
      return enqueue(() => settlePublishedOpponentLedger(ledger, result, opponentRating));
    },
  };
}

export function snapshotLedger(ledger: RatingLedger): {
  ratings: Array<{ playerId: string; game: string; format: string; player: RatedPlayer }>;
  settled: SettlementReceipt[];
} {
  const ratings = [...ledger.ratings.entries()].flatMap(([key, player]) => {
    const [playerId, game, format] = key.split("\0");
    if (!playerId || !game || !format) {
      throw new Error("Invalid rating ledger key");
    }
    if (isCalibrationBotRatingId(playerId)) return [];
    return [{ playerId, game, format, player: cloneRatedPlayer(player) }];
  });
  return {
    ratings,
    settled: [...ledger.settled.values()].map((receipt) => cloneReceipt(receipt, true)),
  };
}

function readReceipt(raw: unknown): SettlementReceipt {
  if (!raw || typeof raw !== "object") throw new Error("Invalid settlement receipt");
  const value = raw as Record<string, unknown>;
  return {
    matchId: assertToken(value.matchId, "match result id"),
    applied: true,
    game: assertToken(value.game, "game"),
    format: assertToken(value.format, "format"),
    playerId: assertToken(value.playerId, "playerId"),
    opponentId: assertToken(value.opponentId, "opponentId"),
    outcome: assertOutcome(value.outcome),
    playerBefore: readRatedPlayer(value.playerBefore),
    opponentBefore: readRatedPlayer(value.opponentBefore),
    playerAfter: readRatedPlayer(value.playerAfter),
    opponentAfter: readRatedPlayer(value.opponentAfter),
  };
}

export function loadLedger(snapshot: {
  ratings: Array<{ playerId: string; game: string; format: string; player: unknown }>;
  settled: unknown[];
}): RatingLedger {
  const ledger = emptyLedger();
  for (const row of snapshot.ratings) {
    const playerId = assertToken(row.playerId, "playerId");
    const game = assertToken(row.game, "game");
    const format = assertToken(row.format, "format");
    if (isCalibrationBotRatingId(playerId)) continue;
    ledger.ratings.set(ratingKey(playerId, game, format), readRatedPlayer(row.player));
  }
  dropCalibrationBotRatingRows(ledger);
  for (const raw of snapshot.settled) {
    const receipt = readReceipt(raw);
    if (ledger.settled.has(receipt.matchId)) {
      throw new Error("Duplicate match result id in rating snapshot");
    }
    ledger.settled.set(receipt.matchId, receipt);
  }
  return ledger;
}

export { emptyRatedPlayer };
