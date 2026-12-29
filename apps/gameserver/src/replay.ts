// F01 replay contract. Persist enough of a finished match to re-simulate it
// exactly. Guest bearer keys never belong in this store.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { RULESET_ID } from "@wildloom/protocol";
import {
  actionCustom, actionMove, actionSealFallback, actionTarget, applyReplacement, createBattle, parseAction, resolveTurn,
  type Action, type ActionChoice, type BattleRules, type BattleState, type Creature, type CustomMoveMods, type SideState,
} from "./arcadeBattle.js";

export const REPLAY_VERSION = 1;
export const TIMEOUT_DEFAULT: Action = "strike";

export type ReplayWriter = (file: string, data: string) => void;

export type HpFrame = { p1: number[]; p2: number[] };

export type ReplayTurn = {
  actions: [Action, Action];
  defaults: [boolean, boolean];
  /** Bench index for a directed Switch. Omitted or null keeps next-living default. */
  targets?: [number | null, number | null];
  /** KO send-in index. Omitted means resolveTurn auto-replaced; null means that side did not send in. */
  replacements?: [number | null, number | null];
  /** Server-resolved custom Slam/Blast/Brace scales. Omitted on beginner turns. */
  custom?: [CustomMoveMods | null, CustomMoveMods | null];
  sealFallback?: [CustomMoveMods | null, CustomMoveMods | null];
};

export type ReplaySide = {
  name: string;
  team: Creature[];
};

export type ReplayDraft = {
  id: string;
  ruleset: string;
  seed: number;
  rules: BattleRules;
  kind: "wild" | "duel";
  timeoutDefault: Action;
  p1: ReplaySide;
  p2: ReplaySide;
  turns: ReplayTurn[];
  hp: HpFrame[];
};

export type Replay = ReplayDraft & {
  version: typeof REPLAY_VERSION;
  terminal: {
    reason: string;
    result: "p1" | "p2" | "draw" | null;
  };
};

const GUEST_KEY = /[0-9a-f]{64}/i;
const FORBIDDEN_FIELDS = ["key", "guestKey", "guest", "file", "digest", "token", "bearer"];

function invalid(): never {
  throw new Error("Invalid expedition replay");
}

export function cloneCreature(creature: Creature): Creature {
  return {
    name: creature.name,
    element: creature.element,
    level: creature.level,
    hp: creature.hp,
    maxHp: creature.maxHp,
    atk: creature.atk,
    def: creature.def,
    spAtk: creature.spAtk,
    spDef: creature.spDef,
    talents: { ...creature.talents },
    guardType: creature.guardType,
    statusFamily: creature.statusFamily,
    statuses: creature.statuses.map(status => ({ ...status })),
    variant: creature.variant,
  };
}

const cloneTeam = (team: readonly Creature[]): Creature[] => team.map(cloneCreature);

const cloneSide = (side: SideState): ReplaySide => ({
  name: side.name,
  team: cloneTeam(side.team),
});

export function hpFrame(state: BattleState): HpFrame {
  return {
    p1: state.p1.team.map(creature => creature.hp),
    p2: state.p2.team.map(creature => creature.hp),
  };
}

export function startReplay(id: string, state: BattleState, kind: "wild" | "duel"): ReplayDraft {
  return {
    id,
    ruleset: RULESET_ID,
    seed: state.seed,
    rules: {
      statuses: state.rules.statuses !== false,
      ...(state.rules.channelGuards === "strict" ? { channelGuards: "strict" as const } : {}),
      ...(state.rules.absorbHeal ? { absorbHeal: true } : {}),
      ...(state.rules.statusThroughZero ? { statusThroughZero: true } : {}),
    },
    kind,
    timeoutDefault: TIMEOUT_DEFAULT,
    p1: cloneSide(state.p1),
    p2: cloneSide(state.p2),
    turns: [],
    hp: [hpFrame(state)],
  };
}

const replayTargets = (actions: [ActionChoice, ActionChoice]): [number | null, number | null] | undefined => {
  const left = actionTarget(actions[0]);
  const right = actionTarget(actions[1]);
  if (left === undefined && right === undefined) return undefined;
  return [left ?? null, right ?? null];
};

const choiceFromReplay = (
  move: Action,
  target: number | null | undefined,
  custom?: CustomMoveMods | null,
  sealFallback?: CustomMoveMods | null,
): ActionChoice => {
  if (move === "switch" && target !== undefined && target !== null) return { move, target };
  if (!custom && !sealFallback) return move;
  return {
    move,
    ...(custom ? { custom } : {}),
    ...(sealFallback ? { sealFallback } : {}),
  };
};

