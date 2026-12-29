// E06 trait catalog. Two visible sidegrades per element family, each
// with a drawback, a reachable counter and a shared budget. Live Expedition
// combat stays untraited unless a trainer has unlocked a family-matching
// sidegrade. Callers that opt in still pass `{ traits: true }`.
// When both family sidegrades are owned, live combat uses the trainer's
// chosen trait. An unset choice keeps the first catalog entry.
// Effects are deterministic. Combinations stay rejected until a later ticket.
import {
  ACTIONS, ELEMENTS, PREVIEW_RESPONSES, STATUS_FAMILY, actionMove,
  activeOf, aiChooseAction, createBattle, maxHpFor,
  normalizeBattleRules, OVERTIME_TURN, previewResponses, refStat, resolveStrike,
  resolveTurn, sanitizeSide, snapshotSide, statusResistance,
  type Action, type ActionChoice, type BattleRules, type BattleState,
  type Creature, type CustomMoveMods, type Element, type ResolveTurnOptions,
  type SideState, type StatusKind, type StrikeForecast, type TurnOutcome,
} from "./arcadeBattle.js";

export const LIVE_TRAITS_DEFAULT = false;
/** Unlocked family-matching sidegrades may apply in live Expedition combat. */
export const LIVE_UNLOCKED_TRAITS = true;
export const TRAIT_BUDGET = 8;
export const TRAIT_FAMILIES = ELEMENTS;

export type TraitId =
  | "ember.kindling" | "ember.flare"
  | "tide.undertow" | "tide.breakwater"
  | "bloom.rootbind" | "bloom.canopy"
  | "volt.arc" | "volt.capacitor"
  | "frost.rime" | "frost.hoarfrost"
  | "stone.bulwark" | "stone.masonry"
  | "zephyr.gale" | "zephyr.slipstream"
  | "umbra.veil" | "umbra.eclipse"
  | "lux.beacon" | "lux.afterimage"
  | "ferro.temper" | "ferro.plate"
  | "sonic.echo" | "sonic.dampen"
  | "corrosive.etch" | "corrosive.ward"
  | "plasmic.arc" | "plasmic.screen";

export interface TraitEffect {
  strikePower?: number;
  guardPower?: number;
  strikeAfterSetup?: number;
  guardAfterStruck?: number;
  statusThroughGuard?: boolean;
  extraStatusTurns?: number;
  setupStages?: number;
  healOnSetup?: number;
  healOnGuard?: number;
  keepBoostsOnSwitch?: boolean;
}

export interface TraitCounter {
  answer: Action;
  timing: string;
  turnPrice: number;
}

export interface TraitSpec {
  id: TraitId;
  family: Element;
  name: string;
  benefit: string;
  drawback: string;
  counter: TraitCounter;
  budget: number;
  benefitValue: number;
  drawbackValue: number;
  effect: TraitEffect;
}

export interface TraitBattleOptions {
  traits?: boolean;
  p1?: TraitId | readonly TraitId[] | null;
  p2?: TraitId | readonly TraitId[] | null;
}

export interface TraitSimReport {
  trait: TraitId;
  seeds: number;
  finished: number;
  p1Wins: number;
  p2Wins: number;
  draws: number;
  meanTurns: number;
}

const duration: Record<StatusKind, number> = {
  poison: 3, daze: 1, sap: 2, seal: 1, mend: 2,
};

const sidegrade = (
  id: TraitId,
  family: Element,
  name: string,
  benefit: string,
  drawback: string,
  answer: Action,
  timing: string,
  effect: TraitEffect,
): TraitSpec => ({
  id,
  family,
  name,
  benefit,
  drawback,
  counter: { answer, timing, turnPrice: 1 },
  budget: TRAIT_BUDGET,
  benefitValue: TRAIT_BUDGET,
  drawbackValue: TRAIT_BUDGET,
  effect,
});

