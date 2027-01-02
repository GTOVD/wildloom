// F01 replay contract. Persist enough of a finished match to re-simulate it
// exactly. Guest bearer keys never belong in this store.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { RULESET_ID } from "@wildloom/protocol";
import { verifyTranscript, type FairnessTranscript } from "./fairness.js";
import {
  actionCustom, actionMove, actionSealFallback, actionTarget, applyReplacement, createBattle, parseAction,
  type Action, type ActionChoice, type BattleRules, type BattleState, type Creature, type CustomMoveMods, type SideState,
} from "./arcadeBattle.js";
import { resolveAssignedTurn, TRAITS, type TraitId } from "./traits.js";
import { resolveV2Turn } from "./v2Battle.js";
import type { Identity } from "./ecology.js";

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
  /** Server-resolved custom Slam/Blast/Brace/status scales. Omitted on beginner turns. */
  custom?: [CustomMoveMods | null, CustomMoveMods | null];
  sealFallback?: [CustomMoveMods | null, CustomMoveMods | null];
};

export type ReplaySide = {
  name: string;
  team: Creature[];
};

/** The live combat identity a side fought with. Replays record it so a
 * re-simulation rebuilds the same composed moves and passives. */
export type ReplayIdentity = Identity;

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
  /** Present when the match used live commit-reveal. */
  fairness?: FairnessTranscript;
  /** Wild hunt context recorded at resolve time (passive vs_wild/vs_trainer flags). */
  vsWild?: boolean;
  /** Per-creature live sidegrades. Omitted on untraited matches. */
  p1Traits?: (TraitId | null)[];
  p2Traits?: (TraitId | null)[];
  /** Per-creature combat identities. Omitted on legacy replays, which
   * re-simulate with empty identities. */
  p1Identities?: ReplayIdentity[];
  p2Identities?: ReplayIdentity[];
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

const TRAIT_IDS = new Set<string>(TRAITS.map(trait => trait.id));

const cloneTraits = (traits: readonly (TraitId | null)[] | undefined): (TraitId | null)[] | undefined =>
  traits ? traits.map(trait => trait) : undefined;

/** Keep only the identity fields a re-simulation needs; MoveInstance payloads
 * are opaque to the replay contract and pass through untouched. */
const cloneIdentities = (ids: readonly ReplayIdentity[] | undefined): ReplayIdentity[] | undefined =>
  ids?.map(id => ({
    seed: id.seed,
    element: id.element,
    ...(id.generation !== undefined ? { generation: id.generation } : {}),
    ...(id.speciesId !== undefined ? { speciesId: id.speciesId } : {}),
    ...(id.stage !== undefined ? { stage: id.stage } : {}),
    ...(id.secondary !== undefined ? { secondary: id.secondary } : {}),
    ...(id.composed ? { composed: id.composed } : {}),
    ...(Array.isArray(id.passives) ? { passives: [...id.passives] } : {}),
    // WP4: pillar loadout recorded so viewers/re-sim see the fighting shape.
    ...(id.loadoutV3
      ? {
          loadoutV3: {
            strike: [...id.loadoutV3.strike],
            guard: [...id.loadoutV3.guard],
            status: [...id.loadoutV3.status],
          },
        }
      : {}),
  }));

const traitsAssigned = (traits: readonly (TraitId | null)[] | undefined): boolean =>
  !!traits?.some(trait => trait !== null);

