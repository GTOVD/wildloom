// Expedition integrity monitoring for the ranked gate.
//
// Detects simple win-trade, repeated same-opponent farming, claimed
// results that cannot match the stored replay, a new identity winning
// far above expected placement pace, and a one-match rating jump past
// the published Elo K bound. Flags are recorded for moderator review.
// This module never bans, mutes, or kicks.
// Open flags are copied onto the moderation book as review items.
//
// Ranked matchmaking stays off. Friendly expedition duels stay unrated.
// Guest bearer keys and save digests are rejected as player or match IDs
// and are never written to the flag store.
// Rating-anomaly checks run when a caller supplies numeric before/after
// ratings, or when both seats have stored ratings the host observer can
// read. The observer never settles a nearby duel.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  ELO_K, PLACEMENT_GAMES, isEstablished,
  type RatedPlayer, type RatingStore, type SettlementReceipt,
} from "@wildloom/rating";
import { RATING_FORMAT, RATING_GAME, ratingPlayerId } from "./ratingHttp.js";
import { loadReplay, verifyReplay, type Replay } from "./replay.js";

export const INTEGRITY_VERSION = 1;
/** Flags stay open for a moderator. There is no automatic ban path. */
export const INTEGRITY_AUTO_BAN = false;

export const FARM_PAIR_MATCHES = 5;
export const FARM_WINDOW_MS = 24 * 60 * 60 * 1000;
export const WIN_TRADE_MATCHES = 4;
export const WIN_TRADE_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Placement window from F07. A new identity is still inside this many games. */
export const SMURF_WINDOW_GAMES = PLACEMENT_GAMES;
/** Need enough games before a win rate is treated as placement pace. */
export const SMURF_MIN_GAMES = 5;
/** Expected placement pace is an even record. */
export const SMURF_EXPECTED_WIN_RATE = 0.5;
/** Far above expected placement pace. 4-1 is 0.8; 3-2 is not flagged. */
export const SMURF_WIN_RATE = 0.8;
/**
 * Documented one-match rating bound. F07 published Elo uses K=20, so an
 * honest established update cannot move a rating by more than this.
 */
export const RATING_JUMP_BOUND = ELO_K;

const GUEST_KEY_PATTERN = /^[0-9a-f]{64}$/i;
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const HISTORY_LIMIT = 2000;
const FLAG_KINDS: ReadonlySet<string> = new Set([
  "farm_pair",
  "win_trade",
  "result_mismatch",
  "replay_invalid",
  "smurf",
  "rating_anomaly",
]);

export type IntegrityResult = "p1" | "p2" | "draw";
export type IntegrityFlagKind =
  | "farm_pair"
  | "win_trade"
  | "result_mismatch"
  | "replay_invalid"
  | "smurf"
  | "rating_anomaly";

export type IntegritySeatRating = {
  before: number;
  after: number;
};

export type IntegrityObservation = {
  matchId: string;
  p1Id: string;
  p2Id: string;
  result: IntegrityResult;
  replay?: Replay;
  /** When true, a missing replay is itself a review flag. */
  expectReplay?: boolean;
  at?: number;
  /** Optional established ratings. Omit when the host has no rating store. */
  p1Rating?: IntegritySeatRating;
  p2Rating?: IntegritySeatRating;
  /** Current stored ratings. Used only when both seats have a stored value. */
  p1StoredRating?: number;
  p2StoredRating?: number;
};

export type IntegrityFlagStatus = "open" | "closed";

export type IntegrityFlag = {
  id: string;
  kind: IntegrityFlagKind;
  status: IntegrityFlagStatus;
  disposition: "review";
  playerIds: [string, string];
  matchIds: string[];
  reason: string;
  at: number;
};

export type IntegrityReport = {
  matchId: string;
  duplicate: boolean;
  flags: IntegrityFlag[];
  banned: false;
};

export type IntegrityWriter = (file: string, data: string) => void;

export type IntegrityMonitor = {
  observe(raw: IntegrityObservation): IntegrityReport;
  listFlags(): IntegrityFlag[];
  listOpenFlags(): IntegrityFlag[];
  closeFlag(id: string): boolean;
};

type StoredMatch = {
  matchId: string;
  p1Id: string;
  p2Id: string;
  result: IntegrityResult;
  at: number;
};