const replayCustom = (actions: [ActionChoice, ActionChoice]): [CustomMoveMods | null, CustomMoveMods | null] | undefined => {
  const left = actionCustom(actions[0]) ?? null;
  const right = actionCustom(actions[1]) ?? null;
  if (!left && !right) return undefined;
  return [left, right];
};

const replaySeal = (actions: [ActionChoice, ActionChoice]): [CustomMoveMods | null, CustomMoveMods | null] | undefined => {
  const left = actionSealFallback(actions[0]) ?? null;
  const right = actionSealFallback(actions[1]) ?? null;
  if (!left && !right) return undefined;
  return [left, right];
};

export function recordTurn(
  draft: ReplayDraft,
  state: BattleState,
  actions: [ActionChoice, ActionChoice],
  defaults: [boolean, boolean],
): void {
  const targets = replayTargets(actions);
  const custom = replayCustom(actions);
  const sealFallback = replaySeal(actions);
  draft.turns.push({
    actions: [actionMove(actions[0]), actionMove(actions[1])],
    defaults: [defaults[0], defaults[1]],
    ...(targets ? { targets } : {}),
    ...(custom ? { custom } : {}),
    ...(sealFallback ? { sealFallback } : {}),
  });
  draft.hp.push(hpFrame(state));
}

export function recordReplacement(draft: ReplayDraft, side: 0 | 1, index: number): void {
  const turn = draft.turns.at(-1);
  if (!turn) return;
  const pair = turn.replacements ?? [null, null];
  pair[side] = index;
  turn.replacements = pair;
}

export function finishReplay(
  draft: ReplayDraft,
  reason: string,
  result: BattleState["result"],
): Replay {
  return {
    version: REPLAY_VERSION,
    ...draft,
    p1: { name: draft.p1.name, team: cloneTeam(draft.p1.team) },
    p2: { name: draft.p2.name, team: cloneTeam(draft.p2.team) },
    turns: draft.turns.map(turn => ({
      actions: [turn.actions[0], turn.actions[1]],
      defaults: [turn.defaults[0], turn.defaults[1]],
      ...(turn.targets ? { targets: [turn.targets[0], turn.targets[1]] as [number | null, number | null] } : {}),
      ...(turn.replacements ? { replacements: [turn.replacements[0], turn.replacements[1]] as [number | null, number | null] } : {}),
      ...(turn.custom ? { custom: [turn.custom[0], turn.custom[1]] as [CustomMoveMods | null, CustomMoveMods | null] } : {}),
      ...(turn.sealFallback ? { sealFallback: [turn.sealFallback[0], turn.sealFallback[1]] as [CustomMoveMods | null, CustomMoveMods | null] } : {}),
    })),
    hp: draft.hp.map(frame => ({ p1: [...frame.p1], p2: [...frame.p2] })),
    terminal: { reason, result },
  };
}

function creature(value: unknown): Creature {
  if (!value || typeof value !== "object") invalid();
  const unit = value as Creature;
  if (typeof unit.name !== "string" || typeof unit.element !== "string" ||
      !Number.isFinite(unit.level) || !Number.isFinite(unit.hp) || !Number.isFinite(unit.maxHp) ||
      !Number.isFinite(unit.atk) || !Number.isFinite(unit.def) ||
      !Number.isFinite(unit.spAtk) || !Number.isFinite(unit.spDef) ||
      !unit.talents || typeof unit.talents !== "object" ||
      typeof unit.guardType !== "string" || typeof unit.statusFamily !== "string" ||
      !Array.isArray(unit.statuses)) invalid();
  return cloneCreature(unit);
}

function side(value: unknown): ReplaySide {
  if (!value || typeof value !== "object") invalid();
  const unit = value as ReplaySide;
  if (typeof unit.name !== "string" || !Array.isArray(unit.team) || !unit.team.length) invalid();
  return { name: unit.name, team: unit.team.map(creature) };
}

function frame(value: unknown, p1: number, p2: number): HpFrame {
  if (!value || typeof value !== "object") invalid();
  const unit = value as HpFrame;
  if (!Array.isArray(unit.p1) || !Array.isArray(unit.p2) ||
      unit.p1.length !== p1 || unit.p2.length !== p2 ||
      !unit.p1.every(Number.isFinite) || !unit.p2.every(Number.isFinite)) invalid();
  return { p1: [...unit.p1], p2: [...unit.p2] };
}

