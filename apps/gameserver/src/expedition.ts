import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  COLLECTION_SIZE, DUEL_BANK_MS, DUEL_WINDOW_MS, EXPEDITION_ABSORB_HEAL_LIVE, EXPEDITION_CUSTOM_MOVES_LIVE, EXPEDITION_LOADOUT_MESSAGE_BYTES,
  INTEREST_RADIUS, PARTY_SIZE, PRESENCE_TIMEOUT_MS, PREVIEW_MS, REACH, RESUME_GRACE_MS, RULESET_ID, TEAM_PREVIEW_SIZE, WATER, WILD_TURN_MS, species,
  resistancesOf,
  ExpeditionLoadoutError, acceptLoadoutIntent, companionLoadoutKey, defaultLoadoutMove,
  findLoadoutMove, liveActionForMove, liveMoveFromDraft, loadoutForCompanion, sealDefaultMove,
  timeoutDefaultAction, viewLoadout,
  type Companion, type Duel, type ExpeditionEvent, type ExpeditionStoredLoadout, type Explorer, type Intent,
  type Journal, type Move, type PackPreview, type Point, type PreviewCandidate, type RoomSettings, type Sighting, type TeamPreview,
  isArenaIntent, isRankedQueueIntent, parseCommitment,
} from "@wildloom/protocol";
import {
  FAIRNESS_HASH, FAIRNESS_SCHEME, createSendInSession, createTurnSession, fairnessLiveFromEnv,
  type FairnessSendInTranscript, type FairnessTurnTranscript, type SendInSession, type TurnSession,
} from "./fairness.js";
import {
  aiChooseAction, applyReplacement, createBattle, defaultReplacementIndex, legalSwitchTarget,
  needsReplacement, parseAction, parseActionChoice,
  previewOf, resolveTurn, sanitizeSide,
  type ActionChoice, type BattleRules, type BattleState, type CustomMoveMods,
} from "./arcadeBattle.js";
import { resolveV2Turn } from "./v2Battle.js";
import { acceptComposedMove } from "./composer.js";
import { ExpeditionPassiveError, applyTrainerBonuses, rolledWildPassives, validatePassiveSelection, validateTrainerPassiveSelection } from "./passiveLoadout.js";
import {
  RoomSettingsError, clampRoomLevel, readRoomSettings, validateRoomSettings, writeRoomSettings,
} from "./roomSettings.js";
import { matchup, pulseResponse } from "./arcadePhysics.js";
import {
  distance, ecology, freshSeed, inspect, materialize, starters, type Identity, type Wild,
} from "./ecology.js";
import { cloneSave, load, syncSaveProgress, writeAtomic, type Save, type SaveWriter } from "./save.js";
import { applyLoadoutV3Edit, LoadoutV3Error } from "./loadoutV3.js";
import type { PointBuyInput } from "@wildloom/combat";
import {
  UnlockError, buyCosmetic, chooseCompanionTrait, companionTraitChoice, emptyUnlocks,
  grantCosmetic, grantMarks, grantWildWin, MARKS_PER_WILD_WIN, respecCost, respecTraining, unlockSidegrade,
} from "./unlocks.js";
import {
  LIVE_TRAINING_DEFAULT, TrainingError, applyTrainingEdit, findUnit, inspectTrained,
  materializeTrained, viewTrainingLedger,
} from "./training.js";
import {
  claimAllowed, claimOversized, exploredTiles, hasTile, markWorld, readClaim, worldTile,
} from "./discovery.js";
import {
  advanceHomestead, harvestHomestead, nearStation, readHomestead, viewHomestead,
  waterHomestead,
} from "./homestead.js";
import {
  FIELD_PATCH_NAME, cloneJobs, isMeadowSpirit, jobsEqual, noteObserve, noteReturn,
  noteSwim, readJobs, viewJobs,
} from "./jobs.js";
import {
  TRUNK_COLLISION_LIVE, WALKER_RADIUS, createScenery, drySurfaceAt, slideAlongTrunks, walkablePointNear,
  weatherTimeIndex,
} from "@wildloom/worldgen";
import {
  finishReplay, recordReplacement, recordTurn, removeReplayParticipants, startReplay,
  writeReplay, writeReplayParticipants, type ReplayDraft,
} from "./replay.js";
import { closeHostIntegrityFlag, listHostIntegrityFlags, observeHostDuel, type IntegrityFlag, type IntegrityReport } from "./integrity.js";
import { recordHostFinishedMatch } from "./seasonTelemetry.js";
import { rankedLive, rankedRequested } from "./rankedGate.js";
import { RATING_FORMAT, RATING_GAME, ratingPlayerId } from "./ratingHttp.js";
import {
  emptyRatedPlayer,
  type RatedPlayer,
  type RatingStore,
  type SettlementReceipt,
} from "@wildloom/rating";
import { assemblePack, isPackMateId, previewPack } from "./pack.js";
import {
  ArenaError, applyEarnedLedger, arenaBattleTeam, arenaRivalCreatures, enterArena,
  leaveArena, setArenaLoadout, setArenaTeam, setArenaTrait, setArenaTraining, viewArena,
  type ArenaSession,
} from "./arena.js";
import {
  GATHER_COOLDOWN_MS, attemptGather, createGathering, emptyGathering, satchelView,
  type GatherNode,
} from "./gathering.js";
import { AccountError, guestDigest, resolvePlayFile } from "./account.js";
import {
  cleanReason, configuredModeration, createModerationStore, isModerationIntent, moderationConfigured, mutedBlocks,
  type ModerationConfig,
} from "./moderation.js";
import {
  TRAITS, assignedArenaTrait, assignedLiveTrait, previewTraitResponses, resolveAssignedTurn, teamLiveTraits,
  type TraitId,
} from "./traits.js";
import {
  createInviteBook, delayedFrame, offerRematch, publicLast, publicWatchDuel, rematchOpen,
  watchKey, type RematchOffer, type WatchFrame,
} from "./invites.js";
import {
  RANKED_QUEUE_CLOSED, createRankedQueue, type RankedPairing, type RankedQueueSeat,
} from "./rankedQueue.js";

type PackHold = { id: string; lead: Wild; members: Wild[] };
type LineupHold = {
  id: string; first: Guest; second?: Guest; deadline: number;
  readyFirst: boolean; readySecond: boolean;
  seed: number; bring: number;
  firstSlots?: number[]; secondSlots?: number[];
  bot?: { id: string; publicRating: number; pool: Identity[] };
};
type Match = {
  id: string; state: BattleState; first: Guest; second?: Guest; wild?: Wild; pack?: Wild[];
  deadline: number; lines: string[];
  pauseUsed: boolean; paused: boolean; pausedLeft: number;
  turnStartedAt: number; pausedElapsed: number;
  banks: [number, number]; settled: [boolean, boolean]; frozenLeft: [number, number];
  timedOut: [boolean, boolean];
  replacing: boolean;
  firstTeam?: Identity[]; secondTeam?: Identity[];
  replay: ReplayDraft; replayDir: string;
  p1Traits?: (TraitId | null)[];
  p2Traits?: (TraitId | null)[];
  arena?: boolean;
  bot?: { id: string; publicRating: number };
  watchers?: Set<string>; watchLog?: WatchFrame[]; archive?: (match: Match) => void;
  settleRating?: (match: Match) => void;
  queueIntegrityFlags?: (flags: readonly IntegrityFlag[]) => void;
  ratingStore?: RatingStore;
  commitReveal?: boolean;
  biomeId?: string;
  fairness?: TurnSession;
  sendInFairness?: SendInSession;
  usedNonces?: Set<string>;
  fairnessTurns?: FairnessTurnTranscript[];
  fairnessSendIns?: FairnessSendInTranscript[];
};
type Guest = Point & {
  id: string; file: string; digest: string; save: Save; choices: Identity[]; send: (event: ExpeditionEvent) => void;
  direction: Point; walkUntil: number; swimming: boolean; shore: boolean; cell: string;
  timeIndex: number; wilds: Wild[]; nodes: GatherNode[]; gathered: Map<string, number>;
  rested: Map<string, number>; dirty: boolean; lastHeard: number; drop: () => void;
  forgotten?: boolean;
  wildSentAt?: number; nodesSent?: boolean; lastPresence?: string; presenceFresh?: boolean;
  match?: Match; pending?: Move; pendingTarget?: number; pendingMoveId?: string; invite?: { from: string; until: number };
  commitment?: string; revealed?: boolean;
  packPreview?: PackHold; preview?: LineupHold;
  watching?: string; watchSent?: string; rematch?: RematchOffer;
  arena?: ArenaSession;
  queued?: boolean;
  link?: object; goneUntil: number;
  write?: SaveWriter; unsaved?: Save; granted: Set<string>;
  payout?: { id: string; line: string }; saveFailed: boolean;
  world: string;
};
type Peer = {
  send: (text: string) => void;
  close: (code: number, reason: string) => void;
  on: {
    (event: "message", handler: (data: Buffer) => void): void;
    (event: "close" | "error", handler: () => void): void;
  };
  readyState: number; bufferedAmount: number;
};
const needed = (level: number) => 20 * level;
const ceilSec = (ms: number) => Math.max(0, Math.ceil(ms / 1000));
const windowMs = (match: Match) => match.wild ? WILD_TURN_MS : DUEL_WINDOW_MS;
const aiOpponent = (match: Match) => !!(match.wild || match.arena || match.bot);
const elapsedMs = (match: Match, now = Date.now()) =>
  match.paused ? match.pausedElapsed : Math.max(0, now - match.turnStartedAt);
const windowLeftMs = (match: Match, now = Date.now()) =>
  Math.max(0, windowMs(match) - elapsedMs(match, now));
const seatIndex = (match: Match, g: Guest): 0 | 1 => g === match.first ? 0 : 1;
const guestAt = (match: Match, seat: 0 | 1) => seat === 0 ? match.first : match.second;
function liveBankMs(match: Match, seat: 0 | 1, now = Date.now()) {
  if (match.wild) return 0;
  if (match.settled[seat]) return match.banks[seat];
  const overflow = Math.max(0, elapsedMs(match, now) - windowMs(match));
  return Math.max(0, match.banks[seat] - overflow);
}
function seatRemainingMs(match: Match, seat: 0 | 1, now = Date.now()) {
  if (match.settled[seat]) return match.frozenLeft[seat];
  return windowLeftMs(match, now) + liveBankMs(match, seat, now);
}
function remainingMs(match: Match) {
  return seatRemainingMs(match, 0);
}
function seatOverdue(match: Match, seat: 0 | 1, now = Date.now()) {
  if (match.paused || match.state.over || match.settled[seat]) return false;
  const guest = guestAt(match, seat);
  if (!guest || guest.pending || match.timedOut[seat]) return false;
  if (usesLiveCommitReveal(match) && guest.commitment) return false;
  const bank = match.wild ? 0 : match.banks[seat];
  return elapsedMs(match, now) >= windowMs(match) + bank;
}
function settleSeat(match: Match, seat: 0 | 1, now = Date.now()) {
  if (match.settled[seat]) return;
  const left = seatRemainingMs(match, seat, now);
  match.banks[seat] = liveBankMs(match, seat, now);
  match.frozenLeft[seat] = left;
  match.settled[seat] = true;
}
function expireSeat(match: Match, seat: 0 | 1, now = Date.now()) {
  const guest = guestAt(match, seat);
  if (!guest || guest.pending || match.settled[seat] || match.timedOut[seat]) return false;
  if (usesLiveCommitReveal(match) && guest.commitment) return false;
  settleSeat(match, seat, now);
  match.timedOut[seat] = true;
  return true;
}
function startTurnClock(match: Match, now = Date.now()) {
  match.turnStartedAt = now;
  match.pausedElapsed = 0;
  match.paused = false;
  match.pausedLeft = 0;
  match.settled = [false, false];
  match.frozenLeft = [0, 0];
  match.timedOut = [false, false];
  const later = match.wild ? WILD_TURN_MS : DUEL_WINDOW_MS + Math.max(match.banks[0], match.banks[1]);
  match.deadline = now + later;
  if (match.replacing) resetSendInFairness(match);
  else resetFairnessTurn(match);
}
const seatGone = (match: Match) => !match.first.link || !!(match.second && !match.second.link);
const describeMatch = (match: Match) => {
  describe(match.first, match);
  if (match.second) describe(match.second, match);
};
function pauseOnce(match: Match) {
  if (match.pauseUsed || match.state.over) return;
  match.pauseUsed = true;
  match.paused = true;
  match.pausedElapsed = Math.max(0, Date.now() - match.turnStartedAt);
  match.pausedLeft = seatRemainingMs(match, 0);
}
function resumeClock(match: Match) {
  if (!match.paused || seatGone(match)) return;
  match.paused = false;
  match.turnStartedAt = Date.now() - match.pausedElapsed;
  match.pausedElapsed = 0;
  match.pausedLeft = 0;
}
function replacementsReady(match: Match) {
  const ready = (guest: Guest | undefined, seat: 0 | 1, side: typeof match.state.p1) =>
    !guest || !needsReplacement(side) || !!guest.pending || match.timedOut[seat];
  return ready(match.first, 0, match.state.p1) && ready(match.second, 1, match.state.p2);
}
function sendOut(match: Match, seat: 0 | 1, target?: number) {
  const side = seat === 0 ? match.state.p1 : match.state.p2;
  if (!needsReplacement(side)) return;
  applyReplacement(side, target);
  match.lines.push(`${side.name} sends out ${side.team[side.activeIndex]!.name}!`);
  recordReplacement(match.replay, seat, side.activeIndex);
}
function fillDefaultPicks(match: Match) {
  const fill = (guest: Guest | undefined, side: typeof match.state.p1) => {
    if (!guest || guest.pending || !needsReplacement(side)) return;
    guest.pending = "switch";
    guest.pendingTarget = defaultReplacementIndex(side);
  };
  fill(match.first, match.state.p1);
  fill(match.second, match.state.p2);
}
function commitReplacements(match: Match) {
  sendOut(match, 0, match.first.pending ? match.first.pendingTarget : undefined);
  if (match.second) sendOut(match, 1, match.second.pending ? match.second.pendingTarget : undefined);
  match.first.pending = undefined;
  match.first.pendingTarget = undefined;
  match.first.pendingMoveId = undefined;
  match.first.commitment = undefined;
  match.first.revealed = undefined;
  if (match.second) {
    match.second.pending = undefined;
    match.second.pendingTarget = undefined;
    match.second.pendingMoveId = undefined;
    match.second.commitment = undefined;
    match.second.revealed = undefined;
  }
  match.sendInFairness = undefined;
  match.replacing = false;
}
function tickReplaceClock(match: Match, now: number) {
  if (usesSendInCommitReveal(match)) return tickSendInClock(match, now);
  if (aiOpponent(match)) {
    if (needsReplacement(match.state.p1) && seatOverdue(match, 0, now) && !match.first.pending) {
      match.first.pending = "switch";
      match.first.pendingTarget = defaultReplacementIndex(match.state.p1);
    }
  } else {
    if (seatOverdue(match, 0, now)) expireSeat(match, 0, now);
    if (match.second && seatOverdue(match, 1, now)) expireSeat(match, 1, now);
  }
  if (!replacementsReady(match)) {
    describeMatch(match);
    return;
  }
  commitReplacements(match);
  startTurnClock(match);
  recordWatch(match);
  describeMatch(match);
}
function tickMatchClock(match: Match, now: number) {
  if (match.paused || match.state.over) return;
  if (match.replacing) return tickReplaceClock(match, now);
  if (aiOpponent(match)) {
    if (seatOverdue(match, 0, now)) resolve(match);
    return;
  }
  if (usesCommitReveal(match)) return tickFairnessClock(match, now);
  const expired = (seatOverdue(match, 0, now) && expireSeat(match, 0, now))
    || !!(match.second && seatOverdue(match, 1, now) && expireSeat(match, 1, now));
  const ready = (seat: 0 | 1) => !!(guestAt(match, seat)?.pending || match.timedOut[seat]);
  if (match.second && ready(0) && ready(1)) resolve(match);
  else if (expired) describeMatch(match);
}
const usesCommitReveal = (match: Match) =>
  !!match.commitReveal && !!match.second && !match.wild && !match.arena && !match.replacing;
