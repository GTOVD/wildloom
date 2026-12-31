// Server-authoritative arcade engine. Replay with the same initial teams,
// ruleset and action log. See docs/ARCADE-MATH.md for formulas and timing.
import type { PassiveRuntime } from "@wildloom/combat";
import { matchup, pulseResponse } from "./arcadePhysics.js";

export const ELEMENTS = [
  "TH", "CY", "AQ", "GA", "MI", "FL", "AE", "LU", "VO", "SO", "CR", "PL",
] as const;
export type Element = (typeof ELEMENTS)[number];

export const typeMultiplier = (att: Element, def: Element): number => matchup(att, def).multiplier;

// Engine invariants (non-empty teams, in-range activeIndex, fixed-size charts)
// make indexed reads safe; `at` documents that once instead of sprinkling
// non-null assertions. Falls back to index 0 if a read ever misses.
const at = <T>(arr: readonly T[], i: number): T => arr[i] ?? (arr[0] as T);

// --- §4.6 status families ---------------------------------------------------
export type StatusKind = "poison" | "daze" | "sap" | "seal" | "mend";

// Element -> status family carried by that element's strikes.
export const STATUS_FAMILY: Record<Element, StatusKind> = {
  TH: "poison", PL: "poison", CR: "poison",
  GA: "daze", AE: "daze", SO: "daze",
  AQ: "sap", FL: "sap",
  VO: "seal", LU: "seal",
  CY: "mend", MI: "mend",
};

// Affinities that resist each status family (R term in S/(S+R+W)).
const FAMILY_RESIST: Record<StatusKind, Element[]> = {
  poison: ["MI", "CY"],
  daze: ["LU", "GA"],
  sap: ["TH", "PL"],
  seal: ["FL", "AE"],
  mend: ["VO", "AQ"],
};

export const statusResistance = (kind: StatusKind, el: Element): boolean =>
  FAMILY_RESIST[kind].includes(el);

// --- tuned constants (§4.5, §4.7, §4.9) -------------------------------------
export const STRIKE_VALUE = 26;   // percent of attacker's level-reference HP
export const GUARD_VALUE = 38;    // percent of defender's level-reference HP
export const AFFINITY = 1.15;     // same-element move bonus
export const COUNTER_R = 1;       // counter ratio when G > A
export const BOOST_STEP = 0.12;   // +12% per Setup stage, no cap
export const STATUS_S = 7;        // status strength
export const STATUS_R = 8;        // either resistance or Ward is sufficient
export const WARD_W = 8;
export const STATUS_LAND = 0.5;   // strength threshold to land
export const DAZE_MULT = 0.78;    // -22% action value while Dazed
export const SAP_STEP = 0.14;
export const POISON_FRAC = 0.03;
export const MEND_FRAC = 0.03;
export const ONSHOT_CAP = 0.6;    // max 60% of max HP lost per turn (all sources)
export const GUARD_DECAY = 0.25;  // consecutive-guard weakening
export const OVERTIME_TURN = 40;  // last turn without arena damage
export const OVERTIME_STEP = 0.1; // +10% max HP per turn past the limit
export const MAX_TALENT_TOTAL = 20;

// E12 channel-guard experiment. Live defaults stay on current soft cover.
export type ChannelGuardMode = "soft" | "strict";
export const LIVE_CHANNEL_GUARDS: ChannelGuardMode = "soft";
export const LIVE_ABSORB_HEAL = false;
/** Statuses do not penetrate zero rounded Strike damage. */
export const LIVE_STATUS_THROUGH_ZERO = false;
export const SOFT_GUARD_COVER = { match: 1, mismatch: 0.7, ward: 0.6 } as const;
export const STRICT_GUARD_COVER = { match: 1, mismatch: 0, ward: 0.6 } as const;

// Centers, not individual rolls.
export const refStat = (level: number): number => 10 + level;
export const maxHpFor = (level: number): number => 30 + level * 4;