export const TRAITS: TraitSpec[] = [
  sidegrade(
    "ember.kindling", "TH", "Kindling",
    "A Strike still applies poison when Guard reduces the hit to zero.",
    "Open Strike power falls to 90%.",
    "switch",
    "After poison lands, Switch. Benched poison pauses and does not tick.",
    { statusThroughGuard: true, strikePower: 0.9 },
  ),
  sidegrade(
    "ember.flare", "TH", "Flare",
    "A Strike used on the turn after a successful Setup deals 110% power.",
    "Guard power falls to 90%.",
    "strike",
    "Strike the Setup turn so the later Flare bonus never arms.",
    { strikeAfterSetup: 1.1, guardPower: 0.9 },
  ),
  sidegrade(
    "tide.undertow", "AQ", "Undertow",
    "Sap applied by this creature lasts one extra active turn.",
    "Open Strike power falls to 90%.",
    "switch",
    "After sap lands, Switch. Benched sap pauses on the withdrawn creature.",
    { extraStatusTurns: 1, strikePower: 0.9 },
  ),
  sidegrade(
    "tide.breakwater", "AQ", "Breakwater",
    "Guard power rises to 112%.",
    "Open Strike power falls to 90%.",
    "setup",
    "Setup on the Guard turn. Guard does not interrupt Setup.",
    { guardPower: 1.12, strikePower: 0.9 },
  ),
  sidegrade(
    "bloom.rootbind", "FL", "Rootbind",
    "A Strike still applies sap when Guard reduces the hit to zero.",
    "Guard power falls to 90%.",
    "switch",
    "After sap lands, Switch. Benched sap pauses on the withdrawn creature.",
    { statusThroughGuard: true, guardPower: 0.9 },
  ),
  sidegrade(
    "bloom.canopy", "FL", "Canopy",
    "A successful Setup mends 3% of max HP.",
    "Open Strike power falls to 92%.",
    "strike",
    "Strike the Setup turn. An interrupted Setup grants neither a boost nor the mend.",
    { healOnSetup: 0.03, strikePower: 0.92 },
  ),
  sidegrade(
    "volt.arc", "GA", "Arc",
    "A Strike still applies daze when Guard reduces the hit to zero.",
    "Open Strike power falls to 90%.",
    "switch",
    "On the dazed turn, Switch before snapshots. The incoming creature is not dazed.",
    { statusThroughGuard: true, strikePower: 0.9 },
  ),
  sidegrade(
    "volt.capacitor", "GA", "Capacitor",
    "A successful Setup grants two boost stages instead of one.",
    "Guard power falls to 88%.",
    "strike",
    "Strike the Setup turn so the extra stage is never added.",
    { setupStages: 2, guardPower: 0.88 },
  ),
  sidegrade(
    "frost.rime", "CY", "Rime",
    "Mend applied by this creature lasts one extra active turn.",
    "Open Strike power falls to 90%.",
    "guard",
    "Guard the Strike. A fully blocked hit deals zero damage, so Mend does not land.",
    { extraStatusTurns: 1, strikePower: 0.9 },
  ),
  sidegrade(
    "frost.hoarfrost", "CY", "Hoarfrost",
    "Guard power rises to 112%.",
    "A successful Setup grants zero boost stages.",
    "setup",
    "Setup on the Guard turn. Guard does not interrupt Setup.",
    { guardPower: 1.12, setupStages: 0 },
  ),
  sidegrade(
    "stone.bulwark", "MI", "Bulwark",
    "Guard power rises to 115%.",
    "Open Strike power falls to 88%.",
    "setup",
    "Setup on the Guard turn. Guard does not interrupt Setup.",
    { guardPower: 1.15, strikePower: 0.88 },
  ),
  sidegrade(
    "stone.masonry", "MI", "Masonry",
    "Guard mends 3% of max HP.",
    "Open Strike power falls to 92%.",
    "setup",
    "Setup instead of striking into the healing Guard.",
    { healOnGuard: 0.03, strikePower: 0.92 },
  ),
  sidegrade(
    "zephyr.gale", "AE", "Gale",
    "A Strike still applies daze when Guard reduces the hit to zero.",
    "Guard power falls to 90%.",
    "switch",
    "On the dazed turn, Switch before snapshots. The incoming creature is not dazed.",
    { statusThroughGuard: true, guardPower: 0.9 },
  ),
  sidegrade(
    "zephyr.slipstream", "AE", "Slipstream",
    "A voluntary Switch keeps the outgoing boost stages.",
    "Open Strike power falls to 90%.",
    "strike",
    "Strike the Switch. The incoming creature takes the hit.",
    { keepBoostsOnSwitch: true, strikePower: 0.9 },
  ),
  sidegrade(
    "umbra.veil", "VO", "Veil",
    "A Strike still applies seal when Guard reduces the hit to zero.",
    "Open Strike power falls to 90%.",
    "guard",
    "On the sealed turn, choose an action other than lastAction. Seal lasts one active turn.",
    { statusThroughGuard: true, strikePower: 0.9 },
  ),
  sidegrade(
    "umbra.eclipse", "VO", "Eclipse",
    "Guard power rises to 110%.",
    "Open Strike power falls to 92%.",
    "setup",
    "Setup on the Guard turn. Guard does not interrupt Setup.",
    { guardPower: 1.1, strikePower: 0.92 },
  ),
  sidegrade(
    "lux.beacon", "LU", "Beacon",
    "A Strike still applies seal when Guard reduces the hit to zero.",
    "Guard power falls to 90%.",
    "guard",
    "On the sealed turn, choose an action other than lastAction. Seal lasts one active turn.",
    { statusThroughGuard: true, guardPower: 0.9 },
  ),
  sidegrade(
    "lux.afterimage", "LU", "Afterimage",
    "Guard power rises to 112% on the turn after this creature was struck.",
    "Open Strike power falls to 92%.",
    "setup",
    "Setup instead of striking, so Afterimage never arms.",
    { guardAfterStruck: 1.12, strikePower: 0.92 },
  ),
  sidegrade(
    "ferro.temper", "MI", "Temper",
    "Poison applied by this creature lasts one extra active turn.",
    "Guard power falls to 90%.",
    "switch",
    "After poison lands, Switch. Benched poison pauses and does not tick.",
    { extraStatusTurns: 1, guardPower: 0.9 },
  ),
  sidegrade(
    "ferro.plate", "MI", "Plate",
    "Guard power rises to 112%.",
    "Open Strike power falls to 90%.",
    "setup",
    "Setup on the Guard turn. Guard does not interrupt Setup.",
    { guardPower: 1.12, strikePower: 0.9 },
  ),
  sidegrade(
    "sonic.echo", "SO", "Echo",
    "A Strike still applies daze when Guard reduces the hit to zero.",
    "Open Strike power falls to 90%.",
    "switch",
    "On the dazed turn, Switch before snapshots. The incoming creature is not dazed.",
    { statusThroughGuard: true, strikePower: 0.9 },
  ),
  sidegrade(
    "sonic.dampen", "SO", "Dampen",
    "Guard power rises to 112%.",
    "Open Strike power falls to 90%.",
    "setup",
    "Setup on the Guard turn. Guard does not interrupt Setup.",
    { guardPower: 1.12, strikePower: 0.9 },
  ),
  sidegrade(
    "corrosive.etch", "CR", "Etch",
    "Poison applied by this creature lasts one extra active turn.",
    "Guard power falls to 90%.",
    "switch",
    "After poison lands, Switch. Benched poison pauses and does not tick.",
    { extraStatusTurns: 1, guardPower: 0.9 },
  ),
  sidegrade(
    "corrosive.ward", "CR", "Ward",
    "Guard power rises to 112%.",
    "Open Strike power falls to 90%.",
    "setup",
    "Setup on the Guard turn. Guard does not interrupt Setup.",
    { guardPower: 1.12, strikePower: 0.9 },
  ),
  sidegrade(
    "plasmic.arc", "PL", "Arc",
    "A Strike still applies poison when Guard reduces the hit to zero.",
    "Open Strike power falls to 90%.",
    "switch",
    "After poison lands, Switch. Benched poison pauses and does not tick.",
    { statusThroughGuard: true, strikePower: 0.9 },
  ),
  sidegrade(
    "plasmic.screen", "PL", "Screen",
    "Guard power rises to 110%.",
    "Open Strike power falls to 92%.",
    "setup",
    "Setup on the Guard turn. Guard does not interrupt Setup.",
    { guardPower: 1.1, strikePower: 0.92 },
  ),
];