function turn(value: unknown): ReplayTurn {
  if (!value || typeof value !== "object") invalid();
  const unit = value as ReplayTurn;
  if (!Array.isArray(unit.actions) || unit.actions.length !== 2 ||
      !Array.isArray(unit.defaults) || unit.defaults.length !== 2) invalid();
  const a = parseAction(unit.actions[0]);
  const b = parseAction(unit.actions[1]);
  if (!a || !b || typeof unit.defaults[0] !== "boolean" || typeof unit.defaults[1] !== "boolean") invalid();
  const slot = (value: unknown): number | null => {
    if (value === null) return null;
    if (!Number.isInteger(value)) invalid();
    return value as number;
  };
  const pair = (value: unknown): [number | null, number | null] => {
    if (!Array.isArray(value) || value.length !== 2) invalid();
    return [slot(value[0]), slot(value[1])];
  };
  const parsed: ReplayTurn = { actions: [a, b], defaults: [unit.defaults[0], unit.defaults[1]] };
  if (unit.targets !== undefined) parsed.targets = pair(unit.targets);
  if (unit.replacements !== undefined) parsed.replacements = pair(unit.replacements);
  const mods = (value: unknown): CustomMoveMods | null => {
    if (value === null) return null;
    if (!value || typeof value !== "object") invalid();
    const item = value as CustomMoveMods;
    if (typeof item.move_id !== "string" || typeof item.title !== "string") invalid();
    const live = parseAction(item.liveAction);
    if (!live || (item.channel !== null && item.channel !== "physical" && item.channel !== "elemental")) invalid();
    if (![item.strikeScale, item.pierce, item.powerRatio, item.hit, item.guardScale].every(Number.isFinite)) invalid();
    return {
      move_id: item.move_id,
      title: item.title,
      liveAction: live,
      channel: item.channel,
      strikeScale: item.strikeScale,
      pierce: item.pierce,
      powerRatio: item.powerRatio,
      hit: item.hit,
      guardScale: item.guardScale,
    };
  };
  const modPair = (value: unknown): [CustomMoveMods | null, CustomMoveMods | null] => {
    if (!Array.isArray(value) || value.length !== 2) invalid();
    return [mods(value[0]), mods(value[1])];
  };
  if (unit.custom !== undefined) parsed.custom = modPair(unit.custom);
  if (unit.sealFallback !== undefined) parsed.sealFallback = modPair(unit.sealFallback);
  return parsed;
}

export function containsGuestSecret(text: string): boolean {
  return GUEST_KEY.test(text);
}

function rejectSecrets(raw: Record<string, unknown>, json: string): void {
  if (containsGuestSecret(json)) throw new Error("Replay contains a guest key");
  for (const field of FORBIDDEN_FIELDS) {
    if (Object.hasOwn(raw, field)) throw new Error("Replay contains a guest key");
  }
}

export function validateReplay(raw: unknown): Replay {
  if (!raw || typeof raw !== "object") invalid();
  const value = raw as Record<string, unknown>;
  rejectSecrets(value, JSON.stringify(value));
  if (value.version !== REPLAY_VERSION) {
    if (typeof value.version === "number" && value.version > REPLAY_VERSION) {
      throw new Error("Unsupported expedition replay version");
    }
    invalid();
  }
  if (typeof value.id !== "string" || !value.id ||
      typeof value.ruleset !== "string" || !value.ruleset ||
      !Number.isInteger(value.seed) ||
      (value.kind !== "wild" && value.kind !== "duel") ||
      parseAction(value.timeoutDefault) !== TIMEOUT_DEFAULT ||
      !value.rules || typeof value.rules !== "object" ||
      typeof (value.rules as BattleRules).statuses !== "boolean" ||
      !Array.isArray(value.turns) || !Array.isArray(value.hp) ||
      !value.terminal || typeof value.terminal !== "object") invalid();
  const p1 = side(value.p1);
  const p2 = side(value.p2);
  const turns = (value.turns as unknown[]).map(turn);
  if ((value.hp as unknown[]).length !== turns.length + 1) invalid();
  const hp = (value.hp as unknown[]).map(item => frame(item, p1.team.length, p2.team.length));
  const terminal = value.terminal as Replay["terminal"];
  if (typeof terminal.reason !== "string" || !terminal.reason ||
      !(terminal.result === "p1" || terminal.result === "p2" || terminal.result === "draw" || terminal.result === null)) {
    invalid();
  }
  return {
    version: REPLAY_VERSION,
    id: value.id as string,
    ruleset: value.ruleset as string,
    seed: value.seed as number,
    rules: {
      statuses: (value.rules as BattleRules).statuses,
      ...((value.rules as BattleRules).channelGuards === "strict" ? { channelGuards: "strict" as const } : {}),
      ...((value.rules as BattleRules).absorbHeal === true ? { absorbHeal: true } : {}),
      ...((value.rules as BattleRules).statusThroughZero === true ? { statusThroughZero: true } : {}),
    },
    kind: value.kind as Replay["kind"],
    timeoutDefault: TIMEOUT_DEFAULT,
    p1, p2, turns, hp,
    terminal: { reason: terminal.reason, result: terminal.result },
  };
}