type IntegritySnapshot = {
  version: typeof INTEGRITY_VERSION;
  matches: StoredMatch[];
  flags: IntegrityFlag[];
  seenRatings: Array<{ playerId: string; rating: number }>;
};

export type HostRatingReader = Pick<RatingStore, "getRating" | "getSettlement">;

export const defaultIntegrityWrite: IntegrityWriter = (file, data) => {
  writeFileSync(file, data, "utf8");
};

function invalid(message: string): never {
  throw new Error(message);
}

function assertToken(value: unknown, label: string): string {
  if (typeof value !== "string" || !ID_PATTERN.test(value)) {
    invalid(`${label} must be a short opaque id`);
  }
  if (GUEST_KEY_PATTERN.test(value)) {
    invalid(`${label} must not be a guest key or save digest`);
  }
  return value;
}

function assertResult(value: unknown): IntegrityResult {
  if (value === "p1" || value === "p2" || value === "draw") return value;
  invalid("result must be p1, p2, or draw");
}

function assertFlagKind(value: unknown): IntegrityFlagKind {
  if (typeof value === "string" && FLAG_KINDS.has(value)) return value as IntegrityFlagKind;
  invalid("Invalid integrity flag kind");
}

function assertSeatRating(value: unknown, label: string): IntegritySeatRating | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object") invalid(`${label} must include before and after ratings`);
  const seat = value as { before?: unknown; after?: unknown };
  if (typeof seat.before !== "number" || !Number.isFinite(seat.before)) {
    invalid(`${label}.before must be a finite rating`);
  }
  if (typeof seat.after !== "number" || !Number.isFinite(seat.after)) {
    invalid(`${label}.after must be a finite rating`);
  }
  return { before: seat.before, after: seat.after };
}

function assertStoredRating(value: unknown, label: string): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    invalid(`${label} must be a finite rating`);
  }
  return value;
}

function establishedRating(player: RatedPlayer): number | undefined {
  return isEstablished(player) ? player.rating : undefined;
}

function seatFromReceipt(
  receipt: SettlementReceipt,
  ratingId: string,
): IntegritySeatRating | undefined {
  if (receipt.playerId === ratingId) {
    const before = establishedRating(receipt.playerBefore);
    const after = establishedRating(receipt.playerAfter);
    if (before === undefined || after === undefined) return undefined;
    return { before, after };
  }
  if (receipt.opponentId === ratingId) {
    const before = establishedRating(receipt.opponentBefore);
    const after = establishedRating(receipt.opponentAfter);
    if (before === undefined || after === undefined) return undefined;
    return { before, after };
  }
  return undefined;
}

/** Opaque, stable subject id. Never persist the guest digest itself. */
export function integrityPlayerId(stableId: string): string {
  if (typeof stableId !== "string" || !stableId) invalid("Invalid integrity subject");
  return `p-${createHash("sha256").update(`wildloom-integrity-v1:${stableId}`).digest("hex").slice(0, 32)}`;
}

export function pairKey(left: string, right: string): [string, string] {
  return left < right ? [left, right] : [right, left];
}

function cloneFlag(flag: IntegrityFlag): IntegrityFlag {
  return {
    ...flag,
    playerIds: [flag.playerIds[0], flag.playerIds[1]],
    matchIds: [...flag.matchIds],
  };
}

function snapshotPath(directory: string): string {
  return join(directory, "integrity.json");
}

function emptySnapshot(): IntegritySnapshot {
  return { version: INTEGRITY_VERSION, matches: [], flags: [], seenRatings: [] };
}