const TRAIT_BY_ID: ReadonlyMap<TraitId, TraitSpec> = new Map(
  TRAITS.map((trait) => [trait.id, trait] as const),
);

function fail(message: string): never {
  throw new Error(message);
}

const isAction = (value: unknown): value is Action =>
  typeof value === "string" && (ACTIONS as readonly string[]).includes(value);

const hasSilentChance = (trait: TraitSpec): boolean =>
  Object.keys(trait).some((key) => {
    const lower = key.toLowerCase();
    return lower === "proc" || lower.includes("chance");
  }) || Object.keys(trait.effect).some((key) => {
    const lower = key.toLowerCase();
    return lower === "proc" || lower.includes("chance");
  });

export const traitsForFamily = (family: Element): TraitSpec[] =>
  TRAITS.filter((trait) => trait.family === family);

export const traitById = (id: TraitId): TraitSpec => {
  const trait = TRAIT_BY_ID.get(id);
  if (trait === undefined) fail(`unknown trait ${String(id)}`);
  return trait;
};

export const lintTraits = (entries: readonly TraitSpec[] = TRAITS): void => {
  for (const family of TRAIT_FAMILIES) {
    const found = entries.filter((entry) => entry.family === family);
    if (found.length < 2) fail(`family ${family} lacks two sidegrades`);
  }

  const seen = new Set<string>();
  for (const entry of entries) {
    if (!TRAIT_FAMILIES.includes(entry.family)) fail(`unknown family ${String(entry.family)}`);
    if (seen.has(entry.id)) fail(`duplicate trait ${entry.id}`);
    seen.add(entry.id);
    if (!entry.benefit.trim()) fail(`trait ${entry.id} lacks a benefit`);
    if (!entry.drawback.trim()) fail(`trait ${entry.id} lacks a drawback`);
    if (entry.counter == null) fail(`trait ${entry.id} lacks a counter`);
    if (!isAction(entry.counter.answer)) {
      fail(`trait ${entry.id} cites a nonexistent action: ${String(entry.counter.answer)}`);
    }
    if (!entry.counter.timing.trim()) fail(`trait ${entry.id} lacks a counter`);
    if (!Number.isInteger(entry.counter.turnPrice) || entry.counter.turnPrice < 1) {
      fail(`trait ${entry.id} lacks a counter`);
    }
    if (!Number.isInteger(entry.budget) || entry.budget !== TRAIT_BUDGET) {
      fail(`trait ${entry.id} lacks a budget`);
    }
    if (entry.benefitValue !== entry.budget || entry.drawbackValue !== entry.budget) {
      fail(`trait ${entry.id} lacks a budget`);
    }
    if (hasSilentChance(entry)) fail(`trait ${entry.id} cites a silent proc chance`);
  }
};

