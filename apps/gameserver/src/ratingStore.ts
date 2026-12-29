// F08 rating storage for the host.
//
// Settlement rule: one unique match result ID applies F07 `settleMatch` to
// both seats of one isolated (game, format) ladder. A later submission of
// the same ID returns the original receipt and writes no second delta. The
// same ID with a different payload is rejected.
//
// Transaction boundary:
// - Prisma store: one interactive `$transaction`. Rating rows are inserted
//   if missing, locked `FOR UPDATE` in player-id order, then both ratings
//   and the match result row commit together. The match-result primary key
//   makes a duplicate insert abort the whole transaction.
// - File store: Expedition guest saves stay in `save.ts` and are not a SQL
//   database. This snapshot uses an in-process queue plus temp-file rename,
//   the same durability pattern as `writeAtomic`. A failed persist reloads
//   the last durable snapshot so a retry can settle once. Multi-process
//   hosts should use the Prisma store.
//
// Ranked matchmaking stays off. Friendly expedition duels stay unrated.
// Guest bearer keys and save digests are rejected as player or match IDs.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Prisma, type PrismaClient } from "@wildloom/db";
import {
  RATING_STORE_VERSION,
  cloneRatedPlayer,
  cloneReceipt,
  createSerialQueue,
  emptyLedger,
  emptyRatedPlayer,
  ledgerRating,
  loadLedger,
  readRatedPlayer,
  sameMatchPayload,
  settleLedger,
  snapshotLedger,
  validateMatchResult,
  type MatchResult,
  type RatedPlayer,
  type RatingLedger,
  type RatingStore,
  type SettlementReceipt,
} from "@wildloom/rating";

export type RatingWriter = (file: string, data: string) => void;

export const defaultRatingWrite: RatingWriter = (file, data) => {
  writeFileSync(file, data, "utf8");
};

type RatingSnapshot = {
  version: typeof RATING_STORE_VERSION;
  ratings: Array<{ playerId: string; game: string; format: string; player: RatedPlayer }>;
  settled: SettlementReceipt[];
};

function invalid(message: string): never {
  throw new Error(message);
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

function receiptFromRow(row: {
  id: string;
  game: string;
  format: string;
  playerId: string;
  opponentId: string;
  outcome: string;
  playerBefore: unknown;
  opponentBefore: unknown;
  playerAfter: unknown;
  opponentAfter: unknown;
}, applied: boolean): SettlementReceipt {
  const result = validateMatchResult({
    id: row.id,
    game: row.game,
    format: row.format,
    playerId: row.playerId,
    opponentId: row.opponentId,
    outcome: row.outcome,
  });
  return {
    matchId: result.id,
    applied,
    game: result.game,
    format: result.format,
    playerId: result.playerId,
    opponentId: result.opponentId,
    outcome: result.outcome,
    playerBefore: readRatedPlayer(row.playerBefore),
    opponentBefore: readRatedPlayer(row.opponentBefore),
    playerAfter: readRatedPlayer(row.playerAfter),
    opponentAfter: readRatedPlayer(row.opponentAfter),
  };
}

function playerFromRow(row: { phase: string; rating: number | null; games: unknown } | null): RatedPlayer {
  if (!row) return emptyRatedPlayer();
  if (row.phase === "established") {
    return readRatedPlayer({ phase: "established", rating: row.rating });
  }
  return readRatedPlayer({ phase: "placement", games: row.games });
}

function rowFromPlayer(player: RatedPlayer): { phase: string; rating: number | null; games: unknown } {
  if (player.phase === "established") {
    return { phase: "established", rating: player.rating, games: [] };
  }
  return { phase: "placement", rating: null, games: player.games };
}

function assertSamePayload(receipt: SettlementReceipt, result: MatchResult): void {
  if (!sameMatchPayload(receipt, result)) {
    invalid("Match result already settled with a different payload");
  }
}

/**
 * Real database settlement. One `$transaction` reads locked ladder rows,
 * applies F07 math, and inserts the unique match result ID.
 */
export function createPrismaRatingStore(prisma: PrismaClient): RatingStore {
  async function readExisting(
    client: PrismaClient | Prisma.TransactionClient,
    result: MatchResult,
    applied: boolean,
  ): Promise<SettlementReceipt | undefined> {
    const row = await client.ratingMatchResult.findUnique({ where: { id: result.id } });
    if (!row) return undefined;
    const receipt = receiptFromRow(row, applied);
    assertSamePayload(receipt, result);
    return receipt;
  }

  return {
    async getRating(playerId, game, format) {
      const id = validateMatchResult({
        id: "lookup",
        game,
        format,
        playerId,
        opponentId: "lookup-opponent",
        outcome: "draw",
      });
      const row = await prisma.ladderRating.findUnique({
        where: {
          playerId_game_format: {
            playerId: id.playerId,
            game: id.game,
            format: id.format,
          },
        },
      });
      return playerFromRow(row);
    },

    async getSettlement(matchId) {
      const id = validateMatchResult({
        id: matchId,
        game: "lookup",
        format: "lookup",
        playerId: "lookup-player",
        opponentId: "lookup-opponent",
        outcome: "draw",
      }).id;
      const row = await prisma.ratingMatchResult.findUnique({ where: { id } });
      return row ? receiptFromRow(row, false) : undefined;
    },

    async settle(raw) {
      const result = validateMatchResult(raw);
      try {
        return await prisma.$transaction(async (tx) => {
          const already = await readExisting(tx, result, false);
          if (already) return already;

          const ordered = [result.playerId, result.opponentId].sort();
          for (const playerId of ordered) {
            await tx.$executeRaw`
              INSERT INTO ladder_ratings (player_id, game, format, phase, rating, games, updated_at)
              VALUES (${playerId}, ${result.game}, ${result.format}, 'placement', NULL, '[]'::jsonb, NOW())
              ON CONFLICT (player_id, game, format) DO NOTHING
            `;
          }
          for (const playerId of ordered) {
            await tx.$queryRaw`
              SELECT player_id FROM ladder_ratings
              WHERE player_id = ${playerId} AND game = ${result.game} AND format = ${result.format}
              FOR UPDATE
            `;
          }

          const raced = await readExisting(tx, result, false);
          if (raced) return raced;

          const playerRow = await tx.ladderRating.findUnique({
            where: {
              playerId_game_format: {
                playerId: result.playerId,
                game: result.game,
                format: result.format,
              },
            },
          });
          const opponentRow = await tx.ladderRating.findUnique({
            where: {
              playerId_game_format: {
                playerId: result.opponentId,
                game: result.game,
                format: result.format,
              },
            },
          });

          const ledger = emptyLedger();
          ledger.ratings.set(
            `${result.playerId}\0${result.game}\0${result.format}`,
            playerFromRow(playerRow),
          );
          ledger.ratings.set(
            `${result.opponentId}\0${result.game}\0${result.format}`,
            playerFromRow(opponentRow),
          );
          const receipt = settleLedger(ledger, result);
          const playerData = rowFromPlayer(receipt.playerAfter);
          const opponentData = rowFromPlayer(receipt.opponentAfter);

          await tx.ladderRating.update({
            where: {
              playerId_game_format: {
                playerId: result.playerId,
                game: result.game,
                format: result.format,
              },
            },
            data: {
              phase: playerData.phase,
              rating: playerData.rating,
              games: playerData.games as Prisma.InputJsonValue,
            },
          });
          await tx.ladderRating.update({
            where: {
              playerId_game_format: {
                playerId: result.opponentId,
                game: result.game,
                format: result.format,
              },
            },
            data: {
              phase: opponentData.phase,
              rating: opponentData.rating,
              games: opponentData.games as Prisma.InputJsonValue,
            },
          });
          await tx.ratingMatchResult.create({
            data: {
              id: result.id,
              game: result.game,
              format: result.format,
              playerId: result.playerId,
              opponentId: result.opponentId,
              outcome: result.outcome,
              playerBefore: receipt.playerBefore as unknown as Prisma.InputJsonValue,
              opponentBefore: receipt.opponentBefore as unknown as Prisma.InputJsonValue,
              playerAfter: receipt.playerAfter as unknown as Prisma.InputJsonValue,
              opponentAfter: receipt.opponentAfter as unknown as Prisma.InputJsonValue,
            },
          });
          return receipt;
        }, { maxWait: 10_000, timeout: 15_000 });
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        const existing = await readExisting(prisma, result, false);
        if (!existing) throw error;
        return existing;
      }
    },
  };
}

function snapshotPath(directory: string): string {
  return join(directory, "ratings.json");
}

function readSnapshot(directory: string): RatingLedger {
  const file = snapshotPath(directory);
  if (!existsSync(file)) return emptyLedger();
  const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  if (typeof raw.version === "number" && raw.version > RATING_STORE_VERSION) {
    throw new Error("Unsupported rating store version");
  }
  if (raw.version !== RATING_STORE_VERSION || !Array.isArray(raw.ratings) || !Array.isArray(raw.settled)) {
    invalid("Invalid rating store");
  }
  return loadLedger({
    ratings: raw.ratings as RatingSnapshot["ratings"],
    settled: raw.settled,
  });
}

function writeSnapshot(
  directory: string,
  ledger: RatingLedger,
  write: RatingWriter = defaultRatingWrite,
): void {
  mkdirSync(directory, { recursive: true });
  const file = snapshotPath(directory);
  const tmp = `${file}.tmp`;
  const snapshot: RatingSnapshot = {
    version: RATING_STORE_VERSION,
    ...snapshotLedger(ledger),
  };
  write(tmp, JSON.stringify(snapshot));
  renameSync(tmp, file);
}

/**
 * Guest-file host store. Not a SQL transaction: the boundary is the
 * in-process queue plus atomic rename of `ratings.json`.
 */
export function createFileRatingStore(
  directory: string,
  write: RatingWriter = defaultRatingWrite,
): RatingStore {
  mkdirSync(directory, { recursive: true });
  let ledger = readSnapshot(directory);
  const enqueue = createSerialQueue();

  const reload = () => {
    ledger = readSnapshot(directory);
  };

  return {
    getRating(playerId, game, format) {
      return enqueue(() => ledgerRating(ledger, playerId, game, format));
    },
    getSettlement(matchId) {
      return enqueue(() => {
        const receipt = ledger.settled.get(matchId);
        return receipt ? cloneReceipt(receipt, false) : undefined;
      });
    },
    settle(raw) {
      return enqueue(() => {
        const receipt = settleLedger(ledger, raw);
        if (!receipt.applied) return receipt;
        try {
          writeSnapshot(directory, ledger, write);
          return receipt;
        } catch (error) {
          reload();
          throw error;
        }
      });
    },
  };
}

export function cloneStoredPlayer(player: RatedPlayer): RatedPlayer {
  return cloneRatedPlayer(player);
}