function readSnapshot(directory: string): IntegritySnapshot {
  const file = snapshotPath(directory);
  if (!existsSync(file)) return emptySnapshot();
  const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  if (typeof raw.version === "number" && raw.version > INTEGRITY_VERSION) {
    throw new Error("Unsupported integrity store version");
  }
  if (raw.version !== INTEGRITY_VERSION || !Array.isArray(raw.matches) || !Array.isArray(raw.flags)) {
    invalid("Invalid integrity store");
  }
  const matches = (raw.matches as StoredMatch[]).map((row) => ({
    matchId: assertToken(row.matchId, "match id"),
    p1Id: assertToken(row.p1Id, "p1Id"),
    p2Id: assertToken(row.p2Id, "p2Id"),
    result: assertResult(row.result),
    at: Number.isFinite(row.at) ? row.at : 0,
  }));
  const flags = (raw.flags as IntegrityFlag[]).map((flag) => cloneFlag({
    id: String(flag.id),
    kind: assertFlagKind(flag.kind),
    status: flag.status === "closed" ? "closed" : "open",
    disposition: "review",
    playerIds: pairKey(assertToken(flag.playerIds?.[0], "playerIds"), assertToken(flag.playerIds?.[1], "playerIds")),
    matchIds: Array.isArray(flag.matchIds) ? flag.matchIds.map((id) => assertToken(id, "match id")) : [],
    reason: String(flag.reason ?? ""),
    at: Number.isFinite(flag.at) ? flag.at : 0,
  }));
  const seenRatings = Array.isArray(raw.seenRatings)
    ? (raw.seenRatings as Array<{ playerId?: unknown; rating?: unknown }>).flatMap((row) => {
      if (typeof row?.rating !== "number" || !Number.isFinite(row.rating)) return [];
      try {
        return [{ playerId: assertToken(row.playerId, "playerId"), rating: row.rating }];
      } catch {
        return [];
      }
    })
    : [];
  return { version: INTEGRITY_VERSION, matches, flags, seenRatings };
}

function writeSnapshot(
  directory: string,
  snapshot: IntegritySnapshot,
  write: IntegrityWriter = defaultIntegrityWrite,
): void {
  mkdirSync(directory, { recursive: true });
  const file = snapshotPath(directory);
  const tmp = `${file}.tmp`;
  const json = JSON.stringify(snapshot);
  if (/[0-9a-f]{64}/i.test(json)) {
    throw new Error("Integrity store contains a guest key");
  }
  write(tmp, json);
  renameSync(tmp, file);
}

function winnerId(match: StoredMatch): string | undefined {
  if (match.result === "p1") return match.p1Id;
  if (match.result === "p2") return match.p2Id;
  return undefined;
}

function pairMatches(matches: readonly StoredMatch[], left: string, right: string, now: number, windowMs: number): StoredMatch[] {
  const [a, b] = pairKey(left, right);
  return matches.filter((match) => {
    const [p, q] = pairKey(match.p1Id, match.p2Id);
    return p === a && q === b && now - match.at <= windowMs;
  });
}

function upsertFlag(flags: IntegrityFlag[], next: IntegrityFlag): IntegrityFlag {
  const index = flags.findIndex((flag) => flag.id === next.id);
  if (index >= 0) flags[index] = next;
  else flags.push(next);
  return cloneFlag(next);
}

function inspectReplay(observation: IntegrityObservation): IntegrityFlag | undefined {
  const replay = observation.replay;
  const [a, b] = pairKey(observation.p1Id, observation.p2Id);
  if (!replay) {
    if (!observation.expectReplay) return undefined;
    return {
      id: `replay-invalid:${observation.matchId}`,
      kind: "replay_invalid",
      status: "open",
      disposition: "review",
      playerIds: [a, b],
      matchIds: [observation.matchId],
      reason: "Finished duel has no readable replay to confirm the result",
      at: observation.at ?? Date.now(),
    };
  }
  if (replay.id !== observation.matchId) {
    return {
      id: `result-mismatch:${observation.matchId}`,
      kind: "result_mismatch",
      status: "open",
      disposition: "review",
      playerIds: [a, b],
      matchIds: [observation.matchId],
      reason: `Replay id ${replay.id} does not match claimed match ${observation.matchId}`,
      at: observation.at ?? Date.now(),
    };
  }
  try {
    verifyReplay(replay);
  } catch (error) {
    const detail = error instanceof Error ? error.message : "replay verification failed";
    return {
      id: `replay-invalid:${observation.matchId}`,
      kind: "replay_invalid",
      status: "open",
      disposition: "review",
      playerIds: [a, b],
      matchIds: [observation.matchId],
      reason: `Replay cannot support the claimed result: ${detail}`,
      at: observation.at ?? Date.now(),
    };
  }
  if (replay.terminal.result !== observation.result) {
    return {
      id: `result-mismatch:${observation.matchId}`,
      kind: "result_mismatch",
      status: "open",
      disposition: "review",
      playerIds: [a, b],
      matchIds: [observation.matchId],
      reason: `Claimed result ${observation.result} != replay result ${replay.terminal.result}`,
      at: observation.at ?? Date.now(),
    };
  }
  return undefined;
}