export const createTraitBattle = (
  seed: number,
  p1Name: string,
  p1Team: Creature[],
  p2Name: string,
  p2Team: Creature[],
): BattleState => createBattle(seed, p1Name, p1Team, p2Name, p2Team);

const parseAssigned = (
  value: TraitBattleOptions["p1"],
  side: "p1" | "p2",
): TraitSpec | null => {
  if (value == null) return null;
  if (typeof value !== "string") {
    if (value.length !== 1) fail(`trait combinations are not allowed on ${side}`);
    const only = value[0];
    if (only === undefined) fail(`trait combinations are not allowed on ${side}`);
    return parseAssigned(only, side);
  }
  const trait = TRAIT_BY_ID.get(value);
  if (trait === undefined) fail(`unknown trait ${String(value)}`);
  return trait;
};

const requireFamily = (trait: TraitSpec | null, creature: Creature, side: "p1" | "p2"): void => {
  if (!trait) return;
  if (creature.element !== trait.family) {
    fail(`trait ${trait.id} does not match family ${creature.element} on ${side}`);
  }
};

interface StatSave {
  atk: number;
  def: number;
  spAtk: number;
  spDef: number;
}

const saveStats = (creature: Creature): StatSave => ({
  atk: creature.atk,
  def: creature.def,
  spAtk: creature.spAtk,
  spDef: creature.spDef,
});

const restoreStats = (creature: Creature, saved: StatSave): void => {
  creature.atk = saved.atk;
  creature.def = saved.def;
  creature.spAtk = saved.spAtk;
  creature.spDef = saved.spDef;
};

const scaleOffense = (creature: Creature, mult: number): void => {
  if (mult === 1) return;
  creature.atk *= mult;
  creature.spAtk *= mult;
};

const scaleDefense = (creature: Creature, mult: number): void => {
  if (mult === 1) return;
  creature.def *= mult;
  creature.spDef *= mult;
};

const strikeMult = (trait: TraitSpec | null, side: BattleState["p1"], action: Action): number => {
  if (!trait || action !== "strike") return 1;
  let mult = trait.effect.strikePower ?? 1;
  if (trait.effect.strikeAfterSetup && side.lastAction === "setup" && side.boosts > 0) {
    mult *= trait.effect.strikeAfterSetup;
  }
  return mult;
};

const guardMult = (
  trait: TraitSpec | null,
  foe: BattleState["p1"],
  action: Action,
): number => {
  if (!trait || action !== "guard") return 1;
  let mult = trait.effect.guardPower ?? 1;
  if (trait.effect.guardAfterStruck && foe.lastAction === "strike") {
    mult *= trait.effect.guardAfterStruck;
  }
  return mult;
};

const hasStatus = (creature: Creature, kind: StatusKind): boolean =>
  creature.statuses.some((status) => status.kind === kind && status.turnsLeft > 0);

const applyTraitStatus = (creature: Creature, kind: StatusKind, lines: string[]): void => {
  if (creature.hp <= 0) return;
  const old = creature.statuses.find((status) => status.kind === kind && status.turnsLeft > 0);
  if (old) {
    old.turnsLeft = duration[kind];
    if (kind !== "daze" && kind !== "seal") old.stacks = Math.min(2, old.stacks + 1);
    lines.push(`${creature.name}: ${kind} ×${old.stacks} for ${old.turnsLeft} active turns.`);
    return;
  }
  creature.statuses.push({ kind, stacks: 1, turnsLeft: duration[kind] });
  const turns = duration[kind];
  lines.push(`${creature.name}: ${kind} ×1 for ${turns} active turn${turns === 1 ? "" : "s"}.`);
};

const statusTarget = (
  kind: StatusKind,
  attacker: Creature,
  defender: Creature,
): Creature => (kind === "mend" ? attacker : defender);

const maybeApplyThroughGuard = (
  trait: TraitSpec | null,
  attacker: Creature,
  defender: Creature,
  attackerAction: Action,
  defenderAction: Action,
  statuses: boolean,
  lines: string[],
): void => {
  if (!trait?.effect.statusThroughGuard || !statuses) return;
  if (attackerAction !== "strike" || defenderAction !== "guard") return;
  if (attacker.hp <= 0 || defender.hp <= 0) return;
  const kind = attacker.statusFamily;
  if (kind !== "mend" && statusResistance(kind, defender.element)) return;
  const target = statusTarget(kind, attacker, defender);
  if (hasStatus(target, kind)) return;
  applyTraitStatus(target, kind, lines);
  lines.push(`${attacker.name}'s ${trait.name}: ${kind} lands through Guard.`);
};

const extendStatus = (
  trait: TraitSpec | null,
  attacker: Creature,
  defender: Creature,
  lines: string[],
): void => {
  const extra = trait?.effect.extraStatusTurns;
  if (!trait || !extra) return;
  const kind = attacker.statusFamily;
  const target = statusTarget(kind, attacker, defender);
  const status = target.statuses.find((entry) => entry.kind === kind && entry.turnsLeft > 0);
  if (!status) return;
  if (status.turnsLeft !== duration[kind]) return;
  status.turnsLeft += extra;
  lines.push(`${attacker.name}'s ${trait.name}: ${kind} lasts ${status.turnsLeft} active turns.`);
};