const usesSendInCommitReveal = (match: Match) =>
  !!match.commitReveal && !!match.second && !match.wild && !match.arena && !!match.replacing;
const usesLiveCommitReveal = (match: Match) =>
  usesCommitReveal(match) || usesSendInCommitReveal(match);
const fairnessSeat = (match: Match, seat: 0 | 1): "p1" | "p2" => seat === 0 ? "p1" : "p2";
function clearSeatSecrets(guest: Guest | undefined) {
  if (!guest) return;
  guest.pending = undefined;
  guest.pendingTarget = undefined;
  guest.pendingMoveId = undefined;
  guest.commitment = undefined;
  guest.revealed = undefined;
}
function resetFairnessTurn(match: Match) {
  if (!match.commitReveal || !match.second || match.wild || match.arena) return;
  clearSeatSecrets(match.first);
  clearSeatSecrets(match.second);
  match.usedNonces ??= new Set();
  match.fairnessTurns ??= [];
  match.sendInFairness = undefined;
  match.fairness = createTurnSession(match.id, match.state.turn, RULESET_ID, match.usedNonces);
}
function resetSendInFairness(match: Match) {
  if (!usesSendInCommitReveal(match)) return;
  clearSeatSecrets(match.first);
  clearSeatSecrets(match.second);
  match.usedNonces ??= new Set();
  match.fairnessSendIns ??= [];
  match.fairness = undefined;
  match.sendInFairness = createSendInSession(
    match.id,
    match.state.turn,
    { p1: needsReplacement(match.state.p1), p2: needsReplacement(match.state.p2) },
    RULESET_ID,
    match.usedNonces,
  );
}
function revealOverdue(match: Match, seat: 0 | 1, now = Date.now()) {
  if (!usesLiveCommitReveal(match) || match.paused || match.state.over) return false;
  const guest = guestAt(match, seat);
  if (!guest?.commitment || guest.revealed || guest.pending || match.timedOut[seat]) return false;
  const phase = match.replacing
    ? match.sendInFairness?.publicView().phase
    : match.fairness?.publicView().phase;
  if (phase !== "reveal") return false;
  return elapsedMs(match, now) >= windowMs(match) + match.banks[seat];
}
function applyFairnessOpenings(match: Match) {
  const transcript = match.fairness?.transcript();
  if (!transcript?.ok) return false;
  const apply = (guest: Guest | undefined, seat: FairnessTurnTranscript["p1"]) => {
    if (!guest || seat.kind !== "commit-reveal") return;
    guest.pending = seat.move;
    guest.pendingTarget = seat.target ?? undefined;
    if (seat.move_id) guest.pendingMoveId = seat.move_id;
    guest.revealed = true;
  };
  apply(match.first, transcript.value.p1);
  apply(match.second, transcript.value.p2);
  match.fairnessTurns ??= [];
  match.fairnessTurns.push(transcript.value);
  return true;
}
function rejectFairness(match: Match, reason: string) {
  clearSeatSecrets(match.first);
  clearSeatSecrets(match.second);
  finish(match, reason);
}
function advanceFairness(match: Match) {
  if (!usesCommitReveal(match) || !match.fairness) return;
  const view = match.fairness.publicView();
  if (view.phase === "rejected") return rejectFairness(match, "Commitment mismatch.");
  if (view.phase === "complete") {
    if (!applyFairnessOpenings(match)) return rejectFairness(match, "Commitment mismatch.");
    resolve(match);
    return;
  }
  describeMatch(match);
}
function expireFairnessSeat(match: Match, seat: 0 | 1, now = Date.now()) {
  if (!seatOverdue(match, seat, now)) return false;
  if (!expireSeat(match, seat, now)) return false;
  const guest = guestAt(match, seat);
  if (guest && match.fairness) {
    match.fairness.timeoutDefault(fairnessSeat(match, seat), timeoutDefaultAction(activeLoadout(guest, match)));
  }
  return true;
}
function tickFairnessClock(match: Match, now: number) {
  const expired = expireFairnessSeat(match, 0, now)
    || !!(match.second && expireFairnessSeat(match, 1, now));
  if (revealOverdue(match, 0, now) || revealOverdue(match, 1, now)) {
    rejectFairness(match, "A committed choice was not revealed.");
    return;
  }
  const phase = match.fairness?.publicView().phase;
  if (phase === "complete" || phase === "reveal" || phase === "rejected") advanceFairness(match);
  else if (expired) describeMatch(match);
}
function applySendInOpenings(match: Match) {
  const transcript = match.sendInFairness?.transcript();
  if (!transcript?.ok) return false;
  const apply = (guest: Guest | undefined, seat: FairnessSendInTranscript["p1"], side: typeof match.state.p1) => {
    if (!guest || seat.kind === "idle" || !needsReplacement(side)) return;
    guest.pending = "switch";
    guest.pendingTarget = seat.target ?? defaultReplacementIndex(side);
    guest.revealed = seat.kind === "commit-reveal";
  };
  apply(match.first, transcript.value.p1, match.state.p1);
  apply(match.second, transcript.value.p2, match.state.p2);
  match.fairnessSendIns ??= [];
  match.fairnessSendIns.push(transcript.value);
  return true;
}
function finishSendIn(match: Match) {
  commitReplacements(match);
  startTurnClock(match);
  recordWatch(match);
  describeMatch(match);
}
function advanceSendInFairness(match: Match) {
  if (!usesSendInCommitReveal(match) || !match.sendInFairness) return;
  const view = match.sendInFairness.publicView();
  if (view.phase === "rejected") return rejectFairness(match, "Commitment mismatch.");
  if (view.phase === "complete") {
    if (!applySendInOpenings(match)) return rejectFairness(match, "Commitment mismatch.");
    finishSendIn(match);
    return;
  }
  describeMatch(match);
}
function expireSendInSeat(match: Match, seat: 0 | 1, now = Date.now()) {
  if (!seatOverdue(match, seat, now)) return false;
  const side = seat === 0 ? match.state.p1 : match.state.p2;
  if (!needsReplacement(side)) {
    expireSeat(match, seat, now);
    return false;
  }
  if (!expireSeat(match, seat, now)) return false;
  match.sendInFairness?.timeoutDefault(fairnessSeat(match, seat), defaultReplacementIndex(side));
  return true;
}
function tickSendInClock(match: Match, now: number) {
  const expired = expireSendInSeat(match, 0, now)
    || !!(match.second && expireSendInSeat(match, 1, now));
  if (revealOverdue(match, 0, now) || revealOverdue(match, 1, now)) {
    rejectFairness(match, "A committed choice was not revealed.");
    return;
  }
  const phase = match.sendInFairness?.publicView().phase;
  if (phase === "complete" || phase === "reveal" || phase === "rejected") advanceSendInFairness(match);
  else if (expired) describeMatch(match);
}
const notice = (g: Guest, line: string) => g.send({ t: "notice", line });
const hostTimeIndex = (now = Date.now()) => weatherTimeIndex(now);
const ROTATION_NOTICE = "Local residents are shifting with the light and weather.";
function pinBattleWild(g: Guest, wilds: Wild[]): Wild[] {
  const lockedList = (g.match?.pack ?? (g.match?.wild ? [g.match.wild] : []))
    .filter(wild => !isPackMateId(wild.id));
  if (!lockedList.length) return wilds;
  let next = wilds.slice();
  for (const locked of lockedList) {
    const index = next.findIndex(w => w.id === locked.id);
    if (index < 0) {
      next = [...next, { ...locked }];
      continue;
    }
    const live = next[index]!;
    next[index] = {
      ...live, seed: locked.seed, element: locked.element, name: locked.name,
      level: locked.level, variant: locked.variant,
    };
  }
  return next;
}
const packPreviewOf = (g: Guest, hold: PackHold): PackPreview => ({
  id: hold.id, leadId: hold.lead.id,
  partySize: Math.min(PARTY_SIZE, liveSave(g).team.length),
  packSize: hold.members.length,
  members: previewPack(hold.members),
});
function clearPackPreview(g: Guest, tell = true) {
  if (!g.packPreview) return;
  g.packPreview = undefined;
  if (tell) g.send({ t: "packClear" });
}
const trainedCreature = (save: Save, identity: Identity, formatLevel: number) =>
  materializeTrained(
    identity, save.level, findUnit(save.training, identity.seed), formatLevel,
    { training: LIVE_TRAINING_DEFAULT },
  );
const trainedInspect = (save: Save, identity: Identity, formatLevel: number) =>
  inspectTrained(
    identity, save.level, findUnit(save.training, identity.seed), formatLevel,
    { training: LIVE_TRAINING_DEFAULT },
  );
const journal = (g: Guest): Journal => {
  const s = liveSave(g);
  const { name, level, xp, visited, seen, team } = s;
  return {
    name, level, xp, visited, seen, needed: needed(level), roster: team.map(i => trainedInspect(s, i, level)),
    explored: exploredTiles(s.discovery ?? [], g.world),
    loadouts: team.map(unit => viewLoadout(loadoutForCompanion(s.loadouts, unit))),
    // WP5: pillar slots + owned-move supply for the composer UI.
    loadoutV3s: team.map(unit => unit.loadoutV3 ?? null),
    ownedMoves: team.map(unit => {
      const owned: { move_id: string; title: string; kind: string; carrier?: boolean }[] = [];
      const seen = new Set<string>();
      for (const cm of unit.composed ?? []) {
        if (seen.has(cm.move_id)) continue;
        seen.add(cm.move_id);
        owned.push({
          move_id: cm.move_id,
          title: cm.system_display_title || cm.move_id,
          kind: cm.category,
          ...(cm.composer?.point_buy ? { carrier: true } : {}),
        });
      }
      for (const mv of s.loadouts[companionLoadoutKey(unit)]?.moves ?? []) {
        if (seen.has(mv.move_id)) continue;
        seen.add(mv.move_id);
        owned.push({ move_id: mv.move_id, title: mv.display_title, kind: mv.kind });
      }
      return owned;
    }),
    customMovesLive: EXPEDITION_CUSTOM_MOVES_LIVE,
    homestead: viewHomestead(readHomestead(s.homestead), Date.now()),
    training: viewTrainingLedger(s.training, team, level, respecCost(s.unlocks ?? emptyUnlocks())),
    satchel: satchelView(s.gathering),
    marks: (s.unlocks ?? emptyUnlocks()).marks,
    trainerPassives: s.trainerPassives ? [...s.trainerPassives] : undefined,
    cosmetics: [...(s.unlocks ?? emptyUnlocks()).cosmetics],
    sidegrades: [...(s.unlocks ?? emptyUnlocks()).sidegrades],
    traitChoices: team.map(unit => companionTraitChoice(s.unlocks, unit)),
    job: viewJobs(readJobs(s.jobs)),
  };
};
const liveSave = (g: Guest) => g.unsaved ?? g.save;
const persist = (g: Guest, next: Save = liveSave(g)): boolean => {
  if (g.forgotten) return false;
  const recovering = g.saveFailed;
  const staged = syncSaveProgress(cloneSave(next));
  if (g.arena) applyEarnedLedger(staged, g.arena.earned);
  staged.homestead = advanceHomestead(readHomestead(staged.homestead), Date.now());
  g.unsaved = staged;
  try {
    writeAtomic(g.file, staged, g.write);
    g.save = staged;
    g.unsaved = undefined;
    g.saveFailed = false;
    if (g.save.team.length) g.choices = [];
    g.send({ t: "journal", journal: journal(g) });
    if (g.payout) {
      g.granted.add(g.payout.id);
      if (recovering) notice(g, g.payout.line);
      g.payout = undefined;
    }
    return true;
  } catch {
    g.saveFailed = true;
    g.send({ t: "retry", line: "Host could not save. Retry to keep your progress." });
    return false;
  }
};
const retrySave = (g: Guest) => {
  if (g.unsaved) persist(g, g.unsaved);
  else g.send({ t: "journal", journal: journal(g) });
};

function previewLoadoutMove(
  loadout: ReturnType<typeof loadoutForCompanion>,
  previewMove: Move,
  previewMoveId?: string,
  unit?: Identity,
) {
  if (!EXPEDITION_CUSTOM_MOVES_LIVE || loadout.preset !== "custom") return undefined;
  if (previewMove !== "strike" && previewMove !== "guard" && previewMove !== "setup") return undefined;
  // WP4: pillar companions forecast through their slot loadout; an unknown
  // preview id falls back to the slot-0 default like the v2 path did.
  if (fightsThroughPillars(unit)) {
    return pillarResolution(unit, loadout, previewMove, previewMoveId, true);
  }
  const requested = findLoadoutMove(loadout, previewMoveId);
  if (requested && liveActionForMove(requested.kind) === previewMove) return requested;
  return defaultLoadoutMove(loadout, previewMove);
}

function describe(g: Guest, match: Match, result?: string, previewMove: Move = "strike", previewMoveId?: string) {
  const { state, second, first, lines, id, wild } = match;
  const left = g === first;
  const me = left ? state.p1 : state.p2, them = left ? state.p2 : state.p1;
  const duel: Duel = {
    id, turn: state.turn, rival: left ? second?.save.name ?? wild?.name ?? (match.arena ? "Open Arena" : match.bot ? "Calibration bot" : "Wild") : first.save.name,
    wild: !!wild, waiting: !!(g.pending || g.commitment) || match.timedOut[left ? 0 : 1] || (!!match.replacing && !(needsReplacement(me) && !g.pending)), lines, result,
    arena: match.arena || undefined,
    mine: previewOf(me) as Companion[], theirs: previewOf(them) as Companion[],
    seconds: ceilSec(seatRemainingMs(match, left ? 0 : 1)),
    last: me.lastAction && them.lastAction ? [me.lastAction, them.lastAction] : [],
    paused: match.paused || undefined,
    ...(wild || match.arena || match.bot || !second ? {} : {
      windowSeconds: ceilSec(windowLeftMs(match)),
      bankSeconds: ceilSec(liveBankMs(match, left ? 0 : 1)),
      rivalSeconds: ceilSec(seatRemainingMs(match, left ? 1 : 0)),
      rivalBankSeconds: ceilSec(liveBankMs(match, left ? 1 : 0)),
    }),
    loadout: viewLoadout(loadoutForCompanion(
      match.arena && g.arena ? g.arena.loadouts : g.save.loadouts,
      match.arena && g.arena
        ? g.arena.team[me.activeIndex]?.identity
        : (left ? match.firstTeam : match.secondTeam)?.[me.activeIndex] ?? g.save.team[me.activeIndex],
    )),
    customMovesLive: EXPEDITION_CUSTOM_MOVES_LIVE,
    replacing: match.replacing && needsReplacement(me) && !g.pending ? true : undefined,
  };
  if (usesLiveCommitReveal(match) && (match.replacing ? match.sendInFairness : match.fairness)) {
    const view = (match.replacing ? match.sendInFairness! : match.fairness!).publicView();
    const mine = left ? view.p1 : view.p2;
    const rival = left ? view.p2 : view.p1;
    duel.commitReveal = true;
    duel.seat = left ? "p1" : "p2";
    duel.fairnessPhase = view.phase === "complete" ? "reveal" : view.phase;
    duel.committed = !!g.commitment || undefined;
    duel.rivalCommitted = !!rival.committed || !!rival.defaulted || undefined;
    if (mine.commitment) duel.commitment = mine.commitment;
    if (rival.commitment) duel.rivalCommitment = rival.commitment;
  }
  // Forecast from public combat snapshots only. Guest.pending is never copied.
  if (!result && !state.over && !match.replacing) {
    const unit = match.arena && g.arena
      ? g.arena.team[me.activeIndex]?.identity
      : (left ? match.firstTeam : match.secondTeam)?.[me.activeIndex] ?? g.save.team[me.activeIndex];
    const loadout = loadoutForCompanion(
      match.arena && g.arena ? g.arena.loadouts : g.save.loadouts,
      unit,
    );
    const previewDraft = previewLoadoutMove(loadout, previewMove, previewMoveId, unit);
    duel.previewMove = previewMove;
    if (previewDraft) duel.previewMoveId = previewDraft.move_id;
    const previewOptions = {
      statuses: state.rules.statuses !== false,
      turn: state.turn,
      ...previewAbsorbHeal(state.rules, left),
      ...(previewDraft ? {
        custom: liveMoveFromDraft(previewDraft) as CustomMoveMods,
        sealFallback: liveMoveFromDraft(sealDefaultMove(loadout, previewDraft.move_id)) as CustomMoveMods,
      } : {}),
    };
    const mineTrait = (left ? match.p1Traits : match.p2Traits)?.[me.activeIndex] ?? null;
    const theirsTrait = (left ? match.p2Traits : match.p1Traits)?.[them.activeIndex] ?? null;
    duel.preview = previewTraitResponses(
      sanitizeSide(me), sanitizeSide(them), previewMove, previewOptions, mineTrait, theirsTrait,
    ).map(row => {
      const clone = structuredClone(state);
      // The forecast has to resolve the same custom scales the live turn would,
      // otherwise a Slam/Blast preview repeats the plain Strike numbers.
      const customChoice = (move: Move, mine: boolean): ActionChoice => !previewDraft || !mine ? move
        : { move, custom: previewOptions.custom as CustomMoveMods, sealFallback: previewOptions.sealFallback as CustomMoveMods };
      const mineChoice = customChoice(left ? previewMove : row.response, left);
      const theirsChoice = customChoice(left ? row.response : previewMove, !left);
      resolveV2Turn(clone, mineChoice, theirsChoice, {
        p1: match.firstTeam ?? match.first.save.team,
        p2: match.secondTeam ?? match.second?.save.team
          ?? (match.pack ?? (match.wild ? [match.wild] : [])).map(wild => ({
            seed: wild.seed, element: wild.element, speciesId: wild.speciesId, stage: wild.stage, secondary: wild.secondary, generation: wild.speciesId && /^\d{3}$/.test(wild.speciesId) ? 2 : 1,
          })),
      }, "neutral_arena", { autoReplace: false, vsWild: !!match.wild });
      const mineSide = left ? clone.p1 : clone.p2;
      const theirsSide = left ? clone.p2 : clone.p1;
      return {
        ...row,
        myHp: mineSide.team[mineSide.activeIndex]!.hp,
        theirHp: theirsSide.team[theirsSide.activeIndex]!.hp,
      };
    });
  }
  if (result && match.second && !match.wild && g.rematch) {
    duel.rematchYou = g.rematch.want;
    const other = g === match.first ? match.second : match.first;
    duel.rematchThem = !!other.rematch?.want;
  }
  g.send({ t: "duel", duel });
}