function farmFlag(matches: StoredMatch[], left: string, right: string, now: number): IntegrityFlag | undefined {
  const recent = pairMatches(matches, left, right, now, FARM_WINDOW_MS);
  if (recent.length < FARM_PAIR_MATCHES) return undefined;
  const [a, b] = pairKey(left, right);
  return {
    id: `farm-pair:${a}:${b}`,
    kind: "farm_pair",
    status: "open",
    disposition: "review",
    playerIds: [a, b],
    matchIds: recent.map((match) => match.matchId),
    reason: `Same pair completed ${recent.length} matches within ${FARM_WINDOW_MS}ms`,
    at: now,
  };
}

function winTradeFlag(matches: StoredMatch[], left: string, right: string, now: number): IntegrityFlag | undefined {
  const recent = pairMatches(matches, left, right, now, WIN_TRADE_WINDOW_MS);
  if (recent.length < WIN_TRADE_MATCHES) return undefined;
  const [a, b] = pairKey(left, right);
  let winsA = 0;
  let winsB = 0;
  for (const match of recent) {
    const winner = winnerId(match);
    if (winner === a) winsA++;
    else if (winner === b) winsB++;
  }
  if (winsA < 1 || winsB < 1) return undefined;
  return {
    id: `win-trade:${a}:${b}`,
    kind: "win_trade",
    status: "open",
    disposition: "review",
    playerIds: [a, b],
    matchIds: recent.map((match) => match.matchId),
    reason: `Same pair traded wins (${winsA}-${winsB}) across ${recent.length} matches`,
    at: now,
  };
}

function playerMatches(matches: readonly StoredMatch[], playerId: string): StoredMatch[] {
  return matches.filter((match) => match.p1Id === playerId || match.p2Id === playerId);
}

function playerScore(match: StoredMatch, playerId: string): number {
  if (match.result === "draw") return 0.5;
  return winnerId(match) === playerId ? 1 : 0;
}

function smurfFlag(
  matches: StoredMatch[],
  playerId: string,
  opponentId: string,
  now: number,
): IntegrityFlag | undefined {
  const played = playerMatches(matches, playerId);
  if (played.length < SMURF_MIN_GAMES || played.length > SMURF_WINDOW_GAMES) return undefined;
  let score = 0;
  for (const match of played) score += playerScore(match, playerId);
  const winRate = score / played.length;
  if (winRate < SMURF_WIN_RATE) return undefined;
  const [a, b] = pairKey(playerId, opponentId);
  return {
    id: `smurf:${playerId}`,
    kind: "smurf",
    status: "open",
    disposition: "review",
    playerIds: [a, b],
    matchIds: played.map((match) => match.matchId),
    reason: `New identity scored ${score}/${played.length} (${winRate}) in the first ${SMURF_WINDOW_GAMES} games; expected placement pace is ${SMURF_EXPECTED_WIN_RATE}`,
    at: now,
  };
}

function ratingAnomalyFlag(
  observation: IntegrityObservation,
  playerId: string,
  opponentId: string,
  seat: IntegritySeatRating | undefined,
): IntegrityFlag | undefined {
  if (!seat) return undefined;
  const jump = Math.abs(seat.after - seat.before);
  if (jump <= RATING_JUMP_BOUND) return undefined;
  const [a, b] = pairKey(playerId, opponentId);
  return {
    id: `rating-anomaly:${observation.matchId}:${playerId}`,
    kind: "rating_anomaly",
    status: "open",
    disposition: "review",
    playerIds: [a, b],
    matchIds: [observation.matchId],
    reason: `Rating moved ${jump} after one match; documented bound is ${RATING_JUMP_BOUND}`,
    at: observation.at ?? Date.now(),
  };
}