export function serializeReplay(replay: Replay): string {
  const clean = validateReplay(replay);
  const json = JSON.stringify(clean);
  if (containsGuestSecret(json)) throw new Error("Replay contains a guest key");
  return json;
}

export const defaultReplayWrite: ReplayWriter = (file, data) => {
  writeFileSync(file, data, "utf8");
};

export function writeReplay(directory: string, replay: Replay, write: ReplayWriter = defaultReplayWrite): string {
  mkdirSync(directory, { recursive: true });
  const file = join(directory, `${replay.id}.json`);
  const tmp = `${file}.tmp`;
  write(tmp, serializeReplay(replay));
  renameSync(tmp, file);
  return file;
}

export function loadReplay(file: string): Replay {
  if (!existsSync(file)) throw new Error("Missing expedition replay");
  return validateReplay(JSON.parse(readFileSync(file, "utf8")));
}

export function listReplays(directory: string): string[] {
  if (!existsSync(directory)) return [];
  return readdirSync(directory).filter(name => name.endsWith(".json")).map(name => join(directory, name));
}

/** Replay ids are filenames. Reject anything that could escape the store. */
const SAFE_REPLAY_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;

export function isSafeReplayId(id: string): boolean {
  return SAFE_REPLAY_ID.test(id) && !id.includes("..");
}

export function configuredReplayDirectory(
  saves = process.env.EXPEDITION_SAVES || "data/expedition",
  replays = process.env.EXPEDITION_REPLAYS,
): string {
  return replays?.trim() || join(saves, "replays");
}

/** Load a stored replay for the public read-only viewer. Never returns guest keys. */
export function readPublicReplay(directory: string, id: string): Replay {
  if (!isSafeReplayId(id)) throw new Error("Invalid expedition replay id");
  const replay = loadReplay(join(directory, `${id}.json`));
  if (replay.id !== id) throw new Error("Invalid expedition replay");
  serializeReplay(replay);
  return replay;
}

export function resimulate(replay: Replay): { battle: BattleState; hp: HpFrame[] } {
  if (replay.ruleset !== RULESET_ID) {
    throw new Error(`Unsupported replay ruleset ${replay.ruleset}`);
  }
  const battle = createBattle(
    replay.seed,
    replay.p1.name,
    cloneTeam(replay.p1.team),
    replay.p2.name,
    cloneTeam(replay.p2.team),
    replay.rules,
  );
  const hp = [hpFrame(battle)];
  for (const turn of replay.turns) {
    const held = turn.replacements !== undefined;
    resolveTurn(
      battle,
      choiceFromReplay(turn.actions[0], turn.targets?.[0], turn.custom?.[0], turn.sealFallback?.[0]),
      choiceFromReplay(turn.actions[1], turn.targets?.[1], turn.custom?.[1], turn.sealFallback?.[1]),
      held ? { autoReplace: false } : undefined,
    );
    if (held) {
      if (turn.replacements![0] !== null) applyReplacement(battle.p1, turn.replacements![0]);
      if (turn.replacements![1] !== null) applyReplacement(battle.p2, turn.replacements![1]);
    }
    hp.push(hpFrame(battle));
  }
  return { battle, hp };
}

export function compareHp(recorded: readonly HpFrame[], simulated: readonly HpFrame[]): void {
  if (recorded.length !== simulated.length) {
    throw new Error(`HP frame count ${simulated.length} != ${recorded.length}`);
  }
  for (let i = 0; i < recorded.length; i++) {
    const want = recorded[i]!;
    const got = simulated[i]!;
    if (want.p1.length !== got.p1.length || want.p2.length !== got.p2.length) {
      throw new Error(`HP roster size mismatch at frame ${i}`);
    }
    for (let n = 0; n < want.p1.length; n++) {
      if (want.p1[n] !== got.p1[n]) {
        throw new Error(`p1 HP mismatch at frame ${i} slot ${n}: ${got.p1[n]} != ${want.p1[n]}`);
      }
    }
    for (let n = 0; n < want.p2.length; n++) {
      if (want.p2[n] !== got.p2[n]) {
        throw new Error(`p2 HP mismatch at frame ${i} slot ${n}: ${got.p2[n]} != ${want.p2[n]}`);
      }
    }
  }
}

export function verifyReplay(replay: Replay): BattleState {
  const simulated = resimulate(replay);
  compareHp(replay.hp, simulated.hp);
  if (replay.terminal.result !== null && simulated.battle.result !== replay.terminal.result) {
    throw new Error(`Replay result ${simulated.battle.result} != ${replay.terminal.result}`);
  }
  return simulated.battle;
}