export function startReplay(
  id: string,
  state: BattleState,
  kind: "wild" | "duel",
  traits?: { p1?: readonly (TraitId | null)[]; p2?: readonly (TraitId | null)[] },
  identities?: { p1?: readonly ReplayIdentity[]; p2?: readonly ReplayIdentity[] },
): ReplayDraft {
  const p1Traits = cloneTraits(traits?.p1);
  const p2Traits = cloneTraits(traits?.p2);
  const p1Identities = cloneIdentities(identities?.p1);
  const p2Identities = cloneIdentities(identities?.p2);
  return {
    id,
    ruleset: RULESET_ID,
    seed: state.seed,
    rules: {
      statuses: state.rules.statuses !== false,
      ...(state.rules.channelGuards === "strict" ? { channelGuards: "strict" as const } : {}),
      ...(state.rules.absorbHeal ? { absorbHeal: true } : {}),
      ...(state.rules.p1AbsorbHeal ? { p1AbsorbHeal: true } : {}),
      ...(state.rules.p2AbsorbHeal ? { p2AbsorbHeal: true } : {}),
      ...(state.rules.p1AbsorbHeals ? { p1AbsorbHeals: state.rules.p1AbsorbHeals.map(flag => flag === true) } : {}),
      ...(state.rules.p2AbsorbHeals ? { p2AbsorbHeals: state.rules.p2AbsorbHeals.map(flag => flag === true) } : {}),
      ...(state.rules.statusThroughZero ? { statusThroughZero: true } : {}),
    },
    kind,
    timeoutDefault: TIMEOUT_DEFAULT,
    p1: cloneSide(state.p1),
    p2: cloneSide(state.p2),
    turns: [],
    hp: [hpFrame(state)],
    ...(traitsAssigned(p1Traits) || traitsAssigned(p2Traits) ? { p1Traits, p2Traits } : {}),
    ...(p1Identities?.length || p2Identities?.length ? { p1Identities, p2Identities } : {}),
    ...(kind === "wild" ? { vsWild: true } : {}),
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
    ...(draft.p1Traits ? { p1Traits: cloneTraits(draft.p1Traits) } : {}),
    ...(draft.p2Traits ? { p2Traits: cloneTraits(draft.p2Traits) } : {}),
    ...(draft.p1Identities ? { p1Identities: cloneIdentities(draft.p1Identities) } : {}),
    ...(draft.p2Identities ? { p2Identities: cloneIdentities(draft.p2Identities) } : {}),
    ...(draft.vsWild ? { vsWild: true } : {}),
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
    const parsed: CustomMoveMods = {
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
    if (item.statusFamily !== undefined && item.statusFamily !== null) {
      if (item.statusFamily !== "poison" && item.statusFamily !== "daze" && item.statusFamily !== "sap"
        && item.statusFamily !== "seal" && item.statusFamily !== "mend") invalid();
      parsed.statusFamily = item.statusFamily;
    }
    return parsed;
  };
  const modPair = (value: unknown): [CustomMoveMods | null, CustomMoveMods | null] => {
    if (!Array.isArray(value) || value.length !== 2) invalid();
    return [mods(value[0]), mods(value[1])];
  };
  if (unit.custom !== undefined) parsed.custom = modPair(unit.custom);
  if (unit.sealFallback !== undefined) parsed.sealFallback = modPair(unit.sealFallback);
  return parsed;
}

function stripFairnessHex(value: unknown): unknown {
  if (!value || typeof value !== "object") return value;
  const copy = JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
  const fairness = copy.fairness;
  if (!fairness || typeof fairness !== "object") return copy;
  const stripWindows = (windows: unknown) => {
    if (!Array.isArray(windows)) return;
    for (const turn of windows) {
      if (!turn || typeof turn !== "object") continue;
      for (const seat of ["p1", "p2"] as const) {
        const record = (turn as Record<string, unknown>)[seat];
        if (!record || typeof record !== "object") continue;
        const row = record as Record<string, unknown>;
        if (typeof row.commitment === "string") row.commitment = "";
        if (typeof row.nonce === "string") row.nonce = "";
      }
    }
  };
  stripWindows((fairness as { turns?: unknown }).turns);
  stripWindows((fairness as { sendIns?: unknown }).sendIns);
  return copy;
}

export function containsGuestSecret(text: string): boolean {
  try {
    return GUEST_KEY.test(JSON.stringify(stripFairnessHex(JSON.parse(text))));
  } catch {
    return GUEST_KEY.test(text);
  }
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
  const parseTraits = (rawTraits: unknown, size: number): (TraitId | null)[] | undefined => {
    if (rawTraits === undefined) return undefined;
    if (!Array.isArray(rawTraits) || rawTraits.length !== size) invalid();
    return rawTraits.map(entry => {
      if (entry === null) return null;
      if (typeof entry !== "string" || !TRAIT_IDS.has(entry)) invalid();
      return entry as TraitId;
    });
  };
  const parseAbsorbHeals = (rawFlags: unknown, size: number): boolean[] | undefined => {
    if (rawFlags === undefined) return undefined;
    if (!Array.isArray(rawFlags) || rawFlags.length !== size) invalid();
    return rawFlags.map(entry => {
      if (typeof entry !== "boolean") invalid();
      return entry;
    });
  };
  const parseIdentities = (rawIds: unknown, size: number): ReplayIdentity[] | undefined => {
    if (rawIds === undefined) return undefined;
    if (!Array.isArray(rawIds) || rawIds.length !== size) return undefined;
    const parsed: ReplayIdentity[] = [];
    for (const raw of rawIds) {
      if (!raw || typeof raw !== "object") return undefined;
      const id = raw as ReplayIdentity;
      if (!Number.isFinite(id.seed) || typeof id.element !== "string") return undefined;
      parsed.push({
        seed: id.seed,
        element: id.element,
        ...(id.generation !== undefined ? { generation: id.generation } : {}),
        ...(id.speciesId !== undefined ? { speciesId: id.speciesId } : {}),
        ...(id.stage !== undefined ? { stage: id.stage } : {}),
        ...(id.secondary !== undefined ? { secondary: id.secondary } : {}),
        ...(Array.isArray(id.composed) ? { composed: [...id.composed] } : {}),
        ...(Array.isArray(id.passives) ? { passives: [...id.passives] } : {}),
        // WP4: defensive parse — a malformed pillar shape is dropped, not fatal.
        ...(id.loadoutV3
          && Array.isArray(id.loadoutV3.strike)
          && Array.isArray(id.loadoutV3.guard)
          && Array.isArray(id.loadoutV3.status)
          ? {
              loadoutV3: {
                strike: [...id.loadoutV3.strike],
                guard: [...id.loadoutV3.guard],
                status: [...id.loadoutV3.status],
              },
            }
          : {}),
      });
    }
    return parsed.length ? parsed : undefined;
  };
  const p1Traits = parseTraits(value.p1Traits, p1.team.length);
  const p2Traits = parseTraits(value.p2Traits, p2.team.length);
  const p1Identities = parseIdentities(value.p1Identities, p1.team.length);
  const p2Identities = parseIdentities(value.p2Identities, p2.team.length);
  const p1AbsorbHeals = parseAbsorbHeals((value.rules as BattleRules).p1AbsorbHeals, p1.team.length);
  const p2AbsorbHeals = parseAbsorbHeals((value.rules as BattleRules).p2AbsorbHeals, p2.team.length);
  const replay: Replay = {
    version: REPLAY_VERSION,
    id: value.id as string,
    ruleset: value.ruleset as string,
    seed: value.seed as number,
    rules: {
      statuses: (value.rules as BattleRules).statuses,
      ...((value.rules as BattleRules).channelGuards === "strict" ? { channelGuards: "strict" as const } : {}),
      ...((value.rules as BattleRules).absorbHeal === true ? { absorbHeal: true } : {}),
      ...((value.rules as BattleRules).p1AbsorbHeal === true ? { p1AbsorbHeal: true } : {}),
      ...((value.rules as BattleRules).p2AbsorbHeal === true ? { p2AbsorbHeal: true } : {}),
      ...(p1AbsorbHeals ? { p1AbsorbHeals } : {}),
      ...(p2AbsorbHeals ? { p2AbsorbHeals } : {}),
      ...((value.rules as BattleRules).statusThroughZero === true ? { statusThroughZero: true } : {}),
    },
    kind: value.kind as Replay["kind"],
    timeoutDefault: TIMEOUT_DEFAULT,
    p1, p2, turns, hp,
    ...(p1Traits ? { p1Traits } : {}),
    ...(p2Traits ? { p2Traits } : {}),
    ...(p1Identities ? { p1Identities } : {}),
    ...(p2Identities ? { p2Identities } : {}),
    ...(value.vsWild === true ? { vsWild: true } : {}),
    terminal: { reason: terminal.reason, result: terminal.result },
  };
  if (value.fairness !== undefined) {
    const verified = verifyTranscript(value.fairness);
    if (!verified.ok) invalid();
    replay.fairness = verified.value;
  }
  return replay;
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

/** Host-only participant index. Digests never belong in the public replay JSON. */
const PARTICIPANT_DIGEST = /^[0-9a-f]{64}$/;

export function replayParticipantsDirectory(directory: string): string {
  return join(directory, "participants");
}

export function replayParticipantsPath(directory: string, id: string): string {
  if (!isSafeReplayId(id)) throw new Error("Invalid expedition replay id");
  return join(replayParticipantsDirectory(directory), `${id}.json`);
}

function removePath(file: string): boolean {
  let removed = false;
  for (const path of [file, `${file}.tmp`]) {
    if (!existsSync(path)) continue;
    unlinkSync(path);
    removed = true;
  }
  return removed;
}

export function writeReplayParticipants(directory: string, id: string, digests: readonly string[]): void {
  if (!isSafeReplayId(id)) throw new Error("Invalid expedition replay id");
  const unique = [...new Set(digests)];
  if (!unique.length || unique.length > 2 || unique.some(digest => !PARTICIPANT_DIGEST.test(digest))) {
    throw new Error("Invalid replay participants");
  }
  mkdirSync(replayParticipantsDirectory(directory), { recursive: true });
  const file = replayParticipantsPath(directory, id);
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify({ version: 1, id, digests: unique }), "utf8");
  renameSync(tmp, file);
}

export function readReplayParticipants(directory: string, id: string): string[] | undefined {
  if (!isSafeReplayId(id)) return undefined;
  const file = replayParticipantsPath(directory, id);
  if (!existsSync(file)) return undefined;
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as { id?: unknown; digests?: unknown };
    if (raw.id !== id || !Array.isArray(raw.digests)) return undefined;
    const digests = raw.digests.filter((digest): digest is string =>
      typeof digest === "string" && PARTICIPANT_DIGEST.test(digest));
    return digests.length ? [...new Set(digests)] : undefined;
  } catch {
    return undefined;
  }
}