export function createIntegrityMonitor({
  directory,
  write = defaultIntegrityWrite,
  now = () => Date.now(),
}: {
  directory?: string;
  write?: IntegrityWriter;
  now?: () => number;
} = {}): IntegrityMonitor {
  let snapshot = directory ? readSnapshot(directory) : emptySnapshot();
  const lastRatings = new Map(snapshot.seenRatings.map((row) => [row.playerId, row.rating]));

  const persist = () => {
    snapshot.seenRatings = [...lastRatings.entries()].map(([playerId, rating]) => ({ playerId, rating }));
    if (!directory) return;
    writeSnapshot(directory, snapshot, write);
  };

  return {
    observe(raw) {
      const matchId = assertToken(raw.matchId, "match id");
      const p1Id = assertToken(raw.p1Id, "p1Id");
      const p2Id = assertToken(raw.p2Id, "p2Id");
      if (p1Id === p2Id) invalid("Integrity observation requires two distinct players");
      const result = assertResult(raw.result);
      const at = Number.isFinite(raw.at) ? raw.at as number : now();
      const p1StoredRating = assertStoredRating(raw.p1StoredRating, "p1StoredRating");
      const p2StoredRating = assertStoredRating(raw.p2StoredRating, "p2StoredRating");
      let p1Rating = assertSeatRating(raw.p1Rating, "p1Rating");
      let p2Rating = assertSeatRating(raw.p2Rating, "p2Rating");
      if (!p1Rating && !p2Rating && p1StoredRating !== undefined && p2StoredRating !== undefined) {
        p1Rating = { before: lastRatings.get(p1Id) ?? p1StoredRating, after: p1StoredRating };
        p2Rating = { before: lastRatings.get(p2Id) ?? p2StoredRating, after: p2StoredRating };
      }
      const observation: IntegrityObservation = {
        matchId, p1Id, p2Id, result, at,
        ...(raw.replay ? { replay: raw.replay } : {}),
        ...(raw.expectReplay ? { expectReplay: true } : {}),
        ...(p1Rating ? { p1Rating } : {}),
        ...(p2Rating ? { p2Rating } : {}),
        ...(p1StoredRating !== undefined ? { p1StoredRating } : {}),
        ...(p2StoredRating !== undefined ? { p2StoredRating } : {}),
      };

      const existing = snapshot.matches.find((match) => match.matchId === matchId);
      if (existing) {
        return {
          matchId,
          duplicate: true,
          flags: snapshot.flags.filter((flag) => flag.matchIds.includes(matchId)).map(cloneFlag),
          banned: false,
        };
      }

      snapshot.matches.push({ matchId, p1Id, p2Id, result, at });
      if (snapshot.matches.length > HISTORY_LIMIT) {
        snapshot.matches = snapshot.matches.slice(snapshot.matches.length - HISTORY_LIMIT);
      }

      const raised: IntegrityFlag[] = [];
      const replayFlag = inspectReplay(observation);
      if (replayFlag) raised.push(upsertFlag(snapshot.flags, replayFlag));
      const farm = farmFlag(snapshot.matches, p1Id, p2Id, at);
      if (farm) raised.push(upsertFlag(snapshot.flags, farm));
      const trade = winTradeFlag(snapshot.matches, p1Id, p2Id, at);
      if (trade) raised.push(upsertFlag(snapshot.flags, trade));
      const smurfP1 = smurfFlag(snapshot.matches, p1Id, p2Id, at);
      if (smurfP1) raised.push(upsertFlag(snapshot.flags, smurfP1));
      const smurfP2 = smurfFlag(snapshot.matches, p2Id, p1Id, at);
      if (smurfP2) raised.push(upsertFlag(snapshot.flags, smurfP2));
      const jumpP1 = ratingAnomalyFlag(observation, p1Id, p2Id, observation.p1Rating);
      if (jumpP1) raised.push(upsertFlag(snapshot.flags, jumpP1));
      const jumpP2 = ratingAnomalyFlag(observation, p2Id, p1Id, observation.p2Rating);
      if (jumpP2) raised.push(upsertFlag(snapshot.flags, jumpP2));
      if (p1StoredRating !== undefined && p2StoredRating !== undefined) {
        lastRatings.set(p1Id, p1StoredRating);
        lastRatings.set(p2Id, p2StoredRating);
      }

      persist();
      return { matchId, duplicate: false, flags: raised.map(cloneFlag), banned: false };
    },
    listFlags() {
      return snapshot.flags.map(cloneFlag);
    },
    listOpenFlags() {
      return snapshot.flags.filter((flag) => flag.status === "open").map(cloneFlag);
    },
    closeFlag(id: string) {
      const token = typeof id === "string" ? id : "";
      const flag = snapshot.flags.find((item) => item.id === token);
      if (!flag || flag.status !== "open") return false;
      flag.status = "closed";
      persist();
      return true;
    },
  };
}