function recordWatch(match: Match, result?: string) {
  if (!match.second || match.wild) return;
  match.watchers ??= new Set();
  match.watchLog ??= [];
  match.watchLog.push({
    at: Date.now(),
    duel: publicWatchDuel({
      id: match.id, turn: match.state.turn,
      left: match.first.save.name, right: match.second.save.name,
      mine: previewOf(match.state.p1) as Companion[],
      theirs: previewOf(match.state.p2) as Companion[],
      lines: match.lines,
      last: publicLast(match.state.p1.lastAction, match.state.p2.lastAction),
      result,
    }),
  });
}

function paidLoadoutAbsorbHeal(
  book: Guest["save"]["loadouts"] | undefined,
  unit: Identity | undefined,
  live: boolean,
) {
  return live && loadoutForCompanion(book, unit).absorbHeal === true;
}

function paidLoadoutAbsorbHeals(
  book: Guest["save"]["loadouts"] | undefined,
  units: readonly (Identity | undefined)[] | undefined,
  live: boolean,
) {
  if (!live || !units?.length) return undefined;
  const flags = units.map(unit => paidLoadoutAbsorbHeal(book, unit, true));
  return flags.some(Boolean) ? flags : undefined;
}

function absorbHealRules(p1?: boolean[], p2?: boolean[]): Partial<BattleRules> | undefined {
  if (!p1 && !p2) return undefined;
  return {
    ...(p1 ? { p1AbsorbHeals: p1 } : {}),
    ...(p2 ? { p2AbsorbHeals: p2 } : {}),
  };
}

function previewAbsorbHeal(rules: BattleRules, left: boolean): Partial<BattleRules> {
  const mineHeals = left ? rules.p1AbsorbHeals : rules.p2AbsorbHeals;
  const theirsHeals = left ? rules.p2AbsorbHeals : rules.p1AbsorbHeals;
  const mineSeat = left ? rules.p1AbsorbHeal === true : rules.p2AbsorbHeal === true;
  const theirsSeat = left ? rules.p2AbsorbHeal === true : rules.p1AbsorbHeal === true;
  return {
    ...(rules.absorbHeal ? { absorbHeal: true } : {}),
    ...(mineSeat ? { p1AbsorbHeal: true } : {}),
    ...(theirsSeat ? { p2AbsorbHeal: true } : {}),
    ...(mineHeals ? { p1AbsorbHeals: mineHeals } : {}),
    ...(theirsHeals ? { p2AbsorbHeals: theirsHeals } : {}),
  };
}

function begin(
  first: Guest, opponent: Guest | Wild, seed: number, replayDir: string, pack?: Wild[],
  picked?: { first: Identity[]; second: Identity[] },
  commitReveal = false,
  absorbHealLive = EXPEDITION_ABSORB_HEAL_LIVE,
  // WP0-G (D7): room level cap — creature levels used in this battle clamp.
  roomLevelCap = 100,
) {
  const second = "save" in opponent ? opponent : undefined;
  const wild = "element" in opponent ? opponent : undefined;
  const foes = pack?.length ? pack : wild ? [wild] : undefined;
  const team = (g: Guest) => g.save.team.slice(0, PARTY_SIZE)
    .map(i => trainedCreature(g.save, i, Math.min(second ? 5 : g.save.level, roomLevelCap)));
  // Equal team sizes and levels in friendly duels, regardless of progression.
  const n = second ? Math.min(first.save.team.length, second.save.team.length) : PARTY_SIZE;
  const firstIds = picked?.first ?? first.save.team.slice(0, n);
  const secondIds = second ? (picked?.second ?? second.save.team.slice(0, n)) : undefined;
  const firstFightIds = picked ? firstIds : first.save.team.slice(0, Math.min(PARTY_SIZE, n));
  const secondFightIds = second
    ? (picked ? secondIds! : second.save.team.slice(0, Math.min(PARTY_SIZE, n)))
    : undefined;
  const state = createBattle(seed, first.save.name,
    picked ? firstIds.map(i => trainedCreature(first.save, i, 5)) : team(first).slice(0, n),
    second?.save.name ?? "Wild",
    second ? (picked ? secondIds!.map(i => trainedCreature(second.save, i, 5)) : team(second).slice(0, n))
      : foes!.map(foe => materialize(foe, Math.min(foe.level, roomLevelCap))),
    absorbHealRules(
      paidLoadoutAbsorbHeals(first.save.loadouts, firstFightIds, absorbHealLive),
      paidLoadoutAbsorbHeals(second?.save.loadouts, secondFightIds, absorbHealLive && !!second),
    ));
  const id = randomUUID();
  const firstLineup = picked ? firstIds : first.save.team.slice(0, n);
  const secondLineup = second ? (picked ? secondIds! : second.save.team.slice(0, n)) : undefined;
  const p1Traits = teamLiveTraits(
    state.p1.team,
    first.save.unlocks?.sidegrades,
    firstLineup.map(unit => companionTraitChoice(first.save.unlocks, unit)),
  );
  const p2Traits = second
    ? teamLiveTraits(
      state.p2.team,
      second.save.unlocks?.sidegrades,
      secondLineup!.map(unit => companionTraitChoice(second.save.unlocks, unit)),
    )
    : state.p2.team.map(() => null);
  // Replays must re-simulate the exact combat identities the turn used, so the
  // same values resolve() hands to resolveV2Turn are recorded on the draft.
  const replayIdentities = { p1: firstLineup };
  const match: Match = {
    id, first, second, wild, pack: foes && foes.length > 1 ? foes : undefined,
    state, lines: [], deadline: Date.now() + (wild ? WILD_TURN_MS : DUEL_WINDOW_MS + DUEL_BANK_MS),
    pauseUsed: false, paused: false, pausedLeft: 0,
    turnStartedAt: Date.now(), pausedElapsed: 0,
    banks: [DUEL_BANK_MS, DUEL_BANK_MS], settled: [false, false], frozenLeft: [0, 0],
    timedOut: [false, false],
    replacing: false,
    biomeId: "neutral_arena",
    replay: startReplay(id, state, wild ? "wild" : "duel", { p1: p1Traits, p2: p2Traits },
      { p1: replayIdentities.p1, ...(second ? { p2: secondLineup! } : {}) }), replayDir,
    p1Traits, p2Traits,
    firstTeam: second ? firstIds : undefined, secondTeam: secondIds,
    watchers: second ? new Set() : undefined, watchLog: second ? [] : undefined,
    commitReveal: !!(commitReveal && second && !wild),
  };
  resetFairnessTurn(match);
  for (const player of [first, second]) {
    if (!player) continue;
    player.walkUntil = 0;
    player.invite = undefined;
    player.packPreview = undefined;
    player.preview = undefined;
    player.watching = undefined;
    player.watchSent = undefined;
    player.rematch = undefined;
    player.match = match;
    describe(player, match);
  }
  recordWatch(match);
  return match;
}

function beginArena(g: Guest, seed: number, replayDir: string, absorbHealLive = EXPEDITION_ABSORB_HEAL_LIVE) {
  if (!g.arena) return;
  const mine = arenaBattleTeam(g.arena);
  const theirs = arenaRivalCreatures(seed);
  const state = createBattle(seed, g.save.name, mine, "Open Arena", theirs, absorbHealRules(
    paidLoadoutAbsorbHeals(g.arena.loadouts, g.arena.team.map(member => member.identity), absorbHealLive),
  ));
  const id = randomUUID();
  const p1Traits = g.arena.team.map((member, index) =>
    assignedArenaTrait(state.p1.team[index]!.element, member.trait));
  const p2Traits = state.p2.team.map(() => null);
  const match: Match = {
    id, first: g, state, lines: [],
    deadline: Date.now() + WILD_TURN_MS,
    pauseUsed: false, paused: false, pausedLeft: 0,
    turnStartedAt: Date.now(), pausedElapsed: 0,
    banks: [0, 0], settled: [false, false], frozenLeft: [0, 0],
    timedOut: [false, false],
    replacing: false,
    biomeId: "neutral_arena",
    replay: startReplay(id, state, "duel", { p1: p1Traits, p2: p2Traits }), replayDir,
    p1Traits, p2Traits,
    arena: true,
  };
  g.walkUntil = 0;
  g.invite = undefined;
  g.packPreview = undefined;
  g.match = match;
  describe(g, match);
}

function beginCalibrationBot(
  first: Guest,
  bot: { id: string; publicRating: number },
  seed: number,
  replayDir: string,
  absorbHealLive = EXPEDITION_ABSORB_HEAL_LIVE,
  picked?: { first: Identity[]; second: Identity[] },
) {
  const n = Math.min(PARTY_SIZE, first.save.team.length);
  const firstIds = picked?.first ?? first.save.team.slice(0, n);
  const botIds = picked?.second ?? firstIds;
  const firstTeam = firstIds.map(i => trainedCreature(first.save, i, 5));
  const botTeam = botIds.map(i => materialize(i, 5));
  const state = createBattle(seed, first.save.name, firstTeam, "Calibration bot", botTeam, absorbHealRules(
    paidLoadoutAbsorbHeals(first.save.loadouts, firstIds, absorbHealLive),
  ));
  const id = randomUUID();
  const p1Traits = teamLiveTraits(
    state.p1.team,
    first.save.unlocks?.sidegrades,
    firstIds.map(unit => companionTraitChoice(first.save.unlocks, unit)),
  );
  const p2Traits = state.p2.team.map(() => null);
  const match: Match = {
    id, first, state, lines: [],
    deadline: Date.now() + DUEL_WINDOW_MS + DUEL_BANK_MS,
    pauseUsed: false, paused: false, pausedLeft: 0,
    turnStartedAt: Date.now(), pausedElapsed: 0,
    banks: [DUEL_BANK_MS, DUEL_BANK_MS], settled: [false, false], frozenLeft: [0, 0],
    timedOut: [false, false],
    replacing: false,
    replay: startReplay(id, state, "duel", { p1: p1Traits, p2: p2Traits }), replayDir,
    p1Traits, p2Traits,
    firstTeam: firstIds,
    bot,
  };
  first.walkUntil = 0;
  first.invite = undefined;
  first.packPreview = undefined;
  first.preview = undefined;
  first.watching = undefined;
  first.watchSent = undefined;
  first.rematch = undefined;
  first.match = match;
  describe(first, match);
  return match;
}

