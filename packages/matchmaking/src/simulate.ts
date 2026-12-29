import { PROVISIONAL_RATING } from "@wildloom/rating";

import {
  CALIBRATION_BOT_AFTER_MS,
  MatchmakingQueue,
} from "./queue";
import { MAX_WINDOW, ratingWindow, WIDEN_EVERY_MS } from "./window";
import type { MatchPreview, QueueTicket } from "./types";

const GAME = "expedition";
const FORMAT = "ladder";

function established(
  playerId: string,
  publicRating: number,
  extras: Partial<QueueTicket> = {},
): QueueTicket {
  return {
    playerId,
    game: GAME,
    format: FORMAT,
    phase: "established",
    publicRating,
    helperOptOut: true,
    queuedAt: 0,
    ...extras,
  };
}

function placer(
  playerId: string,
  extras: Partial<QueueTicket> = {},
): QueueTicket {
  return {
    playerId,
    game: GAME,
    format: FORMAT,
    phase: "placement",
    publicRating: PROVISIONAL_RATING,
    placementGamesPlayed: 0,
    helperOptOut: true,
    queuedAt: 0,
    ...extras,
  };
}

export interface SparsePairResult {
  matched: boolean;
  waitMs: number | null;
  ratingGap: number;
  windowAtMatch: number | null;
  remaining: number;
}

export interface SparseQueueSimResult {
  closePair: SparsePairResult;
  distantPair: SparsePairResult;
  extremePair: SparsePairResult;
}

export interface CalibrationBotSimResult {
  matched: boolean;
  opponentKind: "human" | "calibration-bot" | null;
  waitMs: number | null;
  botAfterMs: number;
  preview: MatchPreview;
  humanPreferredOverBot: boolean;
}

export interface PlacerIsolationSimResult {
  matchedEstablished: boolean;
  matchedPlacerPeer: boolean;
  lonelyPlacerGotBot: boolean;
}

export interface HelperOptOutSimResult {
  isolationBlocksHelper: boolean;
  optedInHelperMatched: boolean;
  optedOutHelperMatched: boolean;
  optedInHelperWinStake: number | null;
}

export interface MatchmakingSimReport {
  sparse: SparseQueueSimResult;
  bots: CalibrationBotSimResult;
  isolation: PlacerIsolationSimResult;
  helpers: HelperOptOutSimResult;
}

function runPair(
  ratingA: number,
  ratingB: number,
  horizonMs: number,
): SparsePairResult {
  const queue = new MatchmakingQueue({
    now: () => 0,
    allowEstablishedBots: false,
  });
  queue.enqueue(established("a", ratingA, { queuedAt: 0 }));
  queue.enqueue(established("b", ratingB, { queuedAt: 0 }));
  const gap = Math.abs(ratingA - ratingB);

  for (let now = 0; now <= horizonMs; now += 1_000) {
    const matches = queue.tick(now);
    if (matches.length > 0) {
      return {
        matched: true,
        waitMs: now,
        ratingGap: gap,
        windowAtMatch: matches[0]!.windowUsed,
        remaining: queue.size(),
      };
    }
  }

  return {
    matched: false,
    waitMs: null,
    ratingGap: gap,
    windowAtMatch: null,
    remaining: queue.size(),
  };
}

/** Two close ratings, one pair that needs widening, one gap beyond the cap. */
export function runSparseQueueSim(): SparseQueueSimResult {
  const horizon = WIDEN_EVERY_MS * 20;
  return {
    closePair: runPair(1500, 1540, horizon),
    distantPair: runPair(1500, 1680, horizon),
    extremePair: runPair(1200, 1200 + MAX_WINDOW + 80, horizon),
  };
}

export function runCalibrationBotSim(): CalibrationBotSimResult {
  const lonely = new MatchmakingQueue({ now: () => 0 });
  lonely.enqueue(placer("solo", { queuedAt: 0 }));

  let preview: MatchPreview | null = null;
  let waitMs: number | null = null;
  let opponentKind: CalibrationBotSimResult["opponentKind"] = null;

  for (let now = 0; now <= CALIBRATION_BOT_AFTER_MS + 5_000; now += 1_000) {
    const matches = lonely.tick(now);
    if (matches.length === 0) continue;
    const human =
      matches[0]!.a.kind === "human" ? matches[0]!.a : matches[0]!.b;
    const opponent =
      matches[0]!.a.kind === "human" ? matches[0]!.b : matches[0]!.a;
    preview = human.preview;
    waitMs = now;
    opponentKind = opponent.kind;
    break;
  }

  if (!preview || waitMs === null) {
    throw new Error("calibration bot simulation never produced a match");
  }

  const pair = new MatchmakingQueue({ now: () => 0 });
  pair.enqueue(placer("p1", { queuedAt: 0 }));
  pair.enqueue(placer("p2", { queuedAt: 0 }));
  const humanMatch = pair.tick(CALIBRATION_BOT_AFTER_MS);
  const humanPreferredOverBot =
    humanMatch.length === 1 &&
    humanMatch[0]!.a.kind === "human" &&
    humanMatch[0]!.b.kind === "human";

  return {
    matched: true,
    opponentKind,
    waitMs,
    botAfterMs: CALIBRATION_BOT_AFTER_MS,
    preview,
    humanPreferredOverBot,
  };
}