export function integrityDirectoryForReplays(replayDir: string): string {
  return join(dirname(replayDir), "integrity");
}

const hostMonitors = new Map<string, IntegrityMonitor>();

function hostMonitor(directory: string): IntegrityMonitor {
  const existing = hostMonitors.get(directory);
  if (existing) return existing;
  const created = createIntegrityMonitor({ directory });
  hostMonitors.set(directory, created);
  return created;
}

async function readHostStoredRatings(input: {
  matchId: string;
  p1Digest: string;
  p2Digest: string;
  ratingStore: HostRatingReader;
}): Promise<Pick<IntegrityObservation, "p1Rating" | "p2Rating" | "p1StoredRating" | "p2StoredRating">> {
  const p1RatingId = ratingPlayerId(input.p1Digest);
  const p2RatingId = ratingPlayerId(input.p2Digest);
  try {
    const receipt = await input.ratingStore.getSettlement(input.matchId);
    if (receipt) {
      const p1Rating = seatFromReceipt(receipt, p1RatingId);
      const p2Rating = seatFromReceipt(receipt, p2RatingId);
      if (p1Rating && p2Rating) return { p1Rating, p2Rating };
    }
    const [p1, p2] = await Promise.all([
      input.ratingStore.getRating(p1RatingId, RATING_GAME, RATING_FORMAT),
      input.ratingStore.getRating(p2RatingId, RATING_GAME, RATING_FORMAT),
    ]);
    const p1StoredRating = establishedRating(p1);
    const p2StoredRating = establishedRating(p2);
    if (p1StoredRating === undefined || p2StoredRating === undefined) return {};
    return { p1StoredRating, p2StoredRating };
  } catch {
    return {};
  }
}

function observeHostDuelNow(
  input: {
    matchId: string;
    replayDir: string;
    p1Digest: string;
    p2Digest: string;
    result: IntegrityResult;
  },
  stored: Pick<IntegrityObservation, "p1Rating" | "p2Rating" | "p1StoredRating" | "p2StoredRating"> = {},
): IntegrityReport {
  const directory = integrityDirectoryForReplays(input.replayDir);
  const monitor = hostMonitor(directory);
  let replay: Replay | undefined;
  try {
    replay = loadReplay(join(input.replayDir, `${input.matchId}.json`));
  } catch {
    replay = undefined;
  }
  return monitor.observe({
    matchId: input.matchId,
    p1Id: integrityPlayerId(input.p1Digest),
    p2Id: integrityPlayerId(input.p2Digest),
    result: input.result,
    expectReplay: true,
    ...(replay ? { replay } : {}),
    ...stored,
  });
}

type HostDuelObservation = {
  matchId: string;
  replayDir: string;
  p1Digest: string;
  p2Digest: string;
  result: IntegrityResult;
};

/** Host hook for a finished friendly duel. Records flags; never bans or settles. */
export function observeHostDuel(input: HostDuelObservation): IntegrityReport;
export function observeHostDuel(input: HostDuelObservation & { ratingStore: HostRatingReader }): Promise<IntegrityReport>;
export function observeHostDuel(input: HostDuelObservation & { ratingStore?: HostRatingReader }): IntegrityReport | Promise<IntegrityReport>;
export function observeHostDuel(input: HostDuelObservation & { ratingStore?: HostRatingReader }): IntegrityReport | Promise<IntegrityReport> {
  if (!input.ratingStore) return observeHostDuelNow(input);
  return readHostStoredRatings({
    matchId: input.matchId,
    p1Digest: input.p1Digest,
    p2Digest: input.p2Digest,
    ratingStore: input.ratingStore,
  }).then((stored) => observeHostDuelNow(input, stored));
}

export function listHostIntegrityFlags(replayDir: string): IntegrityFlag[] {
  return hostMonitor(integrityDirectoryForReplays(replayDir)).listOpenFlags();
}

/** Close a review flag so a dismissed item is not re-queued after restart. Never bans. */
export function closeHostIntegrityFlag(replayDir: string, id: string): boolean {
  return hostMonitor(integrityDirectoryForReplays(replayDir)).closeFlag(id);
}