function finish(match: Match, cancellation?: string) {
  const { first, second, state, wild } = match;
  if (first.match !== match && second?.match !== match) return;
  if (match.replacing) {
    fillDefaultPicks(match);
    commitReplacements(match);
  }
  if (match.commitReveal && (match.fairnessTurns?.length || match.fairnessSendIns?.length)) {
    match.replay.fairness = {
      scheme: FAIRNESS_SCHEME,
      hash: FAIRNESS_HASH,
      matchId: match.id,
      ruleset: RULESET_ID,
      turns: match.fairnessTurns ?? [],
      ...(match.fairnessSendIns?.length ? { sendIns: match.fairnessSendIns } : {}),
      seed: match.state.seed,
    };
  }
  try {
    const replay = finishReplay(
      match.replay,
      cancellation ?? (state.over ? "ko" : "ended"),
      state.result,
    );
    const digests = second ? [first.digest, second.digest] : [first.digest];
    writeReplayParticipants(match.replayDir, replay.id, digests);
    try {
      writeReplay(match.replayDir, replay);
    } catch (error) {
      removeReplayParticipants(match.replayDir, replay.id);
      throw error;
    }
  } catch { /* keep the live result even if the replay store is unwritable */ }
  if (second && !wild && !cancellation && !match.arena &&
      (state.result === "p1" || state.result === "p2" || state.result === "draw")) {
    try {
      const observed = observeHostDuel({
        matchId: match.id,
        replayDir: match.replayDir,
        p1Digest: first.digest,
        p2Digest: second.digest,
        result: state.result,
        ...(match.ratingStore ? { ratingStore: match.ratingStore } : {}),
      });
      const queueObserved = (report: IntegrityReport) => {
        match.queueIntegrityFlags?.(report.flags);
      };
      if (observed instanceof Promise) {
        void observed.then(queueObserved).catch(() => {
          /* keep the live result even if integrity logging fails */
        });
      } else {
        queueObserved(observed);
      }
    } catch { /* keep the live result even if integrity logging fails */ }
    try {
      match.settleRating?.(match);
    } catch { /* keep the live result even if rating settlement fails */ }
  }
  if (match.bot && !cancellation &&
      (state.result === "p1" || state.result === "p2" || state.result === "draw")) {
    try {
      match.settleRating?.(match);
    } catch { /* keep the live result even if rating settlement fails */ }
  }
  if (!cancellation && !match.arena &&
      (state.result === "p1" || state.result === "p2" || state.result === "draw")) {
    try {
      recordHostFinishedMatch({
        matchId: match.id,
        replayDir: match.replayDir,
        format: wild ? "wild" : "friendly",
        p1Elements: match.replay.p1.team.map(unit => unit.element),
        p2Elements: match.replay.p2.team.map(unit => unit.element),
        result: state.result,
      });
    } catch { /* keep the live result even if season telemetry is unwritable */ }
  }
  if (second && !wild && !cancellation) {
    first.rematch = offerRematch(match.id, second.id, Date.now());
    second.rematch = offerRematch(match.id, first.id, Date.now());
  }
  if (second && !wild) {
    const winner = state.result === "p1" ? first.save.name : state.result === "p2" ? second.save.name : undefined;
    recordWatch(match, cancellation ?? (winner ? `${winner} wins` : "Draw"));
    match.archive?.(match);
  }
  for (const g of [first, second]) {
    if (!g) continue;
    g.match = undefined;
    g.dirty = true;
    g.pending = undefined;
    g.pendingTarget = undefined;
    g.pendingMoveId = undefined;
    g.commitment = undefined;
    g.revealed = undefined;
    const won = state.result === (g === first ? "p1" : "p2");
    let result = cancellation ?? (won ? "Victory" : state.result === "draw" ? "Draw" : "Defeat");
    if (won && wild && !cancellation && !match.arena) {
      if (g.granted.has(match.id)) {
        result = g.payout?.line ?? result;
      } else {
        const s = cloneSave(liveSave(g));
        // WP0-F: trainer passives apply at wild-win settlement (D5).
        const gain0 = s.level < 100 ? 5 + wild.level * 2 : 0;
        const trainer = applyTrainerBonuses(gain0, MARKS_PER_WILD_WIN, s.trainerPassives, false);
        const gain = trainer.xp;
        s.xp += gain;
        result += gain ? ` · +${gain} XP` : " · Max level";
        if (s.xp >= needed(s.level)) {
          s.xp -= needed(s.level);
          s.level++;
          if (s.level === 100) s.xp = 0;
          result += ` · Level ${s.level}!`;
        }
        const alreadyOwned = s.team.some(i => i.seed === wild.seed && i.element === wild.element);
        if (!alreadyOwned) {
          if (s.team.length < COLLECTION_SIZE) {
            s.team.push({
              seed: wild.seed, element: wild.element,
              generation: wild.speciesId && /^\d{3}$/.test(wild.speciesId) ? 2 : 1,
              ...(wild.speciesId ? { speciesId: wild.speciesId, stage: wild.stage, secondary: wild.secondary } : {}),
              // WP0-B: wild captures spawn with random catalog picks —
              // deterministic per creature, fully changeable via respec.
              passives: rolledWildPassives(wild.seed, wild.stage ?? 1),
            });
            result += ` · ${wild.name} joined you!`;
          } else result += " · Collection full";
        }
        const recruited = !alreadyOwned && s.team.some(i => i.seed === wild.seed && i.element === wild.element);
        s.unlocks = grantWildWin(s.unlocks ?? emptyUnlocks(), match.id, wild, recruited);
        // WP0-F: trainer marks bonuses (scavenger flat +2, enlightened +25%,
        // mentor +10% on recruits) ride on top of the standard wild-win grant.
        const bonusMarks = trainer.marks - MARKS_PER_WILD_WIN;
        if (bonusMarks > 0) {
          s.unlocks = grantMarks(s.unlocks, `grant:trainer:marks:${match.id}`, bonusMarks);
        }
        result += ` · +${trainer.marks} marks${trainer.marks > MARKS_PER_WILD_WIN ? " (trainer)" : ""}`;
        for (const member of match.pack ?? [wild]) {
          if (!isPackMateId(member.id)) g.rested.set(member.id, Date.now() + 60_000);
        }
        g.cell = "";
        g.payout = { id: match.id, line: result };
        if (!persist(g, s)) result = "Victory · Save failed. Retry to keep this reward.";
      }
    }
    describe(g, match, result);
  }
}

function fightingUnit(guest: Guest, match: Match) {
  const side = guest === match.first ? match.state.p1 : match.state.p2;
  const team = guest === match.first ? match.firstTeam : match.secondTeam;
  return team?.[side.activeIndex] ?? guest.save.team[side.activeIndex];
}

function activeLoadout(guest: Guest, match: Match) {
  return loadoutForCompanion(guest.save.loadouts, fightingUnit(guest, match));
}

/** WP4: resolve a battle move through the companion's 3-pillar loadout.
 * When `unit.loadoutV3` exists it is the ONLY battle source for that
 * companion: the requested move id must sit in the matching pillar (its
 * slot order is the pick order, slot 0 = default). Drafts come from the E11
 * book; composed-only (WP3 carrier) ids resolve to undefined and the caller
 * falls back — composed battle USE stays gated until WP6. */
function pillarResolution(
  unit: Identity | undefined,
  loadout: ExpeditionStoredLoadout,
  move: Move,
  moveId: string | undefined,
  /** Preview only: an unknown/out-of-pillar id falls back to slot order
   * instead of rejecting (acts stay strict so illegal picks never resolve). */
  allowDefault = false,
): ReturnType<typeof findLoadoutMove> {
  const pillar = move === "strike" ? "strike" : move === "guard" ? "guard" : move === "setup" ? "status" : null;
  if (!unit?.loadoutV3 || !pillar) return undefined;
  const ids = unit.loadoutV3[pillar];
  if (moveId && !ids.includes(moveId)) {
    if (!allowDefault) return undefined;
  } else if (moveId) {
    const draft = findLoadoutMove(loadout, moveId);
    if (draft && liveActionForMove(draft.kind) === move) return draft;
    if (!allowDefault) return undefined;
  }
  for (const id of ids) {
    const draft = findLoadoutMove(loadout, id);
    if (draft && liveActionForMove(draft.kind) === move) return draft;
  }
  return undefined;
}

/** True when the companion fights through its pillar loadout (strict mode). */
function fightsThroughPillars(unit: Identity | undefined) {
  return !!unit?.loadoutV3;
}

function customChoice(
  guest: Guest,
  match: Match,
  move: Move,
  target: number | undefined,
  moveId: string | undefined,
): ActionChoice {
  if (move === "switch") {
    return target !== undefined ? { move: "switch", target } : "switch";
  }
  const loadout = activeLoadout(guest, match);
  if (!EXPEDITION_CUSTOM_MOVES_LIVE || loadout.preset !== "custom") return move;
  const unit = fightingUnit(guest, match);
  const chosen = fightsThroughPillars(unit)
    ? pillarResolution(unit, loadout, move, moveId)
    : findLoadoutMove(loadout, moveId) ?? defaultLoadoutMove(loadout, move);
  if (!chosen || liveActionForMove(chosen.kind) !== move) return move;
  const custom = liveMoveFromDraft(chosen) as CustomMoveMods;
  const fallback = liveMoveFromDraft(sealDefaultMove(loadout, chosen.move_id)) as CustomMoveMods;
  return { move, custom, sealFallback: fallback };
}

function timeoutChoice(guest: Guest, match: Match): ActionChoice {
  const loadout = activeLoadout(guest, match);
  const move = timeoutDefaultAction(loadout);
  // Pillar companions default through slot 0 inside customChoice; passing a
  // book id here could name a move outside their pillars (strict mode).
  const moveId = fightsThroughPillars(fightingUnit(guest, match))
    ? undefined
    : defaultLoadoutMove(loadout, move)?.move_id;
  return customChoice(guest, match, move, undefined, moveId);
}

function resolve(match: Match) {
  const { first, second, state, wild } = match;
  if (wild && !first.pending) return finish(match, "The wild creature wandered off.");
  // Player order never depends on whose packet arrived last.
  const packed = (guest: Guest | undefined, fallback: ActionChoice): ActionChoice => {
    if (!guest) return fallback;
    if (!guest.pending) return timeoutChoice(guest, match);
    return customChoice(guest, match, guest.pending, guest.pendingTarget, guest.pendingMoveId);
  };
  const a = packed(first, "strike");
  const b = second ? packed(second, "strike") : aiChooseAction(state, "p2");
  const defaults: [boolean, boolean] = [!first.pending, second ? !second.pending : false];
  first.pending = undefined;
  first.pendingTarget = undefined;
  first.pendingMoveId = undefined;
  first.commitment = undefined;
  first.revealed = undefined;
  if (second) {
    second.pending = undefined;
    second.pendingTarget = undefined;
    second.pendingMoveId = undefined;
    second.commitment = undefined;
    second.revealed = undefined;
  }
  const p1Trait = match.p1Traits?.[state.p1.activeIndex] ?? null;
  const p2Trait = match.p2Traits?.[state.p2.activeIndex] ?? null;
  match.lines = !p1Trait && !p2Trait
    ? resolveV2Turn(state, a, b, {
      p1: match.firstTeam ?? match.first.save.team,
      p2: match.secondTeam ?? match.second?.save.team
        ?? (match.pack ?? (match.wild ? [match.wild] : [])).map(wild => ({
          seed: wild.seed, element: wild.element, speciesId: wild.speciesId, stage: wild.stage, secondary: wild.secondary, generation: wild.speciesId && /^\d{3}$/.test(wild.speciesId) ? 2 : 1,
        })),
    }, "neutral_arena", { autoReplace: false, vsWild: !!match.wild }).lines
    : resolveAssignedTurn(state, a, b, p1Trait, p2Trait, { autoReplace: false }).lines;
  recordTurn(match.replay, state, [a, b], defaults);
  if (!second && needsReplacement(state.p2)) sendOut(match, 1);
  if (state.over) {
    if (needsReplacement(state.p1)) sendOut(match, 0);
    if (needsReplacement(state.p2)) sendOut(match, 1);
    return finish(match);
  }
  if (needsReplacement(state.p1) || (second && needsReplacement(state.p2))) {
    match.replacing = true;
    startTurnClock(match);
    recordWatch(match);
    describeMatch(match);
    return;
  }
  startTurnClock(match);
  recordWatch(match);
  describeMatch(match);
}

const hostCapacity = (raw: string | undefined, fallback: number) => {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : fallback;
};
const trunkCollisionFromEnv = (raw: string | undefined) => {
  const value = raw?.trim().toLowerCase();
  if (!value) return TRUNK_COLLISION_LIVE;
  if (["1", "true", "on", "yes"].includes(value)) return true;
  if (["0", "false", "off", "no"].includes(value)) return false;
  return TRUNK_COLLISION_LIVE;
};
const explorerOf = (g: Guest): Explorer => ({
  id: g.id, x: g.x, y: g.y, name: g.save.name, level: g.save.level, busy: !!(g.match || g.preview || g.queued),
});
const INTEREST_RADIUS_SQ = INTEREST_RADIUS * INTEREST_RADIUS;
/** Patrol is a few pixels per second. Refresh wild snapshots on this cadence
 * instead of every 50 ms tick; Meet still relocates on the host. */
const WILD_FRAME_MS = 200;
const inInterest = (viewer: Point, other: Point) => {
  const dx = viewer.x - other.x, dy = viewer.y - other.y;
  return dx * dx + dy * dy <= INTEREST_RADIUS_SQ;
};
/** Nearby list uses host coordinates only. Self is always included. */
const nearbyExplorers = (viewer: Guest, active: Guest[], snapshots: Explorer[]) => {
  const players: Explorer[] = [];
  for (let i = 0; i < active.length; i++) {
    const other = active[i]!;
    if (other === viewer || inInterest(viewer, other)) players.push(snapshots[i]!);
  }
  return players;
};
const sightingOf = (wild: Wild): Sighting => ({
  id: wild.id, x: wild.x, y: wild.y, element: wild.element, name: wild.name,
  level: wild.level, variant: wild.variant,
  ...(wild.speciesId ? { speciesId: wild.speciesId } : {}),
  ...(wild.stage ? { stage: wild.stage } : {}),
  ...(wild.secondary ? { secondary: wild.secondary } : {}),
});
const presenceKey = (
  players: Explorer[], guests: number, biome: string, swimming: boolean, shore: boolean, timeIndex: number,
) => `${guests}|${biome}|${swimming ? 1 : 0}|${shore ? 1 : 0}|${timeIndex}|${
  players.map(p => `${p.id}:${p.x}:${p.y}:${p.busy ? 1 : 0}`).join(",")
}`;

function acceptCommit(g: Guest, match: Match, msg: Extract<Intent, { t: "commit" }>) {
  if (!usesLiveCommitReveal(match)) return;
  if (match.replacing) return acceptSendInCommit(g, match, msg);
  if (!match.fairness) return;
  if (msg.id !== match.id || msg.turn !== match.state.turn || match.state.over) return;
  if (g.commitment || g.pending || match.timedOut[seatIndex(match, g)]) return;
  if (seatOverdue(match, seatIndex(match, g))) {
    tickMatchClock(match, Date.now());
    return;
  }
  const commitment = parseCommitment(msg.commitment);
  if (!commitment) return;
  const committed = match.fairness.commit(fairnessSeat(match, seatIndex(match, g)), commitment);
  if (!committed.ok) return;
  if (!match.wild) settleSeat(match, seatIndex(match, g));
  g.commitment = commitment;
  advanceFairness(match);
}

function acceptSendInCommit(g: Guest, match: Match, msg: Extract<Intent, { t: "commit" }>) {
  if (!match.sendInFairness) return;
  if (msg.id !== match.id || msg.turn !== match.state.turn || match.state.over) return;
  const side = g === match.first ? match.state.p1 : match.state.p2;
  if (!needsReplacement(side)) return;
  if (g.commitment || g.pending || match.timedOut[seatIndex(match, g)]) return;
  if (seatOverdue(match, seatIndex(match, g))) {
    tickMatchClock(match, Date.now());
    return;
  }
  const commitment = parseCommitment(msg.commitment);
  if (!commitment) return;
  const committed = match.sendInFairness.commit(fairnessSeat(match, seatIndex(match, g)), commitment);
  if (!committed.ok) return;
  settleSeat(match, seatIndex(match, g));
  g.commitment = commitment;
  advanceSendInFairness(match);
}

function acceptReveal(g: Guest, match: Match, msg: Extract<Intent, { t: "reveal" }>) {
  if (!usesLiveCommitReveal(match)) return;
  if (match.replacing) return acceptSendInReveal(g, match, msg);
  if (!match.fairness) return;
  if (msg.id !== match.id || msg.turn !== match.state.turn || match.state.over) return;
  if (!g.commitment || g.revealed || match.timedOut[seatIndex(match, g)]) return;
  if (revealOverdue(match, seatIndex(match, g))) {
    tickMatchClock(match, Date.now());
    return;
  }
  const choice = parseActionChoice(msg.move, msg.target);
  if (!choice) return rejectFairness(match, "Commitment mismatch.");
  const move = typeof choice === "string" ? choice : choice.move;
  const target = typeof choice === "string" ? undefined : choice.target;
  if (move === "switch" && target !== undefined) {
    const side = g === match.first ? match.state.p1 : match.state.p2;
    if (!legalSwitchTarget(side, target)) return rejectFairness(match, "Commitment mismatch.");
  }
  const loadout = activeLoadout(g, match);
  let moveId: string | undefined;
  if (EXPEDITION_CUSTOM_MOVES_LIVE && loadout.preset === "custom" && (move === "strike" || move === "guard" || move === "setup")) {
    const requested = typeof msg.move_id === "string" ? msg.move_id : undefined;
    // WP4: pillar companions validate strictly through their slot loadout.
    const unit = fightingUnit(g, match);
    const chosen = fightsThroughPillars(unit)
      ? pillarResolution(unit, loadout, move, requested)
      : requested
        ? findLoadoutMove(loadout, requested)
        : defaultLoadoutMove(loadout, move);
    if (move === "setup" && !chosen) {
      /* Custom loadouts without a status draft still allow beginner Setup. */
    } else if (!chosen || liveActionForMove(chosen.kind) !== move) return rejectFairness(match, "Commitment mismatch.");
    else moveId = chosen.move_id;
  }
  const opened = match.fairness.reveal(fairnessSeat(match, seatIndex(match, g)), {
    move, target: target ?? null, nonce: msg.nonce,
    ...(typeof msg.move_id === "string" ? { move_id: msg.move_id } : {}),
  });
  if (!opened.ok) {
    if (opened.reason === "Commitment mismatch" || opened.reason === "Nonce already used" || opened.reason === "Invalid fairness opening") {
      return rejectFairness(match, "Commitment mismatch.");
    }
    return;
  }
  g.revealed = true;
  g.pendingMoveId = moveId;
  advanceFairness(match);
}