// --- deterministic RNG (§7) --------------------------------------------------
// mulberry32: same seed -> same stream, so battles replay exactly.
export const mulberry32 = (seed: number): (() => number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

// Derive an independent sub-stream for a named purpose within a battle.
export const subRng = (seed: number, tag: string): (() => number) => {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < tag.length; i++) {
    h ^= tag.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return mulberry32((seed ^ h) >>> 0);
};

// --- §4.1 creature model -----------------------------------------------------
// All five stats are visible at team preview. Talents (IV-equivalents) sum to
// MAX_TALENT_TOTAL and are distributed deterministically from the battle seed,
// so every creature on a team shares the same equal point budget.

export interface Talents {
  hp?: number; // always present on generated teams; optional for legacy inputs
  atk: number;
  def: number;
  spAtk: number;
  spDef: number;
}

export type GuardType = "physical" | "special" | "ward";

/** Physical covers physical, special covers elemental, ward covers both. */
export const guardCover = (
  guardType: GuardType,
  physical: boolean,
  mode: ChannelGuardMode = LIVE_CHANNEL_GUARDS,
): number => {
  if (guardType === "ward") return mode === "strict" ? STRICT_GUARD_COVER.ward : SOFT_GUARD_COVER.ward;
  const matches = guardType === (physical ? "physical" : "special");
  if (matches) return mode === "strict" ? STRICT_GUARD_COVER.match : SOFT_GUARD_COVER.match;
  return mode === "strict" ? STRICT_GUARD_COVER.mismatch : SOFT_GUARD_COVER.mismatch;
};

// An active status on a creature: fixed duration, diminishing stacks (§4.6).
export interface ActiveStatus {
  kind: StatusKind;
  stacks: number;
  turnsLeft: number;
}

export interface Creature {
  name: string;
  element: Element;
  level: number;
  hp: number;
  maxHp: number;
  atk: number;
  def: number;
  spAtk: number;
  spDef: number;
  talents: Talents;
  guardType: GuardType;
  statusFamily: StatusKind;
  statuses: ActiveStatus[];
  /** Cosmetic look copied onto public snapshots. Never used in combat math. */
  variant?: number;
  speciesId?: string;
  stage?: 1 | 2 | 3;
  secondary?: Element;
}

// Two fair draws per unordered pair. Each point goes to exactly one stat,
// each stat contests eight points: Binomial(8, 1/2) without a rounding bias.
const axes = ["hp", "atk", "def", "spAtk", "spDef"] as const;
const center = MAX_TALENT_TOTAL / axes.length;
const distributeTalents = (rng: () => number): Required<Talents> => {
  const t = { hp: 0, atk: 0, def: 0, spAtk: 0, spDef: 0 };
  for (const [i, a] of axes.entries()) {
    for (const b of axes.slice(i + 1)) {
      t[rng() < 0.5 ? a : b]++;
      t[rng() < 0.5 ? a : b]++;
    }
  }
  return t;
};

// A tied defense specializes in blocking status, with partial damage cover.
const guardTypeFor = (def: number, spDef: number): GuardType => {
  if (def > spDef) return "physical";
  if (spDef > def) return "special";
  return "ward";
};

export interface TeamSpec {
  names: string[];
  level: number;
}

// Build a team of `count` creatures with equal budgets and visible talents.
export const buildTeam = (
  seed: number,
  tag: string,
  level: number,
  names: string[],
  count: number,
): Creature[] => {
  const rng = subRng(seed, tag);
  const team: Creature[] = [];
  for (let i = 0; i < count; i++) {
    const element = at(ELEMENTS, Math.floor(rng() * ELEMENTS.length));
    const ref = refStat(level) - center;
    const talents = distributeTalents(rng);
    const maxHp = maxHpFor(level) + talents.hp - center;
    const atk = ref + talents.atk;
    const def = ref + talents.def;
    const spAtk = ref + talents.spAtk;
    const spDef = ref + talents.spDef;
    team.push({
      name: at(names, i % names.length),
      element,
      level,
      hp: maxHp,
      maxHp,
      atk,
      def,
      spAtk,
      spDef,
      talents,
      guardType: guardTypeFor(def, spDef),
      statusFamily: STATUS_FAMILY[element],
      statuses: [],
    });
  }
  return team;
};

// --- §4.4 turn structure -----------------------------------------------------
export type Action = "strike" | "guard" | "setup" | "switch";
export const ACTIONS: Action[] = ["strike", "guard", "setup", "switch"];
/** Directed switch. A bare Action keeps the old next-bench default. */
export type CustomMoveMods = {
  move_id: string;
  title: string;
  liveAction: Action;
  channel: "physical" | "elemental" | null;
  strikeScale: number;
  pierce: number;
  powerRatio: number;
  hit: number;
  guardScale: number;
  /** Chosen status family. Omitted on Slam/Blast/Brace and beginner Setup. */
  statusFamily?: StatusKind | null;
};
export type ActionChoice = Action | {
  move: Action;
  target?: number;
  custom?: CustomMoveMods;
  sealFallback?: CustomMoveMods;
};

export interface SideState {
  name: string; // trainer name, used for narration
  team: Creature[];
  activeIndex: number;
  boosts: number;          // Setup stages on the active creature (§4.7)
  guardStreak: number;     // consecutive Guard uses, weakens G (§4.9)
  lastAction: Action | null;
  lastMoveId?: string | null;
  timeBank: number;        // seconds banked from unused turn time (§4.9)
}

// Optional match rules. Omitted fields keep live defaults; statuses stay on
// unless a caller explicitly sets statuses: false. E12 switches stay off
// unless a caller opts in: live Guard remains soft cover with no absorb-heal,
// and statuses still need positive rounded Strike damage.
export interface BattleRules {
  statuses: boolean;
  channelGuards?: ChannelGuardMode;
  absorbHeal?: boolean;
  /** Paid absorb-heal for seat p1 only. Omitted keeps the battle-wide flag. */
  p1AbsorbHeal?: boolean;
  /** Paid absorb-heal for seat p2 only. Omitted keeps the battle-wide flag. */
  p2AbsorbHeal?: boolean;
  /** Per-companion paid absorb-heal for seat p1. Index matches team order. */
  p1AbsorbHeals?: boolean[];
  /** Per-companion paid absorb-heal for seat p2. Index matches team order. */
  p2AbsorbHeals?: boolean[];
  statusThroughZero?: boolean;
}

const absorbHealSlots = (flags: boolean[] | undefined): boolean[] | undefined => {
  if (!Array.isArray(flags) || !flags.length) return undefined;
  return flags.map(flag => flag === true);
};

export const normalizeBattleRules = (rules?: Partial<BattleRules>): BattleRules => {
  const p1AbsorbHeals = absorbHealSlots(rules?.p1AbsorbHeals);
  const p2AbsorbHeals = absorbHealSlots(rules?.p2AbsorbHeals);
  return {
    statuses: rules?.statuses !== false,
    channelGuards: rules?.channelGuards === "strict" ? "strict" : LIVE_CHANNEL_GUARDS,
    absorbHeal: rules?.absorbHeal === true,
    statusThroughZero: rules?.statusThroughZero === true,
    ...(rules?.p1AbsorbHeal === true ? { p1AbsorbHeal: true } : {}),
    ...(rules?.p2AbsorbHeal === true ? { p2AbsorbHeal: true } : {}),
    ...(p1AbsorbHeals ? { p1AbsorbHeals } : {}),
    ...(p2AbsorbHeals ? { p2AbsorbHeals } : {}),
  };
};

export interface BattleState {
  seed: number;
  seedHash: string;        // replay fingerprint, not a security guarantee
  turn: number;
  p1: SideState;
  p2: SideState;
  over: boolean;
  result: "p1" | "p2" | "draw" | null;
  actionLog: [ActionChoice, ActionChoice][]; // replay: seed + action log (§7)
  rules: BattleRules;
  /** §18 passive runtime, per team slot. Optional so old saves/replays stay valid. */
  passives?: { p1: PassiveRuntime[]; p2: PassiveRuntime[] };
}

// Everything the io gateway needs to render one resolved turn.
export interface TurnOutcome {
  turn: number;
  lines: string[];
  p1Name: string;
  p1Hp: number;
  p1MaxHp: number;
  p1Active: number;
  p2Name: string;
  p2Hp: number;
  p2MaxHp: number;
  p2Active: number;
  over: boolean;
  result: "p1" | "p2" | "draw" | null;
}

// Deterministic battle id + hash. The hash is shown to players at start; the
// seed is revealed at the end so anyone can re-run the action log (§7).
export const battleSeedHash = (seed: number): string => {
  let h = 2166136261 >>> 0;
  const s = `wildloom-battle:${seed}`;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
};

export const createBattle = (
  seed: number,
  p1Name: string,
  p1Team: Creature[],
  p2Name: string,
  p2Team: Creature[],
  rules?: Partial<BattleRules>,
): BattleState => ({
  seed,
  seedHash: battleSeedHash(seed),
  turn: 0,
  p1: { name: p1Name, team: p1Team, activeIndex: 0, boosts: 0, guardStreak: 0, lastAction: null, lastMoveId: null, timeBank: 10 },
  p2: { name: p2Name, team: p2Team, activeIndex: 0, boosts: 0, guardStreak: 0, lastAction: null, lastMoveId: null, timeBank: 10 },
  over: false,
  result: null,
  actionLog: [],
  rules: normalizeBattleRules(rules),
});

// --- stat snapshot (§4.4 phase 3: simultaneous resolution from one snapshot) -
export interface Snapshot {
  creature: Creature;
  // Effective combat stats after boosts, Sap stacks and Daze, ready to use.
  atkEff: number;
  spAtkEff: number;
  defEff: number;
  spDefEff: number;
  dazed: boolean;
}

const hasStatus = (c: Creature, kind: StatusKind): ActiveStatus | undefined =>
  c.statuses.find((s) => s.kind === kind && s.turnsLeft > 0);

const STATUS_KIND_SET = new Set<string>(["poison", "daze", "sap", "seal", "mend"]);

const customStatusFamily = (custom?: CustomMoveMods): StatusKind | undefined => {
  const kind = custom?.statusFamily;
  return typeof kind === "string" && STATUS_KIND_SET.has(kind) ? kind : undefined;
};

const statusMoveLands = (kind: StatusKind, foe: Creature, foeAct: Action): boolean => {
  const R = statusResistance(kind, foe.element) ? STATUS_R : 0;
  const W = foeAct === "guard" && foe.guardType === "ward" ? WARD_W : 0;
  return kind === "mend" || STATUS_S / (STATUS_S + R + W) >= STATUS_LAND;
};

export const snapshotSide = (side: SideState, statuses = true): Snapshot => {
  const c = at(side.team, side.activeIndex);
  const sap = statuses ? hasStatus(c, "sap") : undefined;
  const sapMult = sap ? Math.max(0, 1 - SAP_STEP * sap.stacks) : 1;
  const dazed = statuses && hasStatus(c, "daze") !== undefined;
  const boostMult = 1 + BOOST_STEP * side.boosts;
  // Setup boosts the creature's highest offensive stat (§4.7).
  const boostAtk = c.atk >= c.spAtk;
  return {
    creature: c,
    atkEff: (boostAtk ? c.atk * boostMult : c.atk) * sapMult,
    spAtkEff: (boostAtk ? c.spAtk : c.spAtk * boostMult) * sapMult,
    defEff: c.def,
    spDefEff: c.spDef,
    dazed,
  };
};

// Apply damage with the one-shot protection cap: a creature never loses more
// than ONSHOT_CAP of its max HP from all sources in a single turn (§4.5).
const applyDamage = (
  c: Creature,
  amount: number,
  taken: Map<Creature, number>,
): number => {
  const cap = Math.floor(ONSHOT_CAP * c.maxHp);
  const already = taken.get(c) ?? 0;
  const allowed = Math.min(c.hp, Math.round(amount), Math.max(0, cap - already));
  taken.set(c, already + allowed);
  c.hp -= allowed;
  return allowed;
};

export const activeOf = (battle: BattleState, side: "p1" | "p2"): Creature =>
  at(battle[side].team, battle[side].activeIndex);

// --- §4.5 strike resolution ---------------------------------------------------
export interface StrikeResolution {
  channel: "physical" | "elemental";
  A: number;        // raw attack value before guard/mitigation
  damage: number;   // post-mitigation, before rounding, turn cap and remaining HP
  unguardedDamage: number; // same pulse with G = 0, before rounding and HP limits
  cover: number;    // 0 when the defender did not Guard
  counter: number;  // counter damage to the attacker when G > A
  guarded: boolean;
  statusLand: boolean;
  lines: string[];
}

const fmt = (n: number): string => String(Math.round(n));

const duration: Record<StatusKind, number> = { poison: 3, daze: 1, sap: 2, seal: 1, mend: 2 };

function applyStatus(c: Creature, kind: StatusKind, lines: string[]): void {
  if (c.hp === 0) return;
  const old = hasStatus(c, kind);
  const status = old ?? { kind, stacks: 1, turnsLeft: duration[kind] };
  if (old) {
    status.turnsLeft = duration[kind];
    if (kind !== "daze" && kind !== "seal") status.stacks = Math.min(2, old.stacks + 1);
  } else {
    c.statuses.push(status);
  }
  const turns = status.turnsLeft;
  lines.push(`${c.name}: ${kind} ×${status.stacks} for ${turns} active turn${turns === 1 ? "" : "s"}.`);
}

const channelOf = (c: Creature): StrikeResolution["channel"] =>
  c.atk >= c.spAtk ? "physical" : "elemental";

// Pure prediction: use the streak *before* this guard. Both sides plan from
// the same snapshots; even the first lethal hit cannot cancel the other hit.
/** Extra pierce swing in percent of H, matching E10 `PRICE_PIERCE_SWING`. */
export const CUSTOM_PIERCE_SWING = 8;

export const resolveStrike = (
  att: Snapshot,
  defSide: SideState,
  defAction: Action,
  defSnap: Snapshot,
  statuses = true,
  rules?: Partial<BattleRules>,
  attCustom?: CustomMoveMods,
  defCustom?: CustomMoveMods,
): StrikeResolution => {
  const lines: string[] = [];
  const c = att.creature;
  const d = defSnap.creature;
  const channel = attCustom?.channel ?? channelOf(c);
  const physical = channel === "physical";
  const offense = (physical ? att.atkEff : att.spAtkEff) / refStat(c.level);
  const defense = (physical ? defSnap.defEff : defSnap.spDefEff) / refStat(d.level);
  const { multiplier, reason } = matchup(c.element, d.element);
  const daze = att.dazed ? DAZE_MULT : 1;
  const baseA = maxHpFor(c.level) * (STRIKE_VALUE / 100) * offense * (physical ? 1 : AFFINITY)
    * multiplier * daze;
  const pierceA = attCustom
    ? maxHpFor(c.level) * (CUSTOM_PIERCE_SWING / 100) * attCustom.pierce * attCustom.powerRatio
      * attCustom.hit * offense * multiplier * daze
    : 0;
  const A = attCustom ? baseA * attCustom.strikeScale + pierceA : baseA;
  const pulse = pulseResponse(d.element, physical, defense);
  const guarded = defAction === "guard";
  const mode = rules?.channelGuards === "strict" ? "strict" : LIVE_CHANNEL_GUARDS;
  const cover = guarded ? guardCover(d.guardType, physical, mode) : 0;
  // Seal can force a Strike user to brace. Treat that brace as fatigued
  // instead of handing out a free full-strength counter to the sealed side.
  const fatigued = defSide.guardStreak + (statuses && hasStatus(d, "seal") ? 1 : 0);
  const G = guarded ? maxHpFor(d.level) * (GUARD_VALUE / 100) * defense * cover
    * (1 - GUARD_DECAY) ** fatigued * (defSnap.dazed ? DAZE_MULT : 1)
    * (defCustom?.guardScale ?? 1) : 0;
  // The same damping applies to leakage as to unguarded hits. A weak guard
  // therefore never increases incoming damage.
  const unguardedDamage = A * pulse.relative;
  const damage = Math.max(0, A - G) * pulse.relative;
  const counter = COUNTER_R * Math.min(G / 3, Math.max(0, G - A));
  const named = attCustom?.title ? `${c.name} ${attCustom.title}` : c.name;
  lines.push(`${named} → ${d.name}: ${channel} ${c.element} vs ${d.element} ×${multiplier} — ${reason}.`);
  const brace = guarded ? ` − ${fmt(G)} ${fatigued ? "tired " : ""}${d.guardType} guard` : "";
  const analogy = physical ? "Force fades like a damped impact" : "Current fades like a draining capacitor";
  lines.push(`${fmt(A)} power${att.dazed ? " (dazed)" : ""}${brace}. ${analogy}: ` +
    `${fmt(100 * pulse.area)}% average vs 63% standard.`);

  const kind = c.statusFamily;
  const R = statusResistance(kind, d.element) ? STATUS_R : 0;
  const W = guarded && d.guardType === "ward" ? WARD_W : 0;
  // Live rule: only positive rounded Strike damage carries status. The E12
  // switch can let a Guard-to-zero still count as a connecting hit.
  const dealt = Math.round(damage) > 0;
  const blockedConnect = rules?.statusThroughZero === true && guarded && Math.round(unguardedDamage) > 0;
  const connects = dealt || blockedConnect;
  const statusLand = statuses && connects && (kind === "mend" || STATUS_S / (STATUS_S + R + W) >= STATUS_LAND);
  if (statuses && connects && !statusLand) lines.push(`${d.name}'s ${W ? "ward" : "element"} resists ${kind}.`);
  return { channel, A, damage, unguardedDamage, cover, counter, guarded, statusLand, lines };
};

// --- Full turn resolution ---------------------------------------------------

export const actionMove = (input: ActionChoice): Action =>
  typeof input === "string" ? input : input.move;

export const actionTarget = (input: ActionChoice): number | undefined =>
  typeof input === "string" ? undefined : input.target;

export const actionCustom = (input: ActionChoice): CustomMoveMods | undefined =>
  typeof input === "string" ? undefined : input.custom;

export const actionSealFallback = (input: ActionChoice): CustomMoveMods | undefined =>
  typeof input === "string" ? undefined : input.sealFallback;

export const legalSwitchTarget = (side: SideState, target: unknown): target is number =>
  Number.isInteger(target) && (target as number) >= 0 && (target as number) < side.team.length
  && (target as number) !== side.activeIndex && at(side.team, target as number).hp > 0;

const loggedChoice = (input: ActionChoice): ActionChoice => {
  const move = actionMove(input);
  const target = actionTarget(input);
  const custom = actionCustom(input);
  const sealFallback = actionSealFallback(input);
  if (move === "switch" && target !== undefined) return { move, target };
  if (!custom && !sealFallback) return move;
  return {
    move,
    ...(custom ? { custom } : {}),
    ...(sealFallback ? { sealFallback } : {}),
  };
};

const findReplacement = (side: SideState, target?: number): number => {
  if (target !== undefined) return legalSwitchTarget(side, target) ? target : -1;
  for (let i = 1; i < side.team.length; i++) {
    const idx = (side.activeIndex + i) % side.team.length;
    if (at(side.team, idx).hp > 0) return idx;
  }
  return -1;
};

const doSwitch = (side: SideState, target?: number): boolean => {
  const idx = findReplacement(side, target);
  if (idx < 0) return false;
  side.activeIndex = idx;
  side.boosts = 0;
  side.guardStreak = 0;
  side.lastAction = null;
  side.lastMoveId = null;
  return true;
};

/** True when the active creature has fainted and a living bench ally remains. */
export const needsReplacement = (side: SideState): boolean =>
  at(side.team, side.activeIndex).hp <= 0 && findReplacement(side) >= 0;

/** Next living bench index, wrapping from the fainted active. -1 if none. */
export const defaultReplacementIndex = (side: SideState): number => findReplacement(side);

/** Send in a living bench ally. Omitted target uses the next-living default. */
export const applyReplacement = (side: SideState, target?: number): boolean => doSwitch(side, target);

export type ResolveTurnOptions = {
  /** When false, fainted actives stay out until applyReplacement. Default true. */
  autoReplace?: boolean;
  /** WP0-B passive context: true in wild hunts. Sets vs_wild/vs_trainer
   * passive flags for the turn; ignored while LIVE_PASSIVES is off. */
  vsWild?: boolean;
};

export const resolveTurn = (
  battle: BattleState, a1In: ActionChoice, a2In: ActionChoice, options?: ResolveTurnOptions,
): TurnOutcome => {
  if (battle.over) return outcomeOf(battle, []);
  battle.turn += 1;
  battle.actionLog.push([loggedChoice(a1In), loggedChoice(a2In)]);
  const lines: string[] = [];
  const overtime = Math.max(0, battle.turn - OVERTIME_TURN) * OVERTIME_STEP;

  // Validate before switching; an impossible switch cannot bypass a sealed Guard.
  const prepare = (side: SideState, input: ActionChoice): { act: Action; custom?: CustomMoveMods } => {
    let act = actionMove(input);
    let custom = actionCustom(input);
    const target = act === "switch" ? actionTarget(input) : undefined;
    const c = at(side.team, side.activeIndex);
    if (act === "switch" && findReplacement(side, target) < 0) {
      lines.push(target === undefined
        ? `${side.name} has no replacement; defaults to guard.`
        : `${side.name} cannot switch to that ally; defaults to guard.`);
      act = "guard";
      custom = undefined;
    }
    if (battle.rules?.statuses !== false && hasStatus(c, "seal")) {
      const lockedCustom = !!(custom && side.lastMoveId && custom.move_id === side.lastMoveId);
      const lockedLive = !custom && act === side.lastAction;
      if (lockedCustom || lockedLive) {
        const fallbackMove = actionSealFallback(input);
        if (fallbackMove) {
          lines.push(`${c.name}: seal locks ${custom?.title ?? act}; uses ${fallbackMove.title} instead.`);
          act = fallbackMove.liveAction;
          custom = fallbackMove;
        } else {
          const fallback = act === "guard" ? "setup" : "guard";
          lines.push(`${c.name}: seal locks ${act}; uses ${fallback} instead.`);
          act = fallback;
          custom = undefined;
        }
      }
    }
    if (act === "switch") {
      doSwitch(side, target);
      lines.push(`${side.name} switches to ${at(side.team, side.activeIndex).name}!`);
    }
    return custom ? { act, custom } : { act };
  };
  const statuses = battle.rules?.statuses !== false;
  const rules = normalizeBattleRules(battle.rules);
  const prep1 = prepare(battle.p1, a1In);
  const prep2 = prepare(battle.p2, a2In);
  const act1 = prep1.act;
  const act2 = prep2.act;
  const snap1 = snapshotSide(battle.p1, statuses);
  const snap2 = snapshotSide(battle.p2, statuses);
  const hit1 = act1 === "strike"
    ? resolveStrike(snap1, battle.p2, act2, snap2, statuses, rules, prep1.custom, act2 === "guard" ? prep2.custom : undefined)
    : null;
  const hit2 = act2 === "strike"
    ? resolveStrike(snap2, battle.p1, act1, snap1, statuses, rules, prep2.custom, act1 === "guard" ? prep1.custom : undefined)
    : null;
  const taken = new Map<Creature, number>();
  const hpBefore1 = snap1.creature.hp;
  const hpBefore2 = snap2.creature.hp;
  const takenBefore1 = 0;
  const takenBefore2 = 0;

  const hurt = (c: Creature, amount: number, source: string): void => {
    const dealt = applyDamage(c, amount, taken);
    const capped = c.hp > 0 && dealt < Math.round(amount);
    if (dealt > 0) lines.push(`${c.name} loses ${dealt} HP to ${source}${capped ? " (turn cap)" : ""}.`);
  };
  const hit = (res: StrikeResolution | null, attacker: Creature, defender: Creature): void => {
    if (!res) return;
    lines.push(...res.lines);
    if (Math.round(res.damage)) hurt(defender, res.damage, "strike");
    else if (Math.round(res.counter)) hurt(attacker, res.counter, "counter");
    else lines.push(`${defender.name} blocks the strike.`);
  };
  hit(hit1, snap1.creature, snap2.creature);
  hit(hit2, snap2.creature, snap1.creature);

  // Paid absorb-heal converts actual Guard prevention into HP, never more.
  // Live default leaves absorbHeal off, so Guard still does not heal.
  const absorb = (
    seat: "p1" | "p2",
    defender: Creature, incoming: StrikeResolution | null, hpBefore: number, takenBefore: number,
  ): void => {
    const slots = seat === "p1" ? rules.p1AbsorbHeals : rules.p2AbsorbHeals;
    const index = seat === "p1" ? battle.p1.activeIndex : battle.p2.activeIndex;
    const enabled = rules.absorbHeal
      || (seat === "p1" ? rules.p1AbsorbHeal === true : rules.p2AbsorbHeal === true)
      || slots?.[index] === true;
    if (!enabled || !incoming?.guarded || defender.hp <= 0 || overtime) return;
    const cap = Math.floor(ONSHOT_CAP * defender.maxHp);
    const allowed = (amount: number) =>
      Math.min(hpBefore, Math.round(amount), Math.max(0, cap - takenBefore));
    const guardedDealt = Math.max(0, hpBefore - defender.hp);
    const prevention = Math.max(0, allowed(incoming.unguardedDamage) - guardedDealt);
    const heal = Math.min(prevention, defender.maxHp - defender.hp);
    if (heal <= 0) return;
    defender.hp += heal;
    lines.push(`${defender.name} absorbs ${heal} HP.`);
  };
  absorb("p2", snap2.creature, hit1, hpBefore2, takenBefore2);
  absorb("p1", snap1.creature, hit2, hpBefore1, takenBefore1);

  // Tick only old effects. Damage precedes healing regardless of array order;
  // arena pressure cannot be guarded or avoided by cycling through the bench.
  const finish = (
    side: SideState, act: Action, own: StrikeResolution | null,
    incoming: StrikeResolution | null, foe: Creature,
    custom: CustomMoveMods | undefined, foeAct: Action,
  ): void => {
    const c = at(side.team, side.activeIndex);
    const statusFamily = customStatusFamily(custom);
    side.guardStreak = act === "guard" ? side.guardStreak + 1 : 0;
    side.lastAction = act;
    side.lastMoveId = custom && (act === "strike" || act === "guard" || (act === "setup" && statusFamily))
      ? custom.move_id
      : null;
    if (act === "setup") {
      if (statusFamily) {
        if (incoming) lines.push(`${foe.name} interrupts ${c.name}'s ${custom?.title ?? "status"}!`);
      } else if (incoming) lines.push(`${foe.name} interrupts ${c.name}'s setup!`);
      else {
        side.boosts++;
        lines.push(`${c.name} sets up — boost stage ${side.boosts}!`);
      }
    }
    if (statuses) {
      const poison = hasStatus(c, "poison");
      const mend = hasStatus(c, "mend");
      if (poison) hurt(c, POISON_FRAC * c.maxHp * (poison.stacks === 2 ? 1.5 : 1), "poison");
      if (overtime) hurt(c, overtime * c.maxHp, "overtime");
      if (mend && c.hp > 0 && !overtime) {
        const heal = Math.min(c.maxHp - c.hp, Math.round(MEND_FRAC * c.maxHp * (mend.stacks === 2 ? 1.5 : 1)));
        c.hp += heal;
        if (heal) lines.push(`${c.name} mends ${heal} HP.`);
      }
      for (const s of c.statuses) s.turnsLeft--;
      c.statuses = c.statuses.filter(s => s.turnsLeft > 0);
      if (own?.statusLand && c.statusFamily === "mend" && !overtime) applyStatus(c, "mend", lines);
      if (incoming?.statusLand && foe.statusFamily !== "mend") applyStatus(c, foe.statusFamily, lines);
      if (statusFamily && act === "setup" && !incoming && (custom?.hit ?? 0) > 0) {
        const land = statusMoveLands(statusFamily, foe, foeAct);
        if (!land) {
          const ward = foeAct === "guard" && foe.guardType === "ward";
          lines.push(`${foe.name}'s ${ward ? "ward" : "element"} resists ${statusFamily}.`);
        } else if (statusFamily === "mend") {
          if (!overtime) applyStatus(c, "mend", lines);
        } else {
          applyStatus(foe, statusFamily, lines);
        }
      }
    } else if (overtime) {
      hurt(c, overtime * c.maxHp, "overtime");
    }
  };
  if (overtime) lines.push("Overtime: rising arena damage, no healing.");
  finish(battle.p1, act1, hit1, hit2, snap2.creature, prep1.custom, act2);
  finish(battle.p2, act2, hit2, hit1, snap1.creature, prep2.custom, act1);

  const handleFaint = (side: SideState): boolean => {
    const c = at(side.team, side.activeIndex);
    if (c.hp > 0) return false;
    lines.push(`${c.name} fainted!`);
    if (findReplacement(side) < 0) return true; // the last creature fell
    if (options?.autoReplace !== false) {
      doSwitch(side);
      lines.push(`${side.name} sends out ${at(side.team, side.activeIndex).name}!`);
    }
    return false;
  };
  const p1Down = handleFaint(battle.p1);
  const p2Down = handleFaint(battle.p2);

  if (p1Down && p2Down) {
    battle.over = true;
    battle.result = "draw";
    lines.push("Both trainers are out of creatures — draw!");
  } else if (p1Down) {
    battle.over = true;
    battle.result = "p2";
    lines.push(`${battle.p2.name} wins the match!`);
  } else if (p2Down) {
    battle.over = true;
    battle.result = "p1";
    lines.push(`${battle.p1.name} wins the match!`);
  }

  return outcomeOf(battle, lines);
};

function outcomeOf(battle: BattleState, lines: string[]): TurnOutcome {
  const c1 = at(battle.p1.team, battle.p1.activeIndex);
  const c2 = at(battle.p2.team, battle.p2.activeIndex);
  return {
    turn: battle.turn,
    lines,
    p1Name: c1.name,
    p1Hp: Math.max(0, Math.round(c1.hp)),
    p1MaxHp: c1.maxHp,
    p1Active: battle.p1.activeIndex,
    p2Name: c2.name,
    p2Hp: Math.max(0, Math.round(c2.hp)),
    p2MaxHp: c2.maxHp,
    p2Active: battle.p2.activeIndex,
    over: battle.over,
    result: battle.result,
  };
}

// --- §4.9 match helpers ------------------------------------------------------

// Wild opponents pick deterministically from the battle seed and the turn
// index, so a recorded action log always reproduces the same battle (§7).
// The AI reads the opponent's last action and counters it so the fight plays as
// a real rock-paper-scissors duel instead of a random exchange: Strike→Guard,
// Guard→Setup, Setup→Strike, Switch→Setup. ~30% of the time it falls back to a
// weighted-random pick so it reads as an opponent, not a perfect oracle. Fully
// deterministic from the battle seed + turn index, so replays reproduce (§7).
const COUNTER_OF: Record<Action, Action> = {
  strike: "guard",
  guard: "setup",
  setup: "strike",
  switch: "setup",
};
export const aiChooseAction = (battle: BattleState, side: "p1" | "p2"): Action => {
  const foe = side === "p1" ? battle.p2 : battle.p1;
  const rng = subRng(battle.seed, `ai:${side}:${battle.actionLog.length}`);
  const roll = rng();
  if (roll < 0.7 && foe.lastAction !== null) {
    return COUNTER_OF[foe.lastAction];
  }
  if (roll < 0.85) return "strike";
  if (roll < 0.93) return "guard";
  return "setup";
};

// Uncommitted side defaults to Strike when the turn window expires (§7).
export const defaultAction = (): Action => "strike";

export const parseAction = (v: unknown): Action | null => {
  if (v === "strike" || v === "guard" || v === "setup" || v === "switch") return v;
  return null;
};

export const parseActionChoice = (move: unknown, target?: unknown): ActionChoice | null => {
  const act = parseAction(move);
  if (!act) return null;
  if (target === undefined || act !== "switch") return act;
  if (!Number.isInteger(target)) return null;
  return { move: act, target: target as number };
};

// Team preview: every creature's stats and talents are visible before the
// first turn (§4.1 "all visible at team preview").
export const previewOf = (side: SideState): Record<string, unknown>[] =>
  side.team.map((c, i) => ({
    name: c.name,
    element: c.element,
    level: c.level,
    hp: c.hp,
    maxHp: c.maxHp,
    atk: c.atk,
    def: c.def,
    spAtk: c.spAtk,
    spDef: c.spDef,
    talents: { ...c.talents },
    guardType: c.guardType,
    channel: channelOf(c),
    statusFamily: c.statusFamily,
    statuses: c.statuses.map(s => ({ ...s })),
    boosts: i === side.activeIndex ? side.boosts : 0,
    guardStreak: i === side.activeIndex ? side.guardStreak : 0,
    active: i === side.activeIndex,
    variant: c.variant ?? 0,
    ...(c.speciesId ? { speciesId: c.speciesId } : {}),
    ...(c.stage ? { stage: c.stage } : {}),
    ...(c.secondary ? { secondary: c.secondary } : {}),
  }));

// Public combat fields only. Pending locks live on the guest, never here.
export const sanitizeSide = (side: SideState): SideState => ({
  name: side.name,
  team: side.team.map((c) => ({
    name: c.name,
    element: c.element,
    level: c.level,
    hp: c.hp,
    maxHp: c.maxHp,
    atk: c.atk,
    def: c.def,
    spAtk: c.spAtk,
    spDef: c.spDef,
    talents: { ...c.talents },
    guardType: c.guardType,
    statusFamily: c.statusFamily,
    statuses: c.statuses.map((s) => ({ ...s })),
    variant: c.variant,
    ...(c.speciesId ? { speciesId: c.speciesId } : {}),
    ...(c.stage ? { stage: c.stage } : {}),
    ...(c.secondary ? { secondary: c.secondary } : {}),
  })),
  activeIndex: side.activeIndex,
  boosts: side.boosts,
  guardStreak: side.guardStreak,
  lastAction: side.lastAction,
  lastMoveId: side.lastMoveId ?? null,
  timeBank: side.timeBank,
});

export const PREVIEW_RESPONSES: Action[] = ["strike", "guard", "setup"];

export interface StrikeForecast {
  response: Action;
  myHp: number;
  myMaxHp: number;
  theirHp: number;
  theirMaxHp: number;
  damage: number;
  counter: number;
  incoming: number;
  guarded: boolean;
  guardStreak: number;
}

const livingReplacement = (side: SideState): boolean => {
  for (let i = 1; i < side.team.length; i++) {
    if (at(side.team, (side.activeIndex + i) % side.team.length).hp > 0) return true;
  }
  return false;
};

const rotateActive = (side: SideState): void => {
  for (let i = 1; i < side.team.length; i++) {
    const idx = (side.activeIndex + i) % side.team.length;
    if (at(side.team, idx).hp > 0) {
      side.activeIndex = idx;
      side.boosts = 0;
      side.guardStreak = 0;
      side.lastAction = null;
      side.lastMoveId = null;
      return;
    }
  }
};

// Same fallbacks as resolveTurn, applied only to a sanitized clone.
const preparePreview = (side: SideState, act: Action, statuses: boolean): Action => {
  const c = at(side.team, side.activeIndex);
  if (act === "switch" && !livingReplacement(side)) act = "guard";
  if (statuses && hasStatus(c, "seal") && act === side.lastAction) act = act === "guard" ? "setup" : "guard";
  if (act === "switch") rotateActive(side);
  return act;
};

const battleFromPublic = (
  mine: SideState,
  theirs: SideState,
  rules: Partial<BattleRules>,
  turn: number,
): BattleState => {
  const battle = createBattle(0, mine.name, mine.team, theirs.name, theirs.team, rules);
  battle.turn = turn;
  battle.p1 = mine;
  battle.p2 = theirs;
  return battle;
};

// Read-only strike forecast from sanitized public snapshots. Hypothetical
// rival responses only; never consults a pending lock.
export const previewResponses = (
  mine: SideState,
  theirs: SideState,
  myAction: Action,
  options: { statuses?: boolean; turn?: number; custom?: CustomMoveMods; sealFallback?: CustomMoveMods } & Partial<BattleRules> = {},
): StrikeForecast[] => {
  const rules = normalizeBattleRules(options);
  const statuses = rules.statuses;
  const turn = options.turn ?? 0;
  const mineChoice: ActionChoice = options.custom || options.sealFallback
    ? { move: myAction, custom: options.custom, sealFallback: options.sealFallback }
    : myAction;
  return PREVIEW_RESPONSES.map((response) => {
    const planMine = sanitizeSide(mine);
    const planTheirs = sanitizeSide(theirs);
    const guardStreak = planTheirs.guardStreak;
    const act1 = preparePreview(planMine, myAction, statuses);
    const act2 = preparePreview(planTheirs, response, statuses);
    const snap1 = snapshotSide(planMine, statuses);
    const snap2 = snapshotSide(planTheirs, statuses);
    const hit = act1 === "strike" ? resolveStrike(snap1, planTheirs, act2, snap2, statuses, rules, options.custom) : null;
    const incoming = act2 === "strike"
      ? resolveStrike(snap2, planMine, act1, snap1, statuses, rules, undefined, act1 === "guard" ? options.custom : undefined)
      : null;
    const resolved = resolveTurn(
      battleFromPublic(sanitizeSide(mine), sanitizeSide(theirs), rules, turn),
      mineChoice,
      response,
    );
    return {
      response,
      myHp: resolved.p1Hp,
      myMaxHp: resolved.p1MaxHp,
      theirHp: resolved.p2Hp,
      theirMaxHp: resolved.p2MaxHp,
      damage: hit ? Math.round(hit.damage) : 0,
      counter: hit ? Math.round(hit.counter) : 0,
      incoming: incoming ? Math.round(incoming.damage) : 0,
      guarded: act2 === "guard",
      guardStreak,
    };
  });
};

// Human-readable summary of a side's state, for debug logging (§7 replays).
export const describeBattle = (battle: BattleState): string =>
  `seed=${battle.seed} hash=${battle.seedHash} turn=${battle.turn} ` +
  `p1[${battle.p1.name}: ${battle.p1.team.map((c) => `${c.name} ${Math.round(c.hp)}/${c.maxHp}`).join(", ")}] ` +
  `p2[${battle.p2.name}: ${battle.p2.team.map((c) => `${c.name} ${Math.round(c.hp)}/${c.maxHp}`).join(", ")}]`;