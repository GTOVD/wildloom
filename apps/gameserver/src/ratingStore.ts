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
// Ranked matchmaking stays off. Friendly expedition duels stay unrated
// unless ranked is actually live. Guest bearer keys and save digests are
// rejected as player or match IDs.
//
// Rollback: stop writers, copy `ratings.json` or dump Prisma ladder rows,
// then restore that snapshot. Restore replaces ratings and settled match
// IDs together so a later settle of a restored ID applies no second delta.
// Idle time does not change restored ratings.

import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { Prisma, type PrismaClient } from "@wildloom/db";
import {
  RATING_STORE_VERSION,
  cloneRatedPlayer,
  cloneReceipt,
  createSerialQueue,
  dropCalibrationBotRatingRows,
  emptyLedger,
  emptyRatedPlayer,
  isCalibrationBotRatingId,
  ledgerRating,
  loadLedger,
  readRatedPlayer,
  sameMatchPayload,
  settleLedger,
  settlePublishedOpponentLedger,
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
      await prisma.ladderRating.deleteMany({
        where: {
          playerId: { in: ["cal-1200", "cal-1350", "cal-1500", "cal-1650", "cal-1800"] },
          game: id.game,
          format: id.format,
        },
      });
      if (isCalibrationBotRatingId(id.playerId)) {
        return emptyRatedPlayer();
      }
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

    async settlePublishedOpponent(raw, opponentRating) {
      const result = validateMatchResult(raw);
      try {
        return await prisma.$transaction(async (tx) => {
          const already = await readExisting(tx, result, false);
          if (already) {
            settlePublishedOpponentLedger(emptyLedgerFromReceipt(already), result, opponentRating);
            return already;
          }

          await tx.$executeRaw`
            INSERT INTO ladder_ratings (player_id, game, format, phase, rating, games, updated_at)
            VALUES (${result.playerId}, ${result.game}, ${result.format}, 'placement', NULL, '[]'::jsonb, NOW())
            ON CONFLICT (player_id, game, format) DO NOTHING
          `;
          await tx.$queryRaw`
            SELECT player_id FROM ladder_ratings
            WHERE player_id = ${result.playerId} AND game = ${result.game} AND format = ${result.format}
            FOR UPDATE
          `;

          const raced = await readExisting(tx, result, false);
          if (raced) {
            settlePublishedOpponentLedger(emptyLedgerFromReceipt(raced), result, opponentRating);
            return raced;
          }

          const playerRow = await tx.ladderRating.findUnique({
            where: {
              playerId_game_format: {
                playerId: result.playerId,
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
          const receipt = settlePublishedOpponentLedger(ledger, result, opponentRating);
          const playerData = rowFromPlayer(receipt.playerAfter);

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
          await tx.ladderRating.deleteMany({
            where: {
              playerId: result.opponentId,
              game: result.game,
              format: result.format,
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
        settlePublishedOpponentLedger(emptyLedgerFromReceipt(existing), result, opponentRating);
        return existing;
      }
    },
  };
}

function emptyLedgerFromReceipt(receipt: SettlementReceipt): RatingLedger {
  const ledger = emptyLedger();
  ledger.settled.set(receipt.matchId, receipt);
  return ledger;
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
  const ledger = loadLedger({
    ratings: raw.ratings as RatingSnapshot["ratings"],
    settled: raw.settled,
  });
  dropCalibrationBotRatingRows(ledger);
  return ledger;
}

function snapshotHasCalibrationBotRows(directory: string): boolean {
  const file = snapshotPath(directory);
  if (!existsSync(file)) return false;
  const raw = JSON.parse(readFileSync(file, "utf8")) as { ratings?: Array<{ playerId?: unknown }> };
  return Array.isArray(raw.ratings) && raw.ratings.some((row) =>
    typeof row?.playerId === "string" && isCalibrationBotRatingId(row.playerId),
  );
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
  if (snapshotHasCalibrationBotRows(directory)) {
    writeSnapshot(directory, ledger, write);
  }

  const reload = () => {
    ledger = readSnapshot(directory);
  };

  return {
    getRating(playerId, game, format) {
      return enqueue(() => {
        const dropped = dropCalibrationBotRatingRows(ledger);
        const player = ledgerRating(ledger, playerId, game, format);
        if (!dropped) return player;
        try {
          writeSnapshot(directory, ledger, write);
          return player;
        } catch (error) {
          reload();
          throw error;
        }
      });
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
    settlePublishedOpponent(raw, opponentRating) {
      return enqueue(() => {
        const receipt = settlePublishedOpponentLedger(ledger, raw, opponentRating);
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

export const PRISMA_RATING_SNAPSHOT_VERSION = 1;

export type PrismaRatingScope = {
  /** Isolated rehearsal prefix. Omit only for a full operator restore. */
  idPrefix: string;
};

export type PrismaRatingSnapshot = {
  version: typeof PRISMA_RATING_SNAPSHOT_VERSION;
  ratings: Array<{
    playerId: string;
    game: string;
    format: string;
    phase: string;
    rating: number | null;
    games: unknown;
  }>;
  settled: Array<{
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
  }>;
};

function assertDistinctDirectories(liveDirectory: string, backupDirectory: string): void {
  if (resolve(liveDirectory) === resolve(backupDirectory)) {
    invalid("Rating backup directory must be distinct from the live store");
  }
}

function writeAtomicText(file: string, data: string): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, data, "utf8");
  renameSync(tmp, file);
}

function copyAtomicFile(from: string, to: string): void {
  writeAtomicText(to, readFileSync(from, "utf8"));
}

function assertIdPrefix(prefix: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(prefix)) {
    invalid("Rating snapshot prefix must be a short opaque id");
  }
  return prefix;
}

function scopedWhere(scope: PrismaRatingScope | undefined) {
  if (!scope) return undefined;
  const idPrefix = assertIdPrefix(scope.idPrefix);
  return {
    ratings: { playerId: { startsWith: idPrefix } },
    settled: { id: { startsWith: idPrefix } },
    idPrefix,
  };
}

function assertSnapshotIdsInScope(snapshot: PrismaRatingSnapshot, idPrefix: string): void {
  for (const row of snapshot.ratings) {
    if (!row.playerId.startsWith(idPrefix)) {
      invalid("Prisma rating snapshot row is outside the restore prefix");
    }
  }
  for (const row of snapshot.settled) {
    if (!row.id.startsWith(idPrefix)) {
      invalid("Prisma rating snapshot match is outside the restore prefix");
    }
  }
}

function readPrismaRatingSnapshot(raw: unknown): PrismaRatingSnapshot {
  if (!raw || typeof raw !== "object") invalid("Invalid Prisma rating snapshot");
  const value = raw as Record<string, unknown>;
  if (value.version !== PRISMA_RATING_SNAPSHOT_VERSION) {
    invalid("Unsupported Prisma rating snapshot version");
  }
  if (!Array.isArray(value.ratings) || !Array.isArray(value.settled)) {
    invalid("Invalid Prisma rating snapshot");
  }
  const ratings = value.ratings.map((row) => {
    if (!row || typeof row !== "object") invalid("Invalid Prisma rating snapshot");
    const item = row as Record<string, unknown>;
    const player = playerFromRow({
      phase: String(item.phase ?? ""),
      rating: typeof item.rating === "number" ? item.rating : item.rating === null ? null : Number.NaN,
      games: item.games,
    });
    const stored = rowFromPlayer(player);
    return {
      playerId: validateMatchResult({
        id: "snapshot-row",
        game: item.game,
        format: item.format,
        playerId: item.playerId,
        opponentId: "snapshot-opponent",
        outcome: "draw",
      }).playerId,
      game: validateMatchResult({
        id: "snapshot-row",
        game: item.game,
        format: item.format,
        playerId: "snapshot-player",
        opponentId: "snapshot-opponent",
        outcome: "draw",
      }).game,
      format: validateMatchResult({
        id: "snapshot-row",
        game: item.game,
        format: item.format,
        playerId: "snapshot-player",
        opponentId: "snapshot-opponent",
        outcome: "draw",
      }).format,
      phase: stored.phase,
      rating: stored.rating,
      games: stored.games,
    };
  });
  const settled = value.settled.map((row) => {
    const receipt = receiptFromRow({
      id: String((row as { id?: unknown }).id ?? ""),
      game: String((row as { game?: unknown }).game ?? ""),
      format: String((row as { format?: unknown }).format ?? ""),
      playerId: String((row as { playerId?: unknown }).playerId ?? ""),
      opponentId: String((row as { opponentId?: unknown }).opponentId ?? ""),
      outcome: String((row as { outcome?: unknown }).outcome ?? ""),
      playerBefore: (row as { playerBefore?: unknown }).playerBefore,
      opponentBefore: (row as { opponentBefore?: unknown }).opponentBefore,
      playerAfter: (row as { playerAfter?: unknown }).playerAfter,
      opponentAfter: (row as { opponentAfter?: unknown }).opponentAfter,
    }, true);
    return {
      id: receipt.matchId,
      game: receipt.game,
      format: receipt.format,
      playerId: receipt.playerId,
      opponentId: receipt.opponentId,
      outcome: receipt.outcome,
      playerBefore: receipt.playerBefore,
      opponentBefore: receipt.opponentBefore,
      playerAfter: receipt.playerAfter,
      opponentAfter: receipt.opponentAfter,
    };
  });
  return { version: PRISMA_RATING_SNAPSHOT_VERSION, ratings, settled };
}

/**
 * Copy a stopped file store to a backup directory.
 * Validates `ratings.json` before the copy. An empty live store writes an
 * empty snapshot so restore can return to that empty ladder.
 */
export function snapshotFileRatingStore(liveDirectory: string, backupDirectory: string): void {
  assertDistinctDirectories(liveDirectory, backupDirectory);
  mkdirSync(backupDirectory, { recursive: true });
  const liveFile = snapshotPath(liveDirectory);
  if (!existsSync(liveFile)) {
    writeSnapshot(backupDirectory, emptyLedger());
    return;
  }
  readSnapshot(liveDirectory);
  copyAtomicFile(liveFile, snapshotPath(backupDirectory));
}

/**
 * Replace a stopped file store with a validated backup snapshot.
 * Callers must drop any in-process store and reload after restore.
 */
export function restoreFileRatingStore(liveDirectory: string, backupDirectory: string): void {
  assertDistinctDirectories(liveDirectory, backupDirectory);
  const backupFile = snapshotPath(backupDirectory);
  if (!existsSync(backupFile)) {
    invalid("Rating snapshot backup is missing");
  }
  readSnapshot(backupDirectory);
  mkdirSync(liveDirectory, { recursive: true });
  copyAtomicFile(backupFile, snapshotPath(liveDirectory));
  const leftover = `${snapshotPath(liveDirectory)}.tmp`;
  if (existsSync(leftover)) unlinkSync(leftover);
}

/** Dump Prisma ladder rows. Pass `scope` to snapshot only a rehearsal prefix. */
export async function snapshotPrismaRatingStore(
  prisma: PrismaClient,
  destFile: string,
  scope?: PrismaRatingScope,
): Promise<PrismaRatingSnapshot> {
  const where = scopedWhere(scope);
  const [ratings, settled] = await Promise.all([
    prisma.ladderRating.findMany({
      where: where?.ratings,
      orderBy: [{ playerId: "asc" }, { game: "asc" }, { format: "asc" }],
    }),
    prisma.ratingMatchResult.findMany({
      where: where?.settled,
      orderBy: { id: "asc" },
    }),
  ]);
  const snapshot = readPrismaRatingSnapshot({
    version: PRISMA_RATING_SNAPSHOT_VERSION,
    ratings: ratings.filter((row) => !isCalibrationBotRatingId(row.playerId)).map((row) => ({
      playerId: row.playerId,
      game: row.game,
      format: row.format,
      phase: row.phase,
      rating: row.rating,
      games: row.games,
    })),
    settled: settled.map((row) => ({
      id: row.id,
      game: row.game,
      format: row.format,
      playerId: row.playerId,
      opponentId: row.opponentId,
      outcome: row.outcome,
      playerBefore: row.playerBefore,
      opponentBefore: row.opponentBefore,
      playerAfter: row.playerAfter,
      opponentAfter: row.opponentAfter,
    })),
  });
  writeAtomicText(destFile, JSON.stringify(snapshot));
  return snapshot;
}

/**
 * Replace Prisma ladder rows from a snapshot in one transaction.
 * Pass `scope` so a rehearsal restore cannot wipe unrelated rows.
 * A full restore omits `scope` and replaces every ladder row.
 */
export async function restorePrismaRatingStore(
  prisma: PrismaClient,
  sourceFile: string,
  scope?: PrismaRatingScope,
): Promise<PrismaRatingSnapshot> {
  if (!existsSync(sourceFile)) invalid("Prisma rating snapshot backup is missing");
  const snapshot = readPrismaRatingSnapshot(JSON.parse(readFileSync(sourceFile, "utf8")));
  const where = scopedWhere(scope);
  if (where) assertSnapshotIdsInScope(snapshot, where.idPrefix);

  await prisma.$transaction(async (tx) => {
    await tx.ratingMatchResult.deleteMany({ where: where?.settled });
    await tx.ladderRating.deleteMany({ where: where?.ratings });
    const restoredRatings = snapshot.ratings.filter((row) => !isCalibrationBotRatingId(row.playerId));
    if (restoredRatings.length > 0) {
      await tx.ladderRating.createMany({
        data: restoredRatings.map((row) => ({
          playerId: row.playerId,
          game: row.game,
          format: row.format,
          phase: row.phase,
          rating: row.rating,
          games: row.games as Prisma.InputJsonValue,
        })),
      });
    }
    if (snapshot.settled.length > 0) {
      await tx.ratingMatchResult.createMany({
        data: snapshot.settled.map((row) => ({
          id: row.id,
          game: row.game,
          format: row.format,
          playerId: row.playerId,
          opponentId: row.opponentId,
          outcome: row.outcome,
          playerBefore: row.playerBefore as Prisma.InputJsonValue,
          opponentBefore: row.opponentBefore as Prisma.InputJsonValue,
          playerAfter: row.playerAfter as Prisma.InputJsonValue,
          opponentAfter: row.opponentAfter as Prisma.InputJsonValue,
        })),
      });
    }
  });
  return snapshot;
}