function acceptSendInReveal(g: Guest, match: Match, msg: Extract<Intent, { t: "reveal" }>) {
  if (!match.sendInFairness) return;
  if (msg.id !== match.id || msg.turn !== match.state.turn || match.state.over) return;
  const side = g === match.first ? match.state.p1 : match.state.p2;
  if (!needsReplacement(side)) return;
  if (!g.commitment || g.revealed || match.timedOut[seatIndex(match, g)]) return;
  if (revealOverdue(match, seatIndex(match, g))) {
    tickMatchClock(match, Date.now());
    return;
  }
  const choice = parseActionChoice(msg.move, msg.target);
  if (!choice) return rejectFairness(match, "Commitment mismatch.");
  const move = typeof choice === "string" ? choice : choice.move;
  const target = typeof choice === "string" ? undefined : choice.target;
  if (move !== "switch") return rejectFairness(match, "Commitment mismatch.");
  if (target !== undefined && !legalSwitchTarget(side, target)) {
    return rejectFairness(match, "Commitment mismatch.");
  }
  const opened = match.sendInFairness.reveal(fairnessSeat(match, seatIndex(match, g)), {
    move, target: target ?? null, nonce: msg.nonce,
  });
  if (!opened.ok) {
    if (opened.reason === "Commitment mismatch" || opened.reason === "Nonce already used" || opened.reason === "Invalid fairness opening") {
      return rejectFairness(match, "Commitment mismatch.");
    }
    return;
  }
  g.revealed = true;
  advanceSendInFairness(match);
}

