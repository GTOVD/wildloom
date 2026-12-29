import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  COLLECTION_SIZE, DUEL_BANK_MS, DUEL_WINDOW_MS, EXPEDITION_CUSTOM_MOVES_LIVE, EXPEDITION_LOADOUT_MESSAGE_BYTES,
  INTEREST_RADIUS, PARTY_SIZE, PRESENCE_TIMEOUT_MS, PREVIEW_MS, REACH, RESUME_GRACE_MS, RULESET_ID, TEAM_PREVIEW_SIZE, WATER, WILD_TURN_MS, species,
  resistancesOf,
  ExpeditionLoadoutError, acceptLoadoutIntent, companionLoadoutKey, defaultLoadoutMove,
  findLoadoutMove, liveActionForMove, liveMoveFromDraft, loadoutForCompanion, sealDefaultMove,
  timeoutDefaultAction, viewLoadout,
  type Companion, type Duel, type ExpeditionEvent, type Explorer, type Intent,
  type Journal, type Move, type PackPreview, type Point, type PreviewCandidate, type TeamPreview,
  isArenaIntent,
} from "@wildloom/protocol";
import {
  aiChooseAction, applyReplacement, createBattle, defaultReplacementIndex, legalSwitchTarget,
  needsReplacement, parseAction, parseActionChoice,
  previewOf, previewResponses, resolveTurn, sanitizeSide,
  type ActionChoice, type BattleState, type CustomMoveMods,
} from "./arcadeBattle.js";
import { matchup, pulseResponse } from "./arcadePhysics.js";
import {
  distance, ecology, freshSeed, inspect, materialize, starters, type Identity, type Wild,
} from "./ecology.js";
import { cloneSave, load, syncSaveProgress, writeAtomic, type Save, type SaveWriter } from "./save.js";
import {
  UnlockError, buyCosmetic, emptyUnlocks, grantCosmetic, grantWildWin, recordRespec,
  respecCost, respecTraining, unlockSidegrade,
} from "./unlocks.js";
import { TrainingError, applyTrainingEdit, viewTrainingLedger } from "./training.js";
import {
  claimAllowed, claimOversized, exploredTiles, markWorld, readClaim,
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
  finishReplay, recordReplacement, recordTurn, startReplay, writeReplay, type ReplayDraft,
} from "./replay.js";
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
import { TRAITS } from "./traits.js";
import {
  createInviteBook, delayedFrame, offerRematch, publicLast, publicWatchDuel, rematchOpen,
  watchKey, type RematchOffer, type WatchFrame,
} from "./invites.js";