const heal = (creature: Creature, fraction: number, label: string, lines: string[]): void => {
  if (creature.hp <= 0) return;
  const amount = Math.min(creature.maxHp - creature.hp, Math.round(fraction * creature.maxHp));
  if (amount <= 0) return;
  creature.hp += amount;
  lines.push(`${creature.name}'s ${label} mends ${amount} HP.`);
};

const applyAfterTurn = (
  battle: BattleState,
  side: "p1" | "p2",
  trait: TraitSpec | null,
  actor: Creature,
  beforeBoosts: number,
  beforeActive: number,
  foeAction: Action,
  lines: string[],
): void => {
  if (!trait) return;
  const state = battle[side];
  const creature = activeOf(battle, side);
  const action = state.lastAction;
  const overtime = battle.turn > OVERTIME_TURN;
  const actorStayed = creature === actor;

  if (trait.effect.keepBoostsOnSwitch && action === "switch" && state.activeIndex !== beforeActive) {
    state.boosts = beforeBoosts;
    lines.push(`${creature.name}'s ${trait.name}: boost stage ${state.boosts} stays after Switch.`);
  }

  if (!actorStayed) return;

  if (action === "setup") {
    const succeeded = state.boosts > beforeBoosts;
    if (succeeded && trait.effect.setupStages !== undefined) {
      state.boosts = beforeBoosts + trait.effect.setupStages;
      lines.push(`${actor.name}'s ${trait.name}: Setup grants ${trait.effect.setupStages} stage${trait.effect.setupStages === 1 ? "" : "s"}.`);
    }
    if (succeeded && trait.effect.healOnSetup && !overtime) {
      heal(actor, trait.effect.healOnSetup, trait.name, lines);
    }
  }

  if (action === "guard" && trait.effect.healOnGuard && !overtime) {
    heal(actor, trait.effect.healOnGuard, trait.name, lines);
  }

  if (trait.effect.guardAfterStruck && action === "guard" && foeAction === "strike") {
    lines.push(`${actor.name}'s ${trait.name}: Guard answers the previous Strike.`);
  }
};

export const resolveTraitTurn = (
  battle: BattleState,
  a1: ActionChoice,
  a2: ActionChoice,
  options: TraitBattleOptions = {},
  turnOptions?: ResolveTurnOptions,
): TurnOutcome => {
  if (options.traits !== true) return resolveTurn(battle, a1, a2, turnOptions);

  const t1 = parseAssigned(options.p1, "p1");
  const t2 = parseAssigned(options.p2, "p2");
  const start1 = activeOf(battle, "p1");
  const start2 = activeOf(battle, "p2");
  requireFamily(t1, start1, "p1");
  requireFamily(t2, start2, "p2");

  const saved1 = saveStats(start1);
  const saved2 = saveStats(start2);
  const boosts1 = battle.p1.boosts;
  const boosts2 = battle.p2.boosts;
  const active1 = battle.p1.activeIndex;
  const active2 = battle.p2.activeIndex;
  const move1 = actionMove(a1);
  const move2 = actionMove(a2);

  scaleOffense(start1, strikeMult(t1, battle.p1, move1));
  scaleOffense(start2, strikeMult(t2, battle.p2, move2));
  scaleDefense(start1, guardMult(t1, battle.p2, move1));
  scaleDefense(start2, guardMult(t2, battle.p1, move2));

  let outcome: TurnOutcome;
  try {
    outcome = resolveTurn(battle, a1, a2, turnOptions);
  } finally {
    restoreStats(start1, saved1);
    restoreStats(start2, saved2);
  }

  const lines = outcome.lines;
  const statuses = battle.rules?.statuses !== false;
  const act1 = battle.p1.lastAction ?? move1;
  const act2 = battle.p2.lastAction ?? move2;

  maybeApplyThroughGuard(t1, start1, start2, act1, act2, statuses, lines);
  maybeApplyThroughGuard(t2, start2, start1, act2, act1, statuses, lines);
  extendStatus(t1, start1, start2, lines);
  extendStatus(t2, start2, start1, lines);
  applyAfterTurn(battle, "p1", t1, start1, boosts1, active1, act2, lines);
  applyAfterTurn(battle, "p2", t2, start2, boosts2, active2, act1, lines);

  const after1 = activeOf(battle, "p1");
  const after2 = activeOf(battle, "p2");
  outcome.p1Hp = Math.max(0, Math.round(after1.hp));
  outcome.p2Hp = Math.max(0, Math.round(after2.hp));
  outcome.p1Name = after1.name;
  outcome.p2Name = after2.name;
  outcome.p1MaxHp = after1.maxHp;
  outcome.p2MaxHp = after2.maxHp;
  outcome.p1Active = battle.p1.activeIndex;
  outcome.p2Active = battle.p2.activeIndex;
  return outcome;
};