export function createExpedition({
  seed = process.env.WORLD_SEED || "willow-reach",
  host = process.env.WORLD_NAME || "Willow Reach",
  directory = process.env.EXPEDITION_SAVES || "data/expedition",
  replayDirectory = process.env.EXPEDITION_REPLAYS || join(directory, "replays"),
  battleSeed = freshSeed,
  write,
  capacity = hostCapacity(process.env.EXPEDITION_CAPACITY, 32),
  trunkCollision,
  moderation,
  commitReveal,
  ratingStore,
  rankedLive: rankedLiveOverride,
  absorbHealLive: absorbHealLiveOverride,
}: {
  seed?: string; host?: string; directory?: string; replayDirectory?: string; battleSeed?: () => number;
  write?: SaveWriter; capacity?: number; trunkCollision?: boolean; moderation?: ModerationConfig;
  commitReveal?: boolean; ratingStore?: RatingStore; rankedLive?: boolean; absorbHealLive?: boolean;
} = {}) {
  const commitRevealLive = commitReveal ?? fairnessLiveFromEnv();
  const rankedIsLive = rankedLiveOverride ?? rankedLive();
  const absorbHealLive = absorbHealLiveOverride ?? EXPEDITION_ABSORB_HEAL_LIVE;
  let pendingRating = Promise.resolve();
  function queueRatingSettle(match: Match) {
    pendingRating = pendingRating.then(() => settleFinishedDuel(match)).catch(() => {
      /* keep the live result even if rating settlement fails */
    });
  }
  async function settleFinishedDuel(match: Match) {
    if (!ratingStore || !rankedIsLive) return;
    const result = match.state.result;
    if (result !== "p1" && result !== "p2" && result !== "draw") return;
    if (match.bot) {
      await ratingStore.settlePublishedOpponent({
        id: match.id,
        game: RATING_GAME,
        format: RATING_FORMAT,
        playerId: ratingPlayerId(match.first.digest),
        opponentId: match.bot.id,
        outcome: result === "p1" ? "win" : result === "p2" ? "loss" : "draw",
      }, match.bot.publicRating);
      return;
    }
    const second = match.second;
    if (!second || match.wild || match.arena) return;
    await ratingStore.settle({
      id: match.id,
      game: RATING_GAME,
      format: RATING_FORMAT,
      playerId: ratingPlayerId(match.first.digest),
      opponentId: ratingPlayerId(second.digest),
      outcome: result === "p1" ? "win" : result === "p2" ? "loss" : "draw",
    });
  }
  async function inspectRating(playerId: string, game = RATING_GAME, format = RATING_FORMAT): Promise<RatedPlayer> {
    await pendingRating;
    if (!ratingStore) return emptyRatedPlayer();
    return ratingStore.getRating(playerId, game, format);
  }
  async function inspectSettlement(matchId: string): Promise<SettlementReceipt | undefined> {
    await pendingRating;
    if (!ratingStore) return undefined;
    return ratingStore.getSettlement(matchId);
  }
  const map = ecology(seed);
  const forage = createGathering(seed);
  const scenery = createScenery(seed);
  const wetAt = (p: Point) => !drySurfaceAt(seed, Math.floor(p.x / 16), Math.floor(p.y / 16));
  const collide = trunkCollision ?? trunkCollisionFromEnv(process.env.EXPEDITION_TRUNK_COLLISION);
  const guests = new Map<string, Guest>();
  const limit = hostCapacity(String(capacity), 32);
  // WP0-G: room-creation caps. Persisted with the room (D7); the first guest
  // to connect claims host rights, and only that guest (or an empty room)
  // may change them afterwards.
  let roomSettings: RoomSettings = readRoomSettings(directory);
  let roomSettingsSetter: string | undefined;
  const roomLevelCap = () => roomSettings.levelCap;
  const codes = createInviteBook();
  const lingering = new Map<string, { log: WatchFrame[]; watchers: Set<string>; closedAt: number }>();
  const mods = createModerationStore(directory, configuredModeration(process.env, moderation));
  try {
    mods.queueIntegrityFlags(listHostIntegrityFlags(replayDirectory));
  } catch { /* keep hosting even if the integrity store cannot be listed */ }
  function queueOpenIntegrityFlags(flags: readonly IntegrityFlag[]) {
    mods.queueIntegrityFlags(flags);
  }
  const rankedQueue = createRankedQueue({
    live: rankedIsLive,
    readRating: playerId => inspectRating(playerId),
  });
  const rankedSeat = (g: Guest): RankedQueueSeat => ({
    id: g.id,
    playerId: ratingPlayerId(g.digest),
    send: g.send,
  });
  const lookupRankedSeat = (guestId: string) => {
    const guest = guests.get(guestId);
    if (!guest?.link) return;
    return rankedSeat(guest);
  };
  function dropRankedQueue(g: Guest) {
    rankedQueue.drop(g.id);
    g.queued = undefined;
  }
  function parkRankedQueue(g: Guest) {
    rankedQueue.park(g.id);
    g.queued = rankedQueue.busy(g.id) || undefined;
  }
  function resumeRankedQueue(g: Guest) {
    if (!rankedIsLive || g.match || g.preview || g.arena) return;
    rankedQueue.resume(rankedSeat(g));
    g.queued = rankedQueue.busy(g.id) || undefined;
  }
  function startRankedPairings(pairings: RankedPairing[]) {
    if (!rankedIsLive) return;
    for (const pairing of pairings) {
      if (pairing.kind === "calibration-bot") {
        const guest = guests.get(pairing.guestId);
        if (!guest?.link || !guest.save.team.length) continue;
        if (guest.match || guest.preview || guest.arena) continue;
        dropRankedQueue(guest);
        stopWatch(guest);
        guest.rematch = undefined;
        offerBotLineup(guest, { id: pairing.botId, publicRating: pairing.publicRating });
        continue;
      }
      const first = guests.get(pairing.firstGuestId);
      const second = guests.get(pairing.secondGuestId);
      if (!first?.link || !second?.link || first === second) continue;
      if (!first.save.team.length || !second.save.team.length) continue;
      if (first.match || first.preview || first.arena || second.match || second.preview || second.arena) continue;
      dropRankedQueue(first);
      dropRankedQueue(second);
      launchFriendly(first, second);
    }
  }
  function tickRankedQueue(now: number) {
    startRankedPairings(rankedQueue.tick(now, lookupRankedSeat));
    for (const guest of guests.values()) guest.queued = rankedQueue.busy(guest.id) || undefined;
  }
  async function handleRankedQueue(g: Guest, msg: Extract<Intent, { t: "queue" | "queueLeave" | "queuePreview" }>) {
    if (!rankedIsLive) return notice(g, RANKED_QUEUE_CLOSED);
    if (!g.save.team.length) return notice(g, "Choose a starter before joining the ranked queue.");
    if (g.match || g.preview || g.arena) return notice(g, "Finish the current encounter first.");
    if (mods.isMuted(g.digest) && msg.t !== "queueLeave") {
      return notice(g, "You are muted and cannot challenge or chat.");
    }
    await rankedQueue.handle(rankedSeat(g), msg);
    g.queued = rankedQueue.busy(g.id) || undefined;
    if (msg.t === "queue") tickRankedQueue(Date.now());
    else for (const guest of guests.values()) guest.queued = rankedQueue.busy(guest.id) || undefined;
  }

  function lingerWatch(match: Match) {
    if (!match.watchers?.size || !match.watchLog) return;
    lingering.set(match.id, { log: match.watchLog, watchers: match.watchers, closedAt: Date.now() });
  }
  function stopWatch(g: Guest) {
    if (!g.watching) return;
    const live = [...guests.values()].find(other => other.match?.id === g.watching)?.match;
    live?.watchers?.delete(g.id);
    lingering.get(g.watching)?.watchers.delete(g.id);
    g.watching = undefined;
    g.watchSent = undefined;
  }
  function flushBook(log: WatchFrame[], watchers: Set<string>, now: number, matchId: string) {
    const snap = delayedFrame(log, now);
    if (!snap) return;
    const key = watchKey(snap);
    for (const id of [...watchers]) {
      const viewer = guests.get(id);
      if (!viewer?.link || viewer.watching !== matchId) {
        watchers.delete(id);
        continue;
      }
      if (viewer.watchSent === key) continue;
      viewer.watchSent = key;
      viewer.send({ t: "watch", duel: snap });
    }
  }
  function flushWatches(now: number) {
    codes.sweep(now);
    const live = new Set<Match>();
    for (const g of guests.values()) {
      if (g.rematch && !rematchOpen(g.rematch, now)) g.rematch = undefined;
      if (g.match?.second && !g.match.wild) live.add(g.match);
    }
    for (const match of live) {
      if (match.watchLog && match.watchers) flushBook(match.watchLog, match.watchers, now, match.id);
    }
    for (const [id, book] of lingering) {
      flushBook(book.log, book.watchers, now, id);
      const last = book.log.at(-1);
      if (!book.watchers.size || (last && last.at + 8_000 <= now && last.duel.result)) lingering.delete(id);
    }
  }
  function launchFriendly(first: Guest, second: Guest) {
    stopWatch(first);
    stopWatch(second);
    first.rematch = undefined;
    second.rematch = undefined;
    offerLineup(first, second);
  }

  function reveal(g: Guest) {
    const current = liveSave(g);
    if (!current.team.length) return;
    const tile = worldTile(g.x, g.y);
    if (hasTile(current.discovery ?? [], seed, tile.x, tile.y)) return;
    const marked = markWorld(current.discovery ?? [], seed, g.x, g.y);
    if (!marked.changed) return;
    current.discovery = marked.book;
    g.dirty = true;
  }
  function locateWilds(g: Guest, now: number) {
    for (const wild of g.wilds) {
      const next = map.locate(wild, now);
      wild.x = next.x;
      wild.y = next.y;
    }
  }
  function wildsDue(g: Guest, now: number) {
    return !!g.presenceFresh || g.wildSentAt === undefined || now - g.wildSentAt >= WILD_FRAME_MS;
  }
  function wildPhaseMs(id: string) {
    let hash = 0;
    for (let i = 0; i < id.length; i++) hash = (hash * 33 + id.charCodeAt(i)) >>> 0;
    return hash % WILD_FRAME_MS;
  }

  function refreshWilds(g: Guest, now: number) {
    const index = hostTimeIndex(now);
    g.timeIndex = index;
    g.wilds = pinBattleWild(g, map.survey(g, clampRoomLevel(liveSave(g).level, roomSettings), index).filter(w => !g.rested.has(w.id)))
      .map(w => map.locate(w, now));
  }
  function locateMeetTarget(g: Guest, id: string): Wild | undefined {
    if (typeof id !== "string") {
      notice(g, "Move closer to that creature.");
      return;
    }
    refreshWilds(g, Date.now());
    const wild = g.wilds.find(w => w.id === id);
    if (!wild || distance(g, wild) > REACH || g.rested.has(wild.id)) {
      notice(g, "Move closer to that creature.");
      return;
    }
    if ((wild.element === "AQ") !== wetAt(g)) {
      notice(g, "Meet it in its own habitat.");
      return;
    }
    return wild;
  }
  function rememberSeen(g: Guest, elements: Wild["element"][]) {
    const current = liveSave(g);
    const missing = elements.filter(element => !current.seen.includes(element));
    if (!missing.length) return;
    const next = cloneSave(current);
    for (const element of missing) if (!next.seen.includes(element)) next.seen.push(element);
    persist(g, next);
  }

  function commitJobs(g: Guest, book: ReturnType<typeof readJobs>) {
    const current = liveSave(g);
    const before = readJobs(current.jobs);
    if (jobsEqual(before, book)) return;
    const next = cloneSave(current);
    next.jobs = cloneJobs(book);
    persist(g, next);
    if (!before.complete && book.complete) {
      notice(g, `The station pins a ${FIELD_PATCH_NAME} in your journal.`);
    }
  }
  function noteMeadowMeet(g: Guest, wild: Wild) {
    if (!isMeadowSpirit(wild, map.biomeAt)) return;
    commitJobs(g, noteObserve(readJobs(liveSave(g).jobs), true));
  }
  function considerJobs(g: Guest) {
    if (!liveSave(g).team.length || g.match) return;
    let book = readJobs(liveSave(g).jobs);
    if (book.complete) return;
    book = noteSwim(book, g.swimming && wetAt(g));
    book = noteReturn(book, nearStation(g, map.station(liveSave(g).level)));
    commitJobs(g, book);
  }

  function considerClaim(g: Guest, msg: Extract<Intent, { t: "discover" }>) {
    const claim = readClaim(msg);
    if (claimOversized(msg) || !claim || !claimAllowed(claim, liveSave(g).discovery ?? [], seed, g.x, g.y)) {
      return notice(g, "Discovery report rejected.");
    }
  }


  const previewPool = (g: Guest) => liveSave(g).team.slice(0, TEAM_PREVIEW_SIZE);
  const previewCards = (g: Guest): PreviewCandidate[] => {
    const s = liveSave(g);
    return previewPool(g).map(unit => {
      const unlocked = s.unlocks?.sidegrades ?? [];
      const traitId = assignedLiveTrait(unit.element, unlocked, companionTraitChoice(s.unlocks, unit));
      const spec = traitId ? TRAITS.find(trait => trait.id === traitId) : undefined;
      return {
        ...trainedInspect(s, unit, 5),
        resistance: resistancesOf(unit.element),
        loadout: viewLoadout(loadoutForCompanion(s.loadouts, unit)),
        ...(spec ? { trait: { id: spec.id, name: spec.name, benefit: spec.benefit, drawback: spec.drawback } } : {}),
      };
    });
  };
  const botPreviewCards = (pool: Identity[]): PreviewCandidate[] => pool.map(unit => ({
    ...inspect(unit, 5),
    resistance: resistancesOf(unit.element),
    loadout: viewLoadout(loadoutForCompanion(undefined, unit)),
  }));
  const lineupRivalName = (hold: LineupHold, left: boolean) =>
    left ? hold.second?.save.name ?? "Calibration bot" : hold.first.save.name;
  const lineupMineCards = (hold: LineupHold, left: boolean) =>
    left ? previewCards(hold.first) : hold.second ? previewCards(hold.second) : [];
  const lineupTheirsCards = (hold: LineupHold, left: boolean) => {
    if (!left) return previewCards(hold.first);
    if (hold.second) return previewCards(hold.second);
    return botPreviewCards(hold.bot?.pool ?? []);
  };
  const defaultSlots = (n: number) => Array.from({ length: n }, (_, i) => i);
  function parseBringSlots(raw: unknown, poolSize: number, bring: number): number[] | undefined {
    if (!Array.isArray(raw) || raw.length !== bring) return;
    const slots: number[] = [];
    const seen = new Set<number>();
    for (const value of raw) {
      if (!Number.isInteger(value) || value < 0 || value >= poolSize) return;
      if (seen.has(value)) return;
      seen.add(value);
      slots.push(value);
    }
    return slots;
  }
  function lineupView(g: Guest, hold: LineupHold, result?: string): TeamPreview {
    const left = g === hold.first;
    const mineSlots = left ? hold.firstSlots : hold.secondSlots;
    const theirsSlots = left ? hold.secondSlots : hold.firstSlots;
    const locked = left ? hold.readyFirst : hold.readySecond;
    const rivalLocked = left ? hold.readySecond : hold.readyFirst;
    const both = hold.readyFirst && hold.readySecond && hold.firstSlots && hold.secondSlots;
    return {
      id: hold.id,
      rival: lineupRivalName(hold, left),
      mine: lineupMineCards(hold, left),
      theirs: lineupTheirsCards(hold, left),
      seconds: Math.max(0, Math.ceil((hold.deadline - Date.now()) / 1000)),
      waiting: locked,
      ruleset: RULESET_ID,
      result,
      bring: hold.bring,
      locked: locked || undefined,
      rivalLocked: rivalLocked || undefined,
      mineSlots: locked ? mineSlots : undefined,
      revealed: both && mineSlots && theirsSlots ? { mine: mineSlots, theirs: theirsSlots } : undefined,
    };
  }
  function describeLineup(g: Guest, hold: LineupHold, result?: string) {
    g.send({ t: "lineup", lineup: lineupView(g, hold, result) });
  }
  function describeLineupBoth(hold: LineupHold, result?: string) {
    describeLineup(hold.first, hold, result);
    if (hold.second) describeLineup(hold.second, hold, result);
  }
  function cancelLineup(hold: LineupHold, reason: string) {
    if (hold.first.preview !== hold && hold.second?.preview !== hold) return;
    describeLineupBoth(hold, reason);
    hold.first.preview = undefined;
    if (hold.second) hold.second.preview = undefined;
    hold.first.dirty = true;
    if (hold.second) hold.second.dirty = true;
  }
  function finishLineup(hold: LineupHold) {
    if (!hold.firstSlots || !hold.secondSlots) return;
    describeLineupBoth(hold);
    const firstIds = hold.firstSlots.map(i => previewPool(hold.first)[i]!);
    hold.first.preview = undefined;
    if (hold.bot) {
      const secondIds = hold.secondSlots.map(i => hold.bot!.pool[i]!);
      const started = beginCalibrationBot(
        hold.first,
        { id: hold.bot.id, publicRating: hold.bot.publicRating },
        hold.seed, replayDirectory, absorbHealLive,
        { first: firstIds, second: secondIds },
      );
      started.settleRating = queueRatingSettle;
      return;
    }
    if (!hold.second) return;
    const secondIds = hold.secondSlots.map(i => previewPool(hold.second!)[i]!);
    hold.second.preview = undefined;
    const started = begin(hold.first, hold.second, hold.seed, replayDirectory, undefined, { first: firstIds, second: secondIds }, commitRevealLive, absorbHealLive, roomLevelCap());
    if (started?.second) {
      started.archive = lingerWatch;
      started.settleRating = queueRatingSettle;
      started.queueIntegrityFlags = queueOpenIntegrityFlags;
      if (ratingStore) started.ratingStore = ratingStore;
    }
  }
  function lockLineup(g: Guest, hold: LineupHold, slots: number[]) {
    const left = g === hold.first;
    if (left ? hold.readyFirst : hold.readySecond) return;
    if (left) { hold.firstSlots = slots; hold.readyFirst = true; }
    else { hold.secondSlots = slots; hold.readySecond = true; }
    if (hold.readyFirst && hold.readySecond) finishLineup(hold);
    else describeLineupBoth(hold);
  }
  function offerLineup(first: Guest, second: Guest) {
    const firstPool = previewPool(first);
    const secondPool = previewPool(second);
    const bring = Math.min(PARTY_SIZE, firstPool.length, secondPool.length);
    const hold: LineupHold = {
      id: randomUUID(), first, second, deadline: Date.now() + PREVIEW_MS,
      readyFirst: false, readySecond: false,
      seed: battleSeed(), bring,
    };
    first.preview = hold;
    second.preview = hold;
    first.invite = undefined;
    second.invite = undefined;
    first.walkUntil = 0;
    second.walkUntil = 0;
    first.dirty = true;
    second.dirty = true;
    describeLineupBoth(hold);
  }
  function offerBotLineup(first: Guest, bot: { id: string; publicRating: number }) {
    const firstPool = previewPool(first);
    const botPool = firstPool.map(unit => ({ ...unit }));
    const bring = Math.min(PARTY_SIZE, firstPool.length, botPool.length);
    const hold: LineupHold = {
      id: randomUUID(), first, deadline: Date.now() + PREVIEW_MS,
      readyFirst: false, readySecond: true,
      seed: battleSeed(), bring,
      secondSlots: defaultSlots(bring),
      bot: { id: bot.id, publicRating: bot.publicRating, pool: botPool },
    };
    first.preview = hold;
    first.invite = undefined;
    first.walkUntil = 0;
    first.dirty = true;
    describeLineup(first, hold);
  }

  function sendArena(g: Guest) {
    g.send({ t: "arena", arena: g.arena ? viewArena(g.arena) : null });
  }

  function leaveOpenArena(g: Guest) {
    if (!g.arena) {
      sendArena(g);
      g.send({ t: "journal", journal: journal(g) });
      return;
    }
    const restored = leaveArena(g.arena, liveSave(g));
    g.arena = undefined;
    persist(g, restored);
    sendArena(g);
    notice(g, "Left Open Arena. Your earned collection and training are unchanged.");
  }

  function handleArena(g: Guest, msg: Intent) {
    try {
      if (msg.t === "arena-enter") {
        g.arena = enterArena(liveSave(g));
        sendArena(g);
        notice(g, "Open Arena uses a temporary team. Leaving will not change your collection or training.");
        return;
      }
      if (!g.arena) return notice(g, "Enter Open Arena first.");
      if (msg.t === "arena-leave" || msg.t === "arena-forfeit") return leaveOpenArena(g);
      if (msg.t === "arena-team") g.arena = setArenaTeam(g.arena, msg.elements);
      else if (msg.t === "arena-loadout") g.arena = setArenaLoadout(g.arena, msg.index, msg);
      else if (msg.t === "arena-trait") g.arena = setArenaTrait(g.arena, msg.index, msg.trait);
      else if (msg.t === "arena-train") g.arena = setArenaTraining(g.arena, msg.index, msg.trained, msg.unspent);
      else if (msg.t === "arena-practice") {
        sendArena(g);
        return beginArena(g, battleSeed(), replayDirectory, absorbHealLive);
      }
      sendArena(g);
    } catch (err) {
      const line = err instanceof ArenaError || err instanceof ExpeditionLoadoutError
        ? err.message : "Open Arena rejected that change.";
      notice(g, line);
    }
  }

  function closeLinked(g: Guest, code: number, reason: string) {
    notice(g, reason);
    const socket = g.link as Peer | undefined;
    if (socket && socket.readyState === 1) socket.close(code, reason);
  }

  function findGuest(id: unknown): Guest | undefined {
    return typeof id === "string" ? guests.get(id) : undefined;
  }

  function hexDigest(raw: unknown): string | undefined {
    if (typeof raw !== "string") return;
    const next = raw.trim().toLowerCase();
    return /^[0-9a-f]{64}$/.test(next) ? next : undefined;
  }

  function moderationTarget(msg: Intent): { digest: string; guest?: Guest } | undefined {
    if ("id" in msg && typeof msg.id === "string") {
      const guest = findGuest(msg.id);
      if (guest) return { digest: guest.digest, guest };
    }
    const digest = "digest" in msg ? hexDigest(msg.digest) : undefined;
    if (!digest) return;
    return { digest, guest: guestByDigest(digest) };
  }

  function readyPayload(g: Guest, options: Companion[]): Extract<ExpeditionEvent, { t: "ready" }> {
    return {
      t: "ready", seed, host, id: g.id, journal: journal(g), options, timeIndex: hostTimeIndex(),
      room: { ...roomSettings },
      ...(commitRevealLive ? { commitReveal: true } : {}),
      ...(moderationConfigured(mods.config) ? { moderation: true } : {}),
      ...(mods.authorize(g.digest) ? { moderator: true } : {}),
      ranked: rankedIsLive,
      rankedRequested: rankedRequested(),
    };
  }

  function sendModerationBook(g: Guest) {
    const book = mods.snapshot();
    g.send({
      t: "moderation", moderator: true, muted: book.muted, banned: book.banned,
      reviews: mods.listOpenFlags(),
      reports: mods.listRecentReports(),
    });
  }

  function offerModeration(g: Guest) {
    if (!mods.authorize(g.digest)) return;
    sendModerationBook(g);
  }

  function handleModeration(g: Guest, msg: Intent) {
    if (msg.t === "report") {
      const target = findGuest(msg.id);
      if (!target || target === g) return notice(g, "Choose another trainer to report.");
      mods.report({
        at: Date.now(),
        from: g.digest,
        target: target.digest,
        reason: cleanReason(msg.reason),
      });
      return notice(g, "Report recorded.");
    }
    if (msg.t === "modauth") {
      if (!mods.authorize(g.digest, msg.secret)) return notice(g, "Moderator action rejected.");
      sendModerationBook(g);
      return notice(g, "Moderator tools unlocked.");
    }
    if (msg.t === "flags") {
      if (!mods.authorize(g.digest, msg.secret)) return notice(g, "Moderator action rejected.");
      g.send({ t: "flags", items: mods.listOpenFlags() });
      return;
    }
    if (msg.t === "reports") {
      if (!mods.authorize(g.digest, msg.secret)) return notice(g, "Moderator action rejected.");
      g.send({ t: "reports", items: mods.listRecentReports() });
      return;
    }
    if (msg.t === "dismiss") {
      if (!mods.authorize(g.digest, msg.secret)) return notice(g, "Moderator action rejected.");
      if (mods.dismissReview(msg.id)) {
        try { closeHostIntegrityFlag(replayDirectory, msg.id); } catch { /* keep the review closed even if the flag store cannot be updated */ }
        sendModerationBook(g);
        g.send({ t: "flags", items: mods.listOpenFlags() });
        return notice(g, "Review dismissed.");
      }
      if (mods.dismissReport(msg.id)) {
        sendModerationBook(g);
        g.send({ t: "reports", items: mods.listRecentReports() });
        return notice(g, "Report dismissed.");
      }
      if (typeof msg.id === "string" && msg.id.startsWith("report:")) return notice(g, "Report is not open.");
      return notice(g, "Review item is not open.");
    }
    if (msg.t !== "mute" && msg.t !== "kick" && msg.t !== "ban" && msg.t !== "unmute" && msg.t !== "unban") return;
    if (!mods.authorize(g.digest, msg.secret)) return notice(g, "Moderator action rejected.");
    if (msg.t === "unmute" || msg.t === "unban") {
      const target = moderationTarget(msg);
      if (!target || target.digest === g.digest) return notice(g, "Choose another trainer to moderate.");
      if (msg.t === "unmute") {
        if (!mods.unmute(target.digest)) return notice(g, "Trainer is not muted.");
        if (target.guest) notice(target.guest, "You are unmuted. You can challenge again.");
        sendModerationBook(g);
        return notice(g, `Unmuted ${target.guest?.save.name ?? "guest"}.`);
      }
      if (!mods.unban(target.digest)) return notice(g, "Trainer is not banned.");
      sendModerationBook(g);
      return notice(g, `Unbanned ${target.guest?.save.name ?? "guest"}.`);
    }
    const target = findGuest(msg.id);
    if (!target || target === g) return notice(g, "Choose another trainer to moderate.");
    if (msg.t === "mute") {
      mods.mute(target.digest);
      notice(target, "You are muted. You can still play, but you cannot challenge or chat.");
      sendModerationBook(g);
      return notice(g, `Muted ${target.save.name}.`);
    }
    if (msg.t === "kick") {
      if (!target.link) return notice(g, "Trainer is not connected.");
      closeLinked(target, 4006, "You were removed from this host.");
      return notice(g, `Removed ${target.save.name}.`);
    }
    mods.ban(target.digest);
    closeLinked(target, 4005, "This guest is banned from this host.");
    expire(target);
    sendModerationBook(g);
    return notice(g, `Banned ${target.save.name}.`);
  }

  /** Training Reset and Unlocks respec share this marks ledger path. */
  function commitMarksRespec(g: Guest, index: unknown) {
    const current = liveSave(g);
    if (!Number.isInteger(index) || !current.team[index as number]) {
      return notice(g, "Choose a companion to respec.");
    }
    try {
      const next = cloneSave(current);
      const applied = respecTraining(
        next.unlocks ?? emptyUnlocks(), next.training, next.team[index as number]!, next.level,
      );
      next.unlocks = applied.unlocks;
      next.training = applied.training;
      persist(g, next);
    } catch (err) {
      notice(g, err instanceof UnlockError ? err.message : "Respec rejected.");
    }
  }

  // WP0-G: host-picked room caps. Only the guest that claimed the room
  // (first to connect) may change them; the book persists with the room.
  function applyRoomSettings(g: Guest, msg: Extract<Intent, { t: "roomSettings" }>) {
    try {
      const next = validateRoomSettings(msg);
      const linked = [...guests.values()].filter(other => other !== g && other.link);
      if (roomSettingsSetter !== undefined && roomSettingsSetter !== g.id && linked.length) {
        return notice(g, "Only the room host can change room settings.");
      }
      roomSettingsSetter ??= g.id;
      roomSettings = next;
      writeRoomSettings(directory, next);
      for (const other of guests.values()) {
        if (other.link) other.send({ t: "roomSettings", room: { ...next } });
      }
      return notice(g, `Room caps set: level ${next.levelCap}, ${next.slotCap} passive slots.`);
    } catch (err) {
      notice(g, err instanceof RoomSettingsError ? err.message : "Room settings rejected.");
    }
  }

  function receive(g: Guest, msg: Intent) {
    if (msg.t === "retry") return retrySave(g);
    if (msg.t === "discover") return considerClaim(g, msg);
    if (isRankedQueueIntent(msg.t)) {
      void handleRankedQueue(g, { t: msg.t });
      return;
    }
    if (isModerationIntent(msg.t)) return handleModeration(g, msg);
    if (mods.isMuted(g.digest) && mutedBlocks(msg.t)) {
      return notice(g, "You are muted and cannot challenge or chat.");
    }
    // WP0-G: room caps are room-level — the host may set them before
    // picking a starter (the pre-join adjustment step).
    if (msg.t === "roomSettings") return applyRoomSettings(g, msg);
    const s = liveSave(g);
    if (!g.save.team.length) {
      if (msg.t === "roll") {
        g.choices = starters();
        g.send(readyPayload(g, g.choices.map(i => inspect(i, s.level))));
        offerModeration(g);
      } else if (msg.t === "choose" && Number.isInteger(msg.index) && g.choices[msg.index]) {
        const next = cloneSave(s);
        next.name = typeof msg.name === "string" ? msg.name.trim().slice(0, 18) || "Scout" : "Scout";
        const starter = g.choices[msg.index]!;
        next.team.push(starter);
        next.seen.push(starter.element);
        const marked = markWorld(next.discovery ?? [], seed, g.x, g.y);
        if (marked.changed) next.discovery = marked.book;
        next.unlocks = grantCosmetic(next.unlocks ?? emptyUnlocks(), `reward:starter:${starter.seed}`, "cosmetic.starter.ribbon");
        persist(g, next);
      }
      return;
    }
    if (g.arena && !isArenaIntent(msg.t)) {
      const arenaOpen = msg.t === "walk" || msg.t === "swim" || msg.t === "study"
        || msg.t === "heartbeat" || msg.t === "preview" || msg.t === "act"
        || msg.t === "flee";
      if (!arenaOpen) return notice(g, "Leave Open Arena before changing earned progress.");
    }
    if (g.preview) {
      if (msg.t === "heartbeat") return;
      if (g.preview.deadline <= Date.now())
        return cancelLineup(g.preview, "Team preview timed out. No turn was played.");
      if (msg.t === "decline" && msg.id === g.preview.id)
        return cancelLineup(g.preview, `${s.name} declined. No turn was played.`);
      if (msg.t === "lock" && msg.id === g.preview.id) {
        const slots = parseBringSlots(msg.slots, previewPool(g).length, g.preview.bring);
        if (!slots) return notice(g, "Choose distinct owned slots in order.");
        return lockLineup(g, g.preview, slots);
      }
      if (msg.t === "ready" && msg.id === g.preview.id) {
        if (previewPool(g).length !== g.preview.bring) return notice(g, "Choose distinct owned slots in order.");
        return lockLineup(g, g.preview, defaultSlots(g.preview.bring));
      }
      return;
    }
    if (g.watching && (msg.t === "act" || msg.t === "commit" || msg.t === "reveal" || msg.t === "preview" || msg.t === "flee" || msg.t === "lock")) return;
    if (msg.t === "leaveWatch") {
      stopWatch(g);
      return;
    }
    const m = g.match;
    if (m) {
      if (msg.t === "heartbeat") return;
      if (msg.t === "flee" && (m.wild || m.arena) && msg.id === m.id) {
        return finish(m, m.arena ? "You left the Open Arena bout." : "You slipped away.");
      }
      if (msg.t === "arena-forfeit" && m.arena) return finish(m, "You left the Open Arena bout.");
      if (msg.t === "arena-leave") {
        if (m.arena) finish(m, "You left the Open Arena bout.");
        return leaveOpenArena(g);
      }
      if (msg.t === "preview" && msg.id === m.id && msg.turn === m.state.turn && !m.state.over) {
        if (m.wild ? seatOverdue(m, 0) : seatOverdue(m, seatIndex(m, g))) {
          tickMatchClock(m, Date.now());
          return;
        }
        describe(
          g, m, undefined, parseAction(msg.move) ?? "strike",
          typeof msg.move_id === "string" ? msg.move_id : undefined,
        );
        return;
      }
      if (usesLiveCommitReveal(m) && (msg.t === "commit" || msg.t === "reveal")) {
        if (msg.t === "commit") return acceptCommit(g, m, msg);
        return acceptReveal(g, m, msg);
      }
      if (usesLiveCommitReveal(m) && msg.t === "act") return;
      if (msg.t !== "act" || msg.id !== m.id || msg.turn !== m.state.turn || g.pending || m.timedOut[seatIndex(m, g)]) return;
      if (m.wild ? seatOverdue(m, 0) : seatOverdue(m, seatIndex(m, g))) {
        tickMatchClock(m, Date.now());
        return;
      }
      if (m.replacing) {
        const choice = parseActionChoice(msg.move, msg.target);
        if (!choice) return;
        const move = typeof choice === "string" ? choice : choice.move;
        if (move !== "switch") return;
        const side = g === m.first ? m.state.p1 : m.state.p2;
        if (!needsReplacement(side)) return;
        let target = typeof choice === "string" ? undefined : choice.target;
        if (target === undefined) target = defaultReplacementIndex(side);
        if (!legalSwitchTarget(side, target)) return;
        if (!m.wild) settleSeat(m, seatIndex(m, g));
        g.pending = "switch";
        g.pendingTarget = target;
        if (replacementsReady(m)) {
          commitReplacements(m);
          startTurnClock(m);
          recordWatch(m);
          describeMatch(m);
        } else describe(g, m);
        return;
      }
      const choice = parseActionChoice(msg.move, msg.target);
      if (!choice) return;
      const move = typeof choice === "string" ? choice : choice.move;
      const target = typeof choice === "string" ? undefined : choice.target;
      if (move === "switch" && target !== undefined) {
        const side = g === m.first ? m.state.p1 : m.state.p2;
        if (!legalSwitchTarget(side, target)) return;
      }
      const loadout = activeLoadout(g, m);
      let moveId: string | undefined;
      if (EXPEDITION_CUSTOM_MOVES_LIVE && loadout.preset === "custom" && (move === "strike" || move === "guard" || move === "setup")) {
        const requested = typeof msg.move_id === "string" ? msg.move_id : undefined;
        // WP4: pillar companions validate strictly through their slot loadout.
        const unit = fightingUnit(g, m);
        const chosen = fightsThroughPillars(unit)
          ? pillarResolution(unit, loadout, move, requested)
          : requested
            ? findLoadoutMove(loadout, requested)
            : defaultLoadoutMove(loadout, move);
        if (move === "setup" && !chosen) {
          /* Custom loadouts without a status draft still allow beginner Setup. */
        } else if (!chosen || liveActionForMove(chosen.kind) !== move) return;
        else moveId = chosen.move_id;
      }
      if (!m.wild) settleSeat(m, seatIndex(m, g));
      g.pending = move;
      g.pendingTarget = target;
      g.pendingMoveId = moveId;
      if (!m.second || ((m.first.pending || m.timedOut[0]) && (m.second.pending || m.timedOut[1]))) resolve(m);
      else describe(g, m);
      return;
    }
    switch (msg.t) {
      case "study": {
        const { attacker, defender } = msg;
        if (typeof attacker !== "string" || typeof defender !== "string" ||
            !Object.hasOwn(species, attacker) || !Object.hasOwn(species, defender)) return;
        return g.send({ t: "study", example: {
          attacker, defender, ...matchup(attacker, defender),
          physical: pulseResponse(defender, true, 1).damping,
          elemental: pulseResponse(defender, false, 1).damping,
        } });
      }
      case "heartbeat":
        return;
      case "walk": {
        if (typeof msg.x !== "number" || typeof msg.y !== "number") return;
        const length = Math.hypot(msg.x, msg.y);
        if (!Number.isFinite(length)) return;
        g.direction = { x: msg.x / (length || 1), y: msg.y / (length || 1) };
        g.walkUntil = length ? Date.now() + 350 : 0;
        return;
      }
      case "swim":
        if (!wetAt(g)) {
          g.swimming = !g.swimming;
          g.shore = false;
          g.dirty = true;
        }
        return;
      case "meet": {
        const wild = locateMeetTarget(g, msg.id);
        if (!wild) return;
        rememberSeen(g, [wild.element]);
        noteMeadowMeet(g, wild);
        clearPackPreview(g, false);
        // Solo hunts stay the default, including after a party grows and 3v1 is easy.
        const started = begin(g, wild, battleSeed(), replayDirectory, undefined, undefined, false, absorbHealLive, roomLevelCap());
        if (started) started.biomeId = map.biomeAt(g);
        return started;
      }
      case "packPreview": {
        const wild = locateMeetTarget(g, msg.id);
        if (!wild) return;
        const members = assemblePack(wild, g.wilds, liveSave(g).level, seed, p => map.biomeAt(p));
        rememberSeen(g, members.map(member => member.element));
        const hold: PackHold = { id: randomUUID(), lead: wild, members };
        g.packPreview = hold;
        g.send({ t: "pack", preview: packPreviewOf(g, hold) });
        return;
      }
      case "packStart": {
        const hold = g.packPreview;
        if (!hold || hold.id !== msg.id) return notice(g, "Review the pack before starting.");
        const lead = locateMeetTarget(g, hold.lead.id);
        if (!lead) {
          clearPackPreview(g);
          return;
        }
        const members = hold.members.map(member => member.id === lead.id ? lead : member);
        clearPackPreview(g, false);
        const started = begin(g, lead, battleSeed(), replayDirectory, members, undefined, false, absorbHealLive, roomLevelCap());
        if (started) started.biomeId = map.biomeAt(g);
        return started;
      }
      case "packCancel": {
        if (g.packPreview && g.packPreview.id === msg.id) clearPackPreview(g);
        return;
      }
      case "lead":
      case "release": {
        if (!Number.isInteger(msg.index) || !s.team[msg.index] || !msg.index) return;
        const next = cloneSave(s);
        const unit = next.team.splice(msg.index, 1)[0]!;
        if (msg.t === "lead") next.team.unshift(unit);
        else {
          delete next.loadouts[companionLoadoutKey(unit)];
          next.unlocks = chooseCompanionTrait(next.unlocks ?? emptyUnlocks(), unit, null);
        }
        persist(g, next);
        return;
      }
      case "compose": {
        if (!Number.isInteger(msg.index) || !s.team[msg.index]) return notice(g, "Choose a companion to compose.");
        try {
          const next = cloneSave(s);
          const unit = next.team[msg.index]!;
          unit.composed = acceptComposedMove(unit, msg.slot, msg.move);
          persist(g, next);
        } catch (err) {
          notice(g, err instanceof Error ? err.message : "Move rejected.");
        }
        return;
      }
      case "loadout": {
        if (!Number.isInteger(msg.index) || !s.team[msg.index]) return notice(g, "Choose a companion to equip.");
        try {
          const accepted = acceptLoadoutIntent(msg);
          const next = cloneSave(s);
          const key = companionLoadoutKey(next.team[msg.index]!);
          if (accepted.preset === "beginner") delete next.loadouts[key];
          else next.loadouts[key] = accepted;
          persist(g, next);
        } catch (err) {
          const line = err instanceof ExpeditionLoadoutError ? err.message : "Loadout rejected.";
          notice(g, line);
        }
        return;
      }
      case "train": {
        if (msg.op === "respec") return commitMarksRespec(g, msg.index);
        if (!Number.isInteger(msg.index) || !s.team[msg.index]) return notice(g, "Choose a companion to train.");
        try {
          const next = cloneSave(s);
          next.training = applyTrainingEdit(next.training, next.team, next.level, msg);
          persist(g, next);
        } catch (err) {
          const line = err instanceof TrainingError || err instanceof UnlockError ? err.message : "Training edit rejected.";
          notice(g, line);
        }
        return;
      }
      case "unlock": {
        if (msg.kind !== "cosmetic" && msg.kind !== "sidegrade") return notice(g, "Unknown unlock.");
        if (typeof msg.id !== "string") return notice(g, "Unknown unlock.");
        try {
          const next = cloneSave(s);
          next.unlocks = msg.kind === "cosmetic"
            ? buyCosmetic(next.unlocks ?? emptyUnlocks(), msg.id)
            : unlockSidegrade(next.unlocks ?? emptyUnlocks(), msg.id);
          persist(g, next);
        } catch (err) {
          notice(g, err instanceof UnlockError ? err.message : "Unlock rejected.");
        }
        return;
      }
      case "trait": {
        if (!Number.isInteger(msg.index) || !s.team[msg.index]) return notice(g, "Choose a companion for that trait.");
        if (msg.trait !== null && typeof msg.trait !== "string") return notice(g, "Unknown sidegrade.");
        try {
          const next = cloneSave(s);
          next.unlocks = chooseCompanionTrait(next.unlocks ?? emptyUnlocks(), next.team[msg.index]!, msg.trait);
          persist(g, next);
        } catch (err) {
          notice(g, err instanceof UnlockError ? err.message : "Trait choice rejected.");
        }
        return;
      }
      case "passives": {
        // WP0-B: free passive respec. ids: [] clears to "none equipped".
        // WP0-G: the room's slot cap tightens validation when it is lower.
        if (!Number.isInteger(msg.index) || !s.team[msg.index]) return notice(g, "Choose a companion to spec.");
        try {
          const ids = validatePassiveSelection(msg.ids, roomSettings.slotCap);
          const next = cloneSave(s);
          next.team[msg.index]!.passives = ids;
          persist(g, next);
        } catch (err) {
          notice(g, err instanceof ExpeditionPassiveError ? err.message : "Passive picks rejected.");
        }
        return;
      }
      case "trainerPassives": {
        // WP0-F: trainer loadout. Trainer-owned ids only, no dupes, flat cap 5.
        try {
          const ids = validateTrainerPassiveSelection(msg.ids);
          const next = cloneSave(s);
          next.trainerPassives = ids.length ? ids : undefined;
          persist(g, next);
        } catch (err) {
          notice(g, err instanceof ExpeditionPassiveError ? err.message : "Trainer picks rejected.");
        }
        return;
      }
      case "loadout_v3": {
        // WP4: equip/unequip one pillar slot. Ownership = composed ∪ the
        // companion's E11 book entry; budget caps priced for moves carrying
        // a WP3 point_buy snapshot. Battle USE stays gated by
        // EXPEDITION_CUSTOM_MOVES_LIVE until WP6.
        if (!Number.isInteger(msg.index) || !s.team[msg.index]) return notice(g, "Choose a companion.");
        try {
          const unit = s.team[msg.index]!;
          const owned = new Set<string>();
          for (const cm of unit.composed ?? []) owned.add(cm.move_id);
          const entry = s.loadouts[companionLoadoutKey(unit)] as
            | { moves?: Array<{ move_id?: unknown }> }
            | undefined;
          for (const mv of entry?.moves ?? []) {
            if (typeof mv.move_id === "string") owned.add(mv.move_id);
          }
          const carriers = new Map<string, PointBuyInput>();
          for (const cm of unit.composed ?? []) {
            const pb = cm.composer?.point_buy;
            if (pb) carriers.set(cm.move_id, pb as PointBuyInput);
          }
          const next = cloneSave(s);
          next.team[msg.index]!.loadoutV3 = applyLoadoutV3Edit(
            next.team[msg.index]!.loadoutV3,
            msg.pillar, msg.slot, msg.move_id,
            { owned, carriers },
          );
          persist(g, next);
        } catch (err) {
          notice(g, err instanceof LoadoutV3Error ? err.message : "Loadout edit rejected.");
        }
        return;
      }
      case "respec": {
        return commitMarksRespec(g, msg.index);
      }
      case "gather": {
        if (typeof msg.id !== "string") return;
        const node = forage.nodeFromId(msg.id);
        const result = attemptGather({
          book: s.gathering ?? emptyGathering(),
          node,
          at: g,
          coolingUntil: g.gathered.get(msg.id),
          now: Date.now(),
        });
        if (!result.ok) return notice(g, result.line);
        const next = cloneSave(s);
        next.gathering = result.book;
        g.gathered.set(msg.id, Date.now() + GATHER_COOLDOWN_MS);
        persist(g, next);
        notice(g, result.line);
        return;
      }
      case "garden": {
        if (msg.action !== "water" && msg.action !== "harvest") {
          return notice(g, "The garden grows with time and care.");
        }
        if (!nearStation(g, map.station(s.level))) {
          return notice(g, "Tend the garden at the field station.");
        }
        const next = cloneSave(s);
        const now = Date.now();
        if (msg.action === "water") {
          next.homestead = waterHomestead(readHomestead(next.homestead), now);
          persist(g, next);
          return;
        }
        const picked = harvestHomestead(readHomestead(next.homestead), now);
        next.homestead = picked.homestead;
        persist(g, next);
        notice(g, picked.gained ? "You gathered reed dye from the station garden." : "The reed is still growing.");
        return;
      }
      case "challenge":
      case "accept": {
        const other = guests.get(msg.id);
        if (!other || !other.link || !other.save.team.length || other === g || other.match || other.preview || distance(g, other) > 96)
          return notice(g, "Trainer is busy or too far away.");
        if (msg.t === "challenge") {
          other.invite = { from: g.id, until: Date.now() + 15_000 };
          other.send({ t: "invite", from: g.id, name: s.name });
          return notice(g, "Duel request sent.");
        }
        if (g.invite?.from !== other.id || g.invite.until < Date.now()) return notice(g, "Request expired.");
        return offerLineup(other, g);
      }
      case "mint": {
        if (g.match || g.preview) return notice(g, "Finish the current encounter first.");
        const entry = codes.mint(g.id, Date.now());
        g.send({ t: "link", code: entry.code, until: entry.until });
        return notice(g, "Private invite ready. It expires in five minutes.");
      }
      case "redeem": {
        const entry = codes.peek(msg.code, Date.now());
        if (!entry) return notice(g, "Invite expired.");
        const host = guests.get(entry.from);
        if (!host || host === g || !host.link || !host.save.team.length || host.match || host.preview || g.match || g.preview)
          return notice(g, "Invite expired.");
        codes.consume(msg.code, Date.now());
        launchFriendly(host, g);
        return;
      }
      case "rematch": {
        if (!rematchOpen(g.rematch, Date.now()) || g.rematch.id !== msg.id)
          return notice(g, "Rematch expired.");
        const other = guests.get(g.rematch.vs);
        if (!other?.link || other.match || other.preview || g.match || g.preview)
          return notice(g, "Rival is busy.");
        g.rematch.want = true;
        if (other.rematch?.id === g.rematch.id && other.rematch.want) {
          launchFriendly(g, other);
          return;
        }
        notice(g, "Waiting for your rival to rematch.");
        if (other.match === undefined) {
          other.send({ t: "notice", line: `${s.name} wants a rematch.` });
        }
        return;
      }
      case "decline": {
        if (g.rematch?.id === msg.id) {
          const other = guests.get(g.rematch.vs);
          g.rematch = undefined;
          if (other?.rematch?.id === msg.id) other.rematch = undefined;
          return notice(g, "Rematch declined.");
        }
        return;
      }
      case "spectate": {
        if (g.match || g.preview) return notice(g, "Finish the current encounter first.");
        const target = guests.get(msg.id);
        const match = target?.match;
        if (!match?.second || match.wild) return notice(g, "No friendly duel to watch.");
        stopWatch(g);
        match.watchers ??= new Set();
        match.watchers.add(g.id);
        g.watching = match.id;
        g.watchSent = undefined;
        return notice(g, "Watching with delay. Moves stay hidden until both sides resolve.");
      }
      case "arena-enter":
      case "arena-team":
      case "arena-loadout":
      case "arena-trait":
      case "arena-train":
      case "arena-practice":
      case "arena-forfeit":
      case "arena-leave":
        return handleArena(g, msg);
    }
  }

  function advance(g: Guest, now: number) {
    if (g.match?.first === g) tickMatchClock(g.match, now);
    if (g.preview?.first === g && g.preview.deadline <= now)
      cancelLineup(g.preview, "Team preview timed out. No turn was played.");
    if (g.walkUntil >= now) {
      const wet = wetAt(g);
      const step = wet ? 2 : 4;
      const dest = collide
        ? slideAlongTrunks(scenery, g, g.direction.x * step, g.direction.y * step, WALKER_RADIUS)
        : { x: g.x + g.direction.x * step, y: g.y + g.direction.y * step };
      g.shore = wetAt(dest) && !g.swimming;
      if (!g.shore) {
        Object.assign(g, dest);
        if (wet && !wetAt(g)) g.swimming = false;
      }
      g.dirty = true;
    }
    for (const [key, until] of g.rested) {
      if (until <= now) { g.rested.delete(key); g.cell = ""; }
    }
    for (const [key, until] of g.gathered) {
      if (until <= now) g.gathered.delete(key);
    }
    const cell = `${Math.floor(g.x / 80)}:${Math.floor(g.y / 80)}`;
    const index = hostTimeIndex(now);
    if (cell !== g.cell || index !== g.timeIndex) {
      const rotated = g.timeIndex >= 0 && index !== g.timeIndex;
      g.cell = cell;
      g.timeIndex = index;
      g.wilds = pinBattleWild(g, map.survey(g, clampRoomLevel(g.save.level, roomSettings), index).filter(w => !g.rested.has(w.id)))
        .map(w => map.locate(w, now));
      g.nodes = forage.survey(g);
      if (rotated) notice(g, ROTATION_NOTICE);
      g.dirty = true;
      return true;
    }
    if (g.packPreview || wildsDue(g, now)) locateWilds(g, now);
    if (g.packPreview) {
      const lead = g.wilds.find(w => w.id === g.packPreview!.lead.id) ?? g.packPreview.lead;
      if (distance(g, lead) > REACH || g.rested.has(lead.id)
          || (lead.element === "AQ") !== wetAt(g)) {
        clearPackPreview(g);
        notice(g, "The pack preview closed. Meet still starts a solo hunt.");
      }
    }
    if (wildsDue(g, now)) g.dirty = true;
    return false;
  }

  let changed = false;
  let lastTickMs = 0;
  const clock = setInterval(() => {
    const started = performance.now();
    const now = Date.now();
    for (const g of [...guests.values()]) {
      if (!g.link) {
        if (g.goneUntil && now >= g.goneUntil) expire(g);
        continue;
      }
      if (now - g.lastHeard >= PRESENCE_TIMEOUT_MS) g.drop();
    }
    const seated = [...guests.values()].filter(g => g.save.team.length);
    const surveyed = new Set(seated.filter(g => advance(g, now)));
    for (const g of seated) reveal(g);
    const active = seated.filter(g => g.link);
    flushWatches(now);
    tickRankedQueue(now);
    if (!changed && !active.some(g => g.dirty)) {
      lastTickMs = performance.now() - started;
      return;
    }
    changed = false;
    const snapshots = active.map(explorerOf);
    const timeIndex = hostTimeIndex(now);
    // Broadcast to every standing guest when anyone moves so a peer who
    // crossed out of INTEREST_RADIUS disappears on this tick, not later.
    // Wilds and nodes stay optional: the client keeps the last snapshot
    // when those fields are omitted.
    for (const g of active) {
      const biome = map.biomeAt(g);
      const current = liveSave(g);
      if (!current.visited.includes(biome)) {
        const next = cloneSave(current);
        next.visited.push(biome);
        persist(g, next);
      }
      const players = nearbyExplorers(g, active, snapshots);
      const includeWilds = !!g.presenceFresh || surveyed.has(g) || wildsDue(g, now);
      const includeNodes = !!g.presenceFresh || surveyed.has(g) || !g.nodesSent;
      const key = presenceKey(players, active.length, biome, g.swimming, g.shore, timeIndex);
      if (!includeWilds && !includeNodes && g.lastPresence === key) {
        g.dirty = false;
        continue;
      }
      considerJobs(g);
      if (includeWilds) locateWilds(g, now);
      g.send({ t: "frame", players, guests: active.length, biome, swimming: g.swimming, shore: g.shore,
        timeIndex,
        wilds: includeWilds ? g.wilds.map(sightingOf) : undefined,
        nodes: includeNodes ? g.nodes : undefined });
      if (includeWilds) g.wildSentAt = g.wildSentAt === undefined ? now - wildPhaseMs(g.id) : now;
      if (includeNodes) g.nodesSent = true;
      g.presenceFresh = false;
      g.lastPresence = key;
      g.dirty = false;
    }
    lastTickMs = performance.now() - started;
  }, 50);
  clock.unref();

  function park(g: Guest) {
    stopWatch(g);
    parkRankedQueue(g);
    if (g.preview) cancelLineup(g.preview, "Trainer disconnected. No turn was played.");
    g.link = undefined;
    g.goneUntil = Date.now() + RESUME_GRACE_MS;
    g.walkUntil = 0;
    g.direction = { x: 0, y: 0 };
    g.send = () => {};
    g.drop = () => {};
    if (g.match) {
      pauseOnce(g.match);
      if (g.match.paused) describeMatch(g.match);
    }
    changed = true;
  }

  function expire(g: Guest) {
    if (!guests.has(g.id)) return;
    stopWatch(g);
    dropRankedQueue(g);
    codes.dropHost(g.id);
    g.rematch = undefined;
    if (g.preview) cancelLineup(g.preview, "Trainer disconnected. No turn was played.");
    if (g.match) finish(g.match, "Trainer disconnected. No points awarded.");
    g.arena = undefined;
    if (g.unsaved) persist(g, g.unsaved);
    else if (g.save.team.length && g.dirty) persist(g, cloneSave(g.save));
    guests.delete(g.id);
    g.link = undefined;
    g.send = () => {};
    g.drop = () => {};
    changed = true;
  }

  function attach(g: Guest, socket: Peer, send: Guest["send"], drop: () => void) {
    if (mods.isBanned(g.digest)) {
      expire(g);
      socket.close(4005, "This guest is banned from this host.");
      return;
    }
    g.link = socket;
    g.goneUntil = 0;
    g.send = send;
    g.drop = drop;
    g.lastHeard = Date.now();
    g.walkUntil = 0;
    g.dirty = true;
    g.presenceFresh = true;
    g.nodesSent = false;
    g.wildSentAt = undefined;
    g.lastPresence = undefined;
    reveal(g);
    send(readyPayload(g, g.choices.map(i => inspect(i, g.save.level))));
    offerModeration(g);
    if (g.saveFailed) g.send({ t: "retry", line: "Host could not save. Retry to keep your progress." });
    if (g.match) {
      resumeClock(g.match);
      describeMatch(g.match);
    } else if (g.preview) {
      describeLineup(g, g.preview);
    } else if (g.packPreview) {
      g.send({ t: "pack", preview: packPreviewOf(g, g.packPreview) });
    }
    if (g.arena) sendArena(g);
    else resumeRankedQueue(g);
  }

  function connect(socket: Peer) {
    let guest: Guest | undefined;
    const send = (event: ExpeditionEvent) => {
      if (socket.readyState !== 1) return;
      if (socket.bufferedAmount > 512_000) return socket.close(1013, "Slow connection");
      socket.send(JSON.stringify(event));
    };
    const leave = () => {
      if (!guest || guest.link !== socket) return;
      park(guest);
      guest = undefined;
    };
    const drop = () => {
      if (socket.readyState === 1) socket.close(4003, "Connection timed out.");
      leave();
    };
    socket.on("error", leave);
    socket.on("close", leave);
    let budget = 40, last = Date.now();
    socket.on("message", (data) => {
      const now = Date.now();
      budget = Math.min(40, budget + (now - last) / 50);
      last = now;
      if (data.length > EXPEDITION_LOADOUT_MESSAGE_BYTES || budget < 1) return socket.close(1008, "Message limit");
      budget--;
      let msg: Intent;
      try { msg = JSON.parse(data.toString()); } catch { return; }
      if (!msg || typeof msg !== "object") return;
      if (data.length > 1024 && msg.t !== "loadout" && !isArenaIntent(msg.t)) return socket.close(1008, "Message limit");
      if (guest) {
        if (guest.link !== socket) return;
        guest.lastHeard = now;
        receive(guest, msg);
        if (msg.t !== "walk" && msg.t !== "study" && msg.t !== "heartbeat" && msg.t !== "preview") changed = true;
        return;
      }
      if (msg.t !== "enter" || typeof msg.key !== "string" || !/^[0-9a-f]{64}$/.test(msg.key)) return;
      const digest = guestDigest(msg.key);
      if (mods.isBanned(digest)) return socket.close(4005, "This guest is banned from this host.");
      const file = resolvePlayFile(directory, digest);
      const existing = [...guests.values()].find(g => g.digest === digest);
      if (existing?.link) return socket.close(4001, "This guest is already playing in another tab.");
      if (existing) {
        if (existing.goneUntil && Date.now() >= existing.goneUntil) expire(existing);
        else {
          guest = existing;
          attach(existing, socket, send, drop);
          return;
        }
      }
      const occupant = [...guests.values()].find(g => g.file === file);
      if (occupant?.link) return socket.close(4001, "This account is already playing in another session.");
      if (occupant) {
        if (occupant.goneUntil && Date.now() >= occupant.goneUntil) expire(occupant);
        else return socket.close(4001, "This account is already playing in another session.");
      }
      if (guests.size >= limit) return socket.close(1013, "This world is full.");
      try {
        mkdirSync(directory, { recursive: true });
        const save = load(file);
        if (save.team.length && existsSync(file)) {
          try {
            const raw = JSON.parse(readFileSync(file, "utf8")) as { unlocks?: { priceRules?: string } };
            if (raw.unlocks?.priceRules && raw.unlocks.priceRules !== save.unlocks.priceRules) {
              writeAtomic(file, save, write);
            }
          } catch { /* keep the in-memory refund if the rewrite fails */ }
        }
        const id = randomUUID();
        const camp = map.camp(save.level);
        let spawn = camp;
        for (const dx of [0, -20, 20, -40, 40]) {
          const trial = { x: camp.x + dx, y: camp.y };
          if (map.biomeAt(trial) !== WATER && ![...guests.values()].some(g => distance(g, trial) < 16)
              && (!collide || !scenery.blocked(trial.x, trial.y, WALKER_RADIUS))) {
            spawn = trial;
            break;
          }
        }
        if (collide && scenery.blocked(spawn.x, spawn.y, WALKER_RADIUS)) {
          spawn = walkablePointNear(scenery, camp, point => map.biomeAt(point) !== WATER, WALKER_RADIUS) ?? spawn;
        }
        guest = { id, file, digest, save, send, ...spawn, direction: { x: 0, y: 0 },
          choices: save.team.length ? [] : starters(), walkUntil: 0, swimming: false, shore: false,
          cell: "", timeIndex: -1, wilds: [], nodes: [], gathered: new Map(), rested: new Map(), dirty: true, lastHeard: Date.now(), drop,
          link: socket, goneUntil: 0, write, granted: new Set(), saveFailed: false, world: seed };
        guests.set(id, guest);
        // WP0-G: first guest to connect claims room-host rights (D7).
        if (roomSettingsSetter === undefined) roomSettingsSetter = id;
        reveal(guest);
        send(readyPayload(guest, guest.choices.map(i => inspect(i, save.level))));
        offerModeration(guest);
      } catch {
        socket.close(1011, "Host could not load this expedition.");
      }
    });
  }

  function guestByDigest(digest: string) {
    return [...guests.values()].find(g => g.digest === digest);
  }
  function assertAccountIdle(digest: string) {
    const g = guestByDigest(digest);
    if (!g) return;
    if (g.match || g.preview) throw new AccountError(409, "Finish the current encounter before linking.");
    if (g.saveFailed) throw new AccountError(409, "Retry the failed save before linking.");
    if (g.unsaved) persist(g, g.unsaved);
    if (g.saveFailed) throw new AccountError(409, "Retry the failed save before linking.");
  }
  function adoptAccount(digest: string) {
    const g = guestByDigest(digest);
    if (!g) return;
    const file = resolvePlayFile(directory, digest);
    g.file = file;
    g.save = load(file);
    g.unsaved = undefined;
    g.saveFailed = false;
    if (g.save.team.length) g.choices = [];
    if (g.link) g.send({ t: "journal", journal: journal(g) });
  }
  function forgetGuest(digest: string) {
    const g = guestByDigest(digest);
    if (!g) return;
    g.forgotten = true;
    g.unsaved = undefined;
    g.dirty = false;
    g.saveFailed = false;
    stopWatch(g);
    dropRankedQueue(g);
    codes.dropHost(g.id);
    g.rematch = undefined;
    if (g.preview) cancelLineup(g.preview, "Trainer deleted this guest save. No turn was played.");
    if (g.match) finish(g.match, "Trainer deleted this guest save. No points awarded.");
    g.arena = undefined;
    const socket = g.link as Peer | undefined;
    g.link = undefined;
    g.send = () => {};
    g.drop = () => {};
    guests.delete(g.id);
    changed = true;
    if (socket?.readyState === 1) socket.close(4004, "This guest save was deleted.");
  }

  return {
    connect, stop: () => clearInterval(clock), lastTickMs: () => lastTickMs,
    assertAccountIdle, adoptAccount, forgetGuest, inspectRating, inspectSettlement,
  };
}