type PackHold = { id: string; lead: Wild; members: Wild[] };
type LineupHold = {
  id: string; first: Guest; second: Guest; deadline: number;
  readyFirst: boolean; readySecond: boolean;
  seed: number; bring: number;
  firstSlots?: number[]; secondSlots?: number[];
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
  arena?: boolean;
  watchers?: Set<string>; watchLog?: WatchFrame[]; archive?: (match: Match) => void;
};
type Guest = Point & {
  id: string; file: string; digest: string; save: Save; choices: Identity[]; send: (event: ExpeditionEvent) => void;
  direction: Point; walkUntil: number; swimming: boolean; shore: boolean; cell: string;
  timeIndex: number; wilds: Wild[]; nodes: GatherNode[]; gathered: Map<string, number>;
  rested: Map<string, number>; dirty: boolean; lastHeard: number; drop: () => void;
  match?: Match; pending?: Move; pendingTarget?: number; pendingMoveId?: string; invite?: { from: string; until: number };
  packPreview?: PackHold; preview?: LineupHold;
  watching?: string; watchSent?: string; rematch?: RematchOffer;
  arena?: ArenaSession;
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
  if (match.second) {
    match.second.pending = undefined;
    match.second.pendingTarget = undefined;
    match.second.pendingMoveId = undefined;
  }
  match.replacing = false;
}
function tickReplaceClock(match: Match, now: number) {
  if (match.wild || match.arena) {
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
  if (match.wild || match.arena) {
    if (seatOverdue(match, 0, now)) resolve(match);
    return;
  }
  const expired = (seatOverdue(match, 0, now) && expireSeat(match, 0, now))
    || !!(match.second && seatOverdue(match, 1, now) && expireSeat(match, 1, now));
  const ready = (seat: 0 | 1) => !!(guestAt(match, seat)?.pending || match.timedOut[seat]);
  if (match.second && ready(0) && ready(1)) resolve(match);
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
const journal = (g: Guest): Journal => {
  const s = liveSave(g);
  const { name, level, xp, visited, seen, team } = s;
  return {
    name, level, xp, visited, seen, needed: needed(level), roster: team.map(i => inspect(i, level)),
    explored: exploredTiles(s.discovery ?? [], g.world),
    loadouts: team.map(unit => viewLoadout(loadoutForCompanion(s.loadouts, unit))),
    customMovesLive: EXPEDITION_CUSTOM_MOVES_LIVE,
    homestead: viewHomestead(readHomestead(s.homestead), Date.now()),
    training: viewTrainingLedger(s.training, team, level, respecCost(s.unlocks ?? emptyUnlocks())),
    satchel: satchelView(s.gathering),
    marks: (s.unlocks ?? emptyUnlocks()).marks,
    cosmetics: [...(s.unlocks ?? emptyUnlocks()).cosmetics],
    sidegrades: [...(s.unlocks ?? emptyUnlocks()).sidegrades],
    job: viewJobs(readJobs(s.jobs)),
  };
};
const liveSave = (g: Guest) => g.unsaved ?? g.save;
const persist = (g: Guest, next: Save = liveSave(g)): boolean => {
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

function describe(g: Guest, match: Match, result?: string, previewMove: Move = "strike") {
  const { state, second, first, lines, id, wild } = match;
  const left = g === first;
  const me = left ? state.p1 : state.p2, them = left ? state.p2 : state.p1;
  const duel: Duel = {
    id, turn: state.turn, rival: left ? second?.save.name ?? wild?.name ?? (match.arena ? "Open Arena" : "Wild") : first.save.name,
    wild: !!wild, waiting: !!g.pending || match.timedOut[left ? 0 : 1] || (!!match.replacing && !(needsReplacement(me) && !g.pending)), lines, result,
    arena: match.arena || undefined,
    mine: previewOf(me) as Companion[], theirs: previewOf(them) as Companion[],
    seconds: ceilSec(seatRemainingMs(match, left ? 0 : 1)),
    last: me.lastAction && them.lastAction ? [me.lastAction, them.lastAction] : [],
    paused: match.paused || undefined,
    ...(wild || !second ? {} : {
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
  // Forecast from public combat snapshots only. Guest.pending is never copied.
  if (!result && !state.over && !match.replacing) {
    duel.previewMove = previewMove;
    const loadout = loadoutForCompanion(
      g.save.loadouts,
      (left ? match.firstTeam : match.secondTeam)?.[me.activeIndex] ?? g.save.team[me.activeIndex],
    );
    const previewDraft = EXPEDITION_CUSTOM_MOVES_LIVE && loadout.preset === "custom"
      ? defaultLoadoutMove(loadout, previewMove)
      : undefined;
    duel.preview = previewResponses(sanitizeSide(me), sanitizeSide(them), previewMove, {
      statuses: state.rules.statuses !== false,
      turn: state.turn,
      ...(previewDraft ? {
        custom: liveMoveFromDraft(previewDraft) as CustomMoveMods,
        sealFallback: liveMoveFromDraft(sealDefaultMove(loadout, previewDraft.move_id)) as CustomMoveMods,
      } : {}),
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

function begin(
  first: Guest, opponent: Guest | Wild, seed: number, replayDir: string, pack?: Wild[],
  picked?: { first: Identity[]; second: Identity[] },
) {
  const second = "save" in opponent ? opponent : undefined;
  const wild = "element" in opponent ? opponent : undefined;
  const foes = pack?.length ? pack : wild ? [wild] : undefined;
  const team = (g: Guest) => g.save.team.slice(0, PARTY_SIZE)
    .map(i => materialize(i, second ? 5 : g.save.level));
  // Equal team sizes and levels in friendly duels, regardless of progression.
  const n = second ? Math.min(first.save.team.length, second.save.team.length) : PARTY_SIZE;
  const firstIds = picked?.first ?? first.save.team.slice(0, n);
  const secondIds = second ? (picked?.second ?? second.save.team.slice(0, n)) : undefined;
  const state = createBattle(seed, first.save.name,
    picked ? firstIds.map(i => materialize(i, 5)) : team(first).slice(0, n),
    second?.save.name ?? "Wild",
    second ? (picked ? secondIds!.map(i => materialize(i, 5)) : team(second).slice(0, n))
      : foes!.map(foe => materialize(foe, foe.level)));
  const id = randomUUID();
  const match: Match = {
    id, first, second, wild, pack: foes && foes.length > 1 ? foes : undefined,
    state, lines: [], deadline: Date.now() + (wild ? WILD_TURN_MS : DUEL_WINDOW_MS + DUEL_BANK_MS),
    pauseUsed: false, paused: false, pausedLeft: 0,
    turnStartedAt: Date.now(), pausedElapsed: 0,
    banks: [DUEL_BANK_MS, DUEL_BANK_MS], settled: [false, false], frozenLeft: [0, 0],
    timedOut: [false, false],
    replacing: false,
    replay: startReplay(id, state, wild ? "wild" : "duel"), replayDir,
    firstTeam: second ? firstIds : undefined, secondTeam: secondIds,
    watchers: second ? new Set() : undefined, watchLog: second ? [] : undefined,
  };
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

function beginArena(g: Guest, seed: number, replayDir: string) {
  if (!g.arena) return;
  const mine = arenaBattleTeam(g.arena);
  const theirs = arenaRivalCreatures(seed);
  const state = createBattle(seed, g.save.name, mine, "Open Arena", theirs);
  const id = randomUUID();
  const match: Match = {
    id, first: g, state, lines: [],
    deadline: Date.now() + WILD_TURN_MS,
    pauseUsed: false, paused: false, pausedLeft: 0,
    turnStartedAt: Date.now(), pausedElapsed: 0,
    banks: [0, 0], settled: [false, false], frozenLeft: [0, 0],
    timedOut: [false, false],
    replacing: false,
    replay: startReplay(id, state, "duel"), replayDir,
    arena: true,
  };
  g.walkUntil = 0;
  g.invite = undefined;
  g.packPreview = undefined;
  g.match = match;
  describe(g, match);
}

function finish(match: Match, cancellation?: string) {
  const { first, second, state, wild } = match;
  if (first.match !== match && second?.match !== match) return;
  if (match.replacing) {
    fillDefaultPicks(match);
    commitReplacements(match);
  }
  try {
    writeReplay(match.replayDir, finishReplay(
      match.replay,
      cancellation ?? (state.over ? "ko" : "ended"),
      state.result,
    ));
  } catch { /* keep the live result even if the replay store is unwritable */ }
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
    const won = state.result === (g === first ? "p1" : "p2");
    let result = cancellation ?? (won ? "Victory" : state.result === "draw" ? "Draw" : "Defeat");
    if (won && wild && !cancellation && !match.arena) {
      if (g.granted.has(match.id)) {
        result = g.payout?.line ?? result;
      } else {
        const s = cloneSave(liveSave(g));
        const gain = s.level < 100 ? 5 + wild.level * 2 : 0;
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
            s.team.push({ seed: wild.seed, element: wild.element });
            result += ` · ${wild.name} joined you!`;
          } else result += " · Collection full";
        }
        const recruited = !alreadyOwned && s.team.some(i => i.seed === wild.seed && i.element === wild.element);
        s.unlocks = grantWildWin(s.unlocks ?? emptyUnlocks(), match.id, wild, recruited);
        result += ` · +2 marks`;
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
  if (move === "setup") return "setup";
  const chosen = findLoadoutMove(loadout, moveId) ?? defaultLoadoutMove(loadout, move);
  if (!chosen || liveActionForMove(chosen.kind) !== move) return move;
  const custom = liveMoveFromDraft(chosen) as CustomMoveMods;
  const fallback = liveMoveFromDraft(sealDefaultMove(loadout, chosen.move_id)) as CustomMoveMods;
  return { move, custom, sealFallback: fallback };
}

function timeoutChoice(guest: Guest, match: Match): ActionChoice {
  const loadout = activeLoadout(guest, match);
  const move = timeoutDefaultAction(loadout);
  return customChoice(guest, match, move, undefined, defaultLoadoutMove(loadout, move)?.move_id);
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
  if (second) {
    second.pending = undefined;
    second.pendingTarget = undefined;
    second.pendingMoveId = undefined;
  }
  match.lines = resolveTurn(state, a, b, { autoReplace: false }).lines;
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
  id: g.id, x: g.x, y: g.y, name: g.save.name, level: g.save.level, busy: !!(g.match || g.preview),
});
/** Nearby list uses host coordinates only. Self is always included. */
const nearbyExplorers = (viewer: Guest, active: Guest[]) =>
  active.filter(other => other === viewer || distance(viewer, other) <= INTEREST_RADIUS).map(explorerOf);

export function createExpedition({
  seed = process.env.WORLD_SEED || "willow-reach",
  host = process.env.WORLD_NAME || "Willow Reach",
  directory = process.env.EXPEDITION_SAVES || "data/expedition",
  replayDirectory = process.env.EXPEDITION_REPLAYS || join(directory, "replays"),
  battleSeed = freshSeed,
  write,
  capacity = hostCapacity(process.env.EXPEDITION_CAPACITY, 32),
  trunkCollision,
}: {
  seed?: string; host?: string; directory?: string; replayDirectory?: string; battleSeed?: () => number;
  write?: SaveWriter; capacity?: number; trunkCollision?: boolean;
} = {}) {
  const map = ecology(seed);
  const forage = createGathering(seed);
  const scenery = createScenery(seed);
  const wetAt = (p: Point) => !drySurfaceAt(seed, Math.floor(p.x / 16), Math.floor(p.y / 16));
  const collide = trunkCollision ?? trunkCollisionFromEnv(process.env.EXPEDITION_TRUNK_COLLISION);
  const guests = new Map<string, Guest>();
  const limit = hostCapacity(String(capacity), 32);
  const codes = createInviteBook();
  const lingering = new Map<string, { log: WatchFrame[]; watchers: Set<string>; closedAt: number }>();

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
    const marked = markWorld(current.discovery ?? [], seed, g.x, g.y);
    if (!marked.changed) return;
    current.discovery = marked.book;
    g.dirty = true;
  }

  function refreshWilds(g: Guest, now: number) {
    const index = hostTimeIndex(now);
    g.timeIndex = index;
    g.wilds = pinBattleWild(g, map.survey(g, liveSave(g).level, index).filter(w => !g.rested.has(w.id)))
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
    if ((wild.element === "Tide") !== wetAt(g)) {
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
      const spec = TRAITS.find(trait => trait.family === unit.element && unlocked.includes(trait.id));
      return {
        ...inspect(unit, 5),
        resistance: resistancesOf(unit.element),
        loadout: viewLoadout(loadoutForCompanion(s.loadouts, unit)),
        ...(spec ? { trait: { id: spec.id, name: spec.name, benefit: spec.benefit, drawback: spec.drawback } } : {}),
      };
    });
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
      rival: left ? hold.second.save.name : hold.first.save.name,
      mine: previewCards(left ? hold.first : hold.second),
      theirs: previewCards(left ? hold.second : hold.first),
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
    describeLineup(hold.second, hold, result);
  }
  function cancelLineup(hold: LineupHold, reason: string) {
    if (hold.first.preview !== hold && hold.second.preview !== hold) return;
    describeLineupBoth(hold, reason);
    hold.first.preview = undefined;
    hold.second.preview = undefined;
    hold.first.dirty = true;
    hold.second.dirty = true;
  }
  function finishLineup(hold: LineupHold) {
    if (!hold.firstSlots || !hold.secondSlots) return;
    describeLineupBoth(hold);
    const firstIds = hold.firstSlots.map(i => previewPool(hold.first)[i]!);
    const secondIds = hold.secondSlots.map(i => previewPool(hold.second)[i]!);
    hold.first.preview = undefined;
    hold.second.preview = undefined;
    const started = begin(hold.first, hold.second, hold.seed, replayDirectory, undefined, { first: firstIds, second: secondIds });
    if (started?.second) started.archive = lingerWatch;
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
        return beginArena(g, battleSeed(), replayDirectory);
      }
      sendArena(g);
    } catch (err) {
      const line = err instanceof ArenaError || err instanceof ExpeditionLoadoutError
        ? err.message : "Open Arena rejected that change.";
      notice(g, line);
    }
  }

  function receive(g: Guest, msg: Intent) {
    if (msg.t === "retry") return retrySave(g);
    if (msg.t === "discover") return considerClaim(g, msg);
    const s = liveSave(g);
    if (!g.save.team.length) {
      if (msg.t === "roll") {
        g.choices = starters();
        g.send({ t: "ready", seed, host, id: g.id, journal: journal(g), options: g.choices.map(i => inspect(i, s.level)), timeIndex: hostTimeIndex() });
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
    if (g.watching && (msg.t === "act" || msg.t === "preview" || msg.t === "flee" || msg.t === "lock")) return;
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
        describe(g, m, undefined, parseAction(msg.move) ?? "strike");
        return;
      }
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
      if (EXPEDITION_CUSTOM_MOVES_LIVE && loadout.preset === "custom" && (move === "strike" || move === "guard")) {
        const requested = typeof msg.move_id === "string" ? msg.move_id : undefined;
        const chosen = requested
          ? findLoadoutMove(loadout, requested)
          : defaultLoadoutMove(loadout, move);
        if (!chosen || liveActionForMove(chosen.kind) !== move) return;
        moveId = chosen.move_id;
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
        return begin(g, wild, battleSeed(), replayDirectory);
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
        return begin(g, lead, battleSeed(), replayDirectory, members);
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
        else delete next.loadouts[companionLoadoutKey(unit)];
        persist(g, next);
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
        if (!Number.isInteger(msg.index) || !s.team[msg.index]) return notice(g, "Choose a companion to train.");
        try {
          const next = cloneSave(s);
          next.training = applyTrainingEdit(next.training, next.team, next.level, msg);
          if (msg.op === "respec") {
            next.unlocks = recordRespec(next.unlocks ?? emptyUnlocks(), next.team[msg.index]!);
          }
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
      case "respec": {
        if (!Number.isInteger(msg.index) || !s.team[msg.index]) return notice(g, "Choose a companion to respec.");
        try {
          const next = cloneSave(s);
          const applied = respecTraining(next.unlocks ?? emptyUnlocks(), next.training, next.team[msg.index]!, next.level);
          next.unlocks = applied.unlocks;
          next.training = applied.training;
          persist(g, next);
        } catch (err) {
          notice(g, err instanceof UnlockError ? err.message : "Respec rejected.");
        }
        return;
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
      g.wilds = pinBattleWild(g, map.survey(g, g.save.level, index).filter(w => !g.rested.has(w.id)))
        .map(w => map.locate(w, now));
      g.nodes = forage.survey(g);
      if (rotated) notice(g, ROTATION_NOTICE);
      g.dirty = true;
      return true;
    }
    let moved = false;
    g.wilds = g.wilds.map(w => {
      const next = map.locate(w, now);
      if (next.x !== w.x || next.y !== w.y) moved = true;
      return next;
    });
    if (g.packPreview) {
      const lead = g.wilds.find(w => w.id === g.packPreview!.lead.id) ?? g.packPreview.lead;
      if (distance(g, lead) > REACH || g.rested.has(lead.id)
          || (lead.element === "Tide") !== wetAt(g)) {
        clearPackPreview(g);
        notice(g, "The pack preview closed. Meet still starts a solo hunt.");
      }
    }
    if (moved) {
      g.dirty = true;
      return true;
    }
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
    if (!changed && !active.some(g => g.dirty)) {
      lastTickMs = performance.now() - started;
      return;
    }
    changed = false;
    // Broadcast to every standing guest when anyone moves so a peer who
    // crossed out of INTEREST_RADIUS disappears on this tick, not later.
    for (const g of active) {
      const biome = map.biomeAt(g);
      const current = liveSave(g);
      if (!current.visited.includes(biome)) {
        const next = cloneSave(current);
        next.visited.push(biome);
        persist(g, next);
      }
      considerJobs(g);
      g.send({ t: "frame", players: nearbyExplorers(g, active), guests: active.length, biome, swimming: g.swimming, shore: g.shore,
        timeIndex: hostTimeIndex(now),
        wilds: surveyed.has(g) ? g.wilds.map(({ seed: _, ...w }) => w) : undefined,
        nodes: surveyed.has(g) ? g.nodes : undefined });
      g.dirty = false;
    }
    lastTickMs = performance.now() - started;
  }, 50);
  clock.unref();

  function park(g: Guest) {
    stopWatch(g);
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
    codes.dropHost(g.id);
    g.rematch = undefined;
    if (g.preview) cancelLineup(g.preview, "Trainer disconnected. No turn was played.");
    if (g.match) finish(g.match, "Trainer disconnected. No points awarded.");
    g.arena = undefined;
    if (g.unsaved) persist(g, g.unsaved);
    else if (g.save.team.length && g.dirty) persist(g, cloneSave(g.save));
    guests.delete(g.id);
    changed = true;
  }

  function attach(g: Guest, socket: Peer, send: Guest["send"], drop: () => void) {
    g.link = socket;
    g.goneUntil = 0;
    g.send = send;
    g.drop = drop;
    g.lastHeard = Date.now();
    g.walkUntil = 0;
    g.dirty = true;
    reveal(g);
    send({ t: "ready", seed, host, id: g.id, journal: journal(g), options: g.choices.map(i => inspect(i, g.save.level)), timeIndex: hostTimeIndex() });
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
        reveal(guest);
        send({ t: "ready", seed, host, id, journal: journal(guest), options: guest.choices.map(i => inspect(i, save.level)), timeIndex: hostTimeIndex() });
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

  return { connect, stop: () => clearInterval(clock), lastTickMs: () => lastTickMs, assertAccountIdle, adoptAccount };
}