const simUnit = (name: string, element: Element): Creature => {
  const level = 5;
  const ref = refStat(level);
  return {
    name,
    element,
    level,
    hp: maxHpFor(level),
    maxHp: maxHpFor(level),
    atk: ref,
    def: ref,
    spAtk: ref,
    spDef: ref,
    talents: { hp: 4, atk: 4, def: 4, spAtk: 4, spDef: 4 },
    guardType: "physical",
    statusFamily: STATUS_FAMILY[element],
    statuses: [],
  };
};

const SIM_FOE: Record<Element, Element> = {
  TH: "AQ", PL: "AQ", CR: "AQ", GA: "MI", AE: "MI", SO: "MI",
  AQ: "GA", FL: "GA", VO: "LU", LU: "VO",
  CY: "TH", MI: "TH",
};

export const assignedLiveTrait = (
  element: Element,
  unlocked: readonly string[] | undefined,
  chosen?: string | null,
): TraitId | null => {
  if (!LIVE_UNLOCKED_TRAITS || !unlocked?.length) return null;
  if (typeof chosen === "string" && chosen) {
    const spec = TRAIT_BY_ID.get(chosen as TraitId);
    if (spec && spec.family === element && unlocked.includes(spec.id)) return spec.id;
  }
  return TRAITS.find((trait) => trait.family === element && unlocked.includes(trait.id))?.id ?? null;
};

export const assignedArenaTrait = (
  element: Element,
  trait: TraitId | null | undefined,
): TraitId | null => {
  if (!LIVE_UNLOCKED_TRAITS || !trait) return null;
  const spec = TRAIT_BY_ID.get(trait);
  if (!spec || spec.family !== element) return null;
  return spec.id;
};

export const teamLiveTraits = (
  team: readonly { element: Element }[],
  unlocked: readonly string[] | undefined,
  chosen?: readonly (string | null | undefined)[],
): (TraitId | null)[] => team.map((unit, index) => assignedLiveTrait(unit.element, unlocked, chosen?.[index]));

export const resolveAssignedTurn = (
  battle: BattleState,
  a1: ActionChoice,
  a2: ActionChoice,
  p1: TraitId | null,
  p2: TraitId | null,
  turnOptions?: ResolveTurnOptions,
): TurnOutcome => {
  if (!p1 && !p2) return resolveTurn(battle, a1, a2, turnOptions);
  return resolveTraitTurn(battle, a1, a2, { traits: true, p1, p2 }, turnOptions);
};

const livingReplacement = (side: SideState): boolean => {
  for (let i = 1; i < side.team.length; i++) {
    if (side.team[(side.activeIndex + i) % side.team.length]!.hp > 0) return true;
  }
  return false;
};

const rotatePreview = (side: SideState): void => {
  for (let i = 1; i < side.team.length; i++) {
    const idx = (side.activeIndex + i) % side.team.length;
    if (side.team[idx]!.hp > 0) {
      side.activeIndex = idx;
      side.boosts = 0;
      side.guardStreak = 0;
      side.lastAction = null;
      side.lastMoveId = null;
      return;
    }
  }
};