export function removeReplayParticipants(directory: string, id: string): boolean {
  if (!isSafeReplayId(id)) return false;
  return removePath(replayParticipantsPath(directory, id));
}

/** Erase the public replay and its host-only participant sidecar. */
export function removeStoredReplay(directory: string, id: string): boolean {
  if (!isSafeReplayId(id)) return false;
  const removedReplay = removePath(join(directory, `${id}.json`));
  const removedIndex = removeReplayParticipants(directory, id);
  return removedReplay || removedIndex;
}

export function replayHasParticipant(directory: string, id: string, digest: string): boolean {
  if (!PARTICIPANT_DIGEST.test(digest)) return false;
  return readReplayParticipants(directory, id)?.includes(digest) === true;
}

/** Delete every indexed replay this digest played in. Unindexed legacy files stay. */
export function deleteReplaysForDigest(directory: string, digest: string): number {
  if (!PARTICIPANT_DIGEST.test(digest)) return 0;
  const folder = replayParticipantsDirectory(directory);
  if (!existsSync(folder)) return 0;
  let deleted = 0;
  for (const name of readdirSync(folder)) {
    if (!name.endsWith(".json")) continue;
    const id = name.slice(0, -".json".length);
    if (!replayHasParticipant(directory, id, digest)) continue;
    if (removeStoredReplay(directory, id)) deleted++;
  }
  return deleted;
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
  const identities = {
    p1: replay.p1Identities ?? [],
    p2: replay.p2Identities ?? [],
  };
  for (const turn of replay.turns) {
    const held = turn.replacements !== undefined;
    const p1Trait = replay.p1Traits?.[battle.p1.activeIndex] ?? null;
    const p2Trait = replay.p2Traits?.[battle.p2.activeIndex] ?? null;
    const a1 = choiceFromReplay(turn.actions[0], turn.targets?.[0], turn.custom?.[0], turn.sealFallback?.[0]);
    const a2 = choiceFromReplay(turn.actions[1], turn.targets?.[1], turn.custom?.[1], turn.sealFallback?.[1]);
    if (!p1Trait && !p2Trait) {
      // The live record path always resolves with autoReplace disabled and
      // sends replacements in through recordReplacement, so the re-simulation
      // has to hold the KO window open the same way.
      resolveV2Turn(battle, a1, a2, identities, "neutral_arena",
        { autoReplace: false, ...(replay.vsWild ? { vsWild: true } : {}) });
    } else {
      resolveAssignedTurn(battle, a1, a2, p1Trait, p2Trait, held ? { autoReplace: false } : undefined);
    }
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