export function runPlacerIsolationSim(): PlacerIsolationSimResult {
  const mixed = new MatchmakingQueue({
    now: () => 0,
    placerIsolation: true,
  });
  mixed.enqueue(placer("p"));
  mixed.enqueue(established("vet", 1500, { helperOptOut: false }));
  const mixedMatch = mixed.tick(0);

  const peers = new MatchmakingQueue({
    now: () => 0,
    placerIsolation: true,
  });
  peers.enqueue(placer("p1"));
  peers.enqueue(placer("p2"));
  const peerMatch = peers.tick(0);

  const lonely = new MatchmakingQueue({
    now: () => 0,
    placerIsolation: true,
  });
  lonely.enqueue(placer("solo"));
  lonely.enqueue(established("vet", 1500, { helperOptOut: false }));
  const botMatch = lonely.tick(CALIBRATION_BOT_AFTER_MS);
  const lonelyPlacerGotBot = botMatch.some((match) => {
    const seats = [match.a, match.b];
    return (
      seats.some((seat) => seat.playerId === "solo") &&
      seats.some((seat) => seat.kind === "calibration-bot")
    );
  });

  return {
    matchedEstablished: mixedMatch.length > 0,
    matchedPlacerPeer: peerMatch.length === 1,
    lonelyPlacerGotBot,
  };
}

export function runHelperOptOutSim(): HelperOptOutSimResult {
  const isolated = new MatchmakingQueue({
    now: () => 0,
    placerIsolation: true,
  });
  isolated.enqueue(placer("p"));
  isolated.enqueue(established("helper", 1500, { helperOptOut: false }));

  const optedIn = new MatchmakingQueue({
    now: () => 0,
    placerIsolation: false,
  });
  optedIn.enqueue(placer("p"));
  optedIn.enqueue(established("helper", 1500, { helperOptOut: false }));
  const optedInMatch = optedIn.tick(0);
  const helperSeat = optedInMatch[0]
    ? optedInMatch[0].a.playerId === "helper"
      ? optedInMatch[0].a
      : optedInMatch[0].b
    : null;

  const optedOut = new MatchmakingQueue({
    now: () => 0,
    placerIsolation: false,
  });
  optedOut.enqueue(placer("p"));
  optedOut.enqueue(established("optout", 1500, { helperOptOut: true }));

  return {
    isolationBlocksHelper: isolated.tick(0).length === 0,
    optedInHelperMatched: optedInMatch.length === 1,
    optedOutHelperMatched: optedOut.tick(0).length > 0,
    optedInHelperWinStake: helperSeat?.preview.stakes.win ?? null,
  };
}

export function runAllSimulations(): MatchmakingSimReport {
  return {
    sparse: runSparseQueueSim(),
    bots: runCalibrationBotSim(),
    isolation: runPlacerIsolationSim(),
    helpers: runHelperOptOutSim(),
  };
}

export function formatSimReport(report: MatchmakingSimReport): string {
  const { sparse, bots, isolation, helpers } = report;
  return [
    "F09 matchmaking simulation",
    `sparse close: matched=${sparse.closePair.matched} waitMs=${sparse.closePair.waitMs} gap=${sparse.closePair.ratingGap} window=${sparse.closePair.windowAtMatch}`,
    `sparse distant: matched=${sparse.distantPair.matched} waitMs=${sparse.distantPair.waitMs} gap=${sparse.distantPair.ratingGap} window=${sparse.distantPair.windowAtMatch}`,
    `sparse extreme: matched=${sparse.extremePair.matched} remaining=${sparse.extremePair.remaining} gap=${sparse.extremePair.ratingGap} cap=${MAX_WINDOW} window@horizon=${ratingWindow(WIDEN_EVERY_MS * 20)}`,
    `bots: matched=${bots.matched} kind=${bots.opponentKind} waitMs=${bots.waitMs} placementGame=${bots.preview.stakes.placementGame} humanPreferred=${bots.humanPreferredOverBot}`,
    `isolation: vsEstablished=${isolation.matchedEstablished} placerPeer=${isolation.matchedPlacerPeer} lonelyBot=${isolation.lonelyPlacerGotBot}`,
    `helpers: isolationBlocks=${helpers.isolationBlocksHelper} optedIn=${helpers.optedInHelperMatched} optedOut=${helpers.optedOutHelperMatched} helperWinStake=${helpers.optedInHelperWinStake}`,
  ].join("\n");
}