const preparePreview = (side: SideState, act: Action, statuses: boolean): Action => {
  const creature = side.team[side.activeIndex]!;
  if (act === "switch" && !livingReplacement(side)) act = "guard";
  if (statuses && hasStatus(creature, "seal") && act === side.lastAction) {
    act = act === "guard" ? "setup" : "guard";
  }
  if (act === "switch") rotatePreview(side);
  return act;
};

const publicBattle = (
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

export const previewTraitResponses = (
  mine: SideState,
  theirs: SideState,
  myAction: Action,
  options: {
    statuses?: boolean;
    turn?: number;
    custom?: CustomMoveMods;
    sealFallback?: CustomMoveMods;
  } & Partial<BattleRules> = {},
  mineTrait: TraitId | null = null,
  theirsTrait: TraitId | null = null,
): StrikeForecast[] => {
  if (!mineTrait && !theirsTrait) {
    return previewResponses(mine, theirs, myAction, options);
  }
  const rules = normalizeBattleRules(options);
  const statuses = rules.statuses;
  const turn = options.turn ?? 0;
  const mineChoice: ActionChoice = options.custom || options.sealFallback
    ? { move: myAction, custom: options.custom, sealFallback: options.sealFallback }
    : myAction;
  const tMine = mineTrait ? traitById(mineTrait) : null;
  const tTheirs = theirsTrait ? traitById(theirsTrait) : null;
  return PREVIEW_RESPONSES.map((response) => {
    const planMine = sanitizeSide(mine);
    const planTheirs = sanitizeSide(theirs);
    const guardStreak = planTheirs.guardStreak;
    const startMine = planMine.team[planMine.activeIndex]!;
    const startTheirs = planTheirs.team[planTheirs.activeIndex]!;
    requireFamily(tMine, startMine, "p1");
    requireFamily(tTheirs, startTheirs, "p2");
    scaleOffense(startMine, strikeMult(tMine, planMine, myAction));
    scaleOffense(startTheirs, strikeMult(tTheirs, planTheirs, response));
    scaleDefense(startMine, guardMult(tMine, planTheirs, myAction));
    scaleDefense(startTheirs, guardMult(tTheirs, planMine, response));
    const act1 = preparePreview(planMine, myAction, statuses);
    const act2 = preparePreview(planTheirs, response, statuses);
    const snap1 = snapshotSide(planMine, statuses);
    const snap2 = snapshotSide(planTheirs, statuses);
    const hit = act1 === "strike"
      ? resolveStrike(snap1, planTheirs, act2, snap2, statuses, rules, options.custom)
      : null;
    const incoming = act2 === "strike"
      ? resolveStrike(snap2, planMine, act1, snap1, statuses, rules, undefined, act1 === "guard" ? options.custom : undefined)
      : null;
    const resolved = resolveTraitTurn(
      publicBattle(sanitizeSide(mine), sanitizeSide(theirs), rules, turn),
      mineChoice,
      response,
      { traits: true, p1: mineTrait, p2: theirsTrait },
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

// Mirrored single-trait self-play. One side holds the named trait; the other
// holds none. Live default combat is the untraited resolver.
export const simulateTrait = (id: TraitId, seeds = 16): TraitSimReport => {
  const trait = traitById(id);
  let finished = 0;
  let p1Wins = 0;
  let p2Wins = 0;
  let draws = 0;
  let turns = 0;
  for (let seed = 0; seed < seeds; seed++) {
    const battle = createTraitBattle(
      1000 + seed,
      "A",
      [simUnit("One", trait.family)],
      "B",
      [simUnit("Two", SIM_FOE[trait.family])],
    );
    while (!battle.over && battle.turn < 65) {
      resolveTraitTurn(
        battle,
        aiChooseAction(battle, "p1"),
        aiChooseAction(battle, "p2"),
        { traits: true, p1: id },
      );
    }
    if (!battle.over) fail(`trait ${id} simulation seed ${seed} did not terminate`);
    finished++;
    turns += battle.turn;
    if (battle.result === "p1") p1Wins++;
    else if (battle.result === "p2") p2Wins++;
    else draws++;
  }
  return {
    trait: id,
    seeds,
    finished,
    p1Wins,
    p2Wins,
    draws,
    meanTurns: turns / seeds,
  };
};
