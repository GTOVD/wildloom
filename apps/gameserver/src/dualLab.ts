// E05 opt-in dual-element lab. Live Expedition hunts never call this module.
// Callers must pass `{ dual: true }`. Default live 1v1 stays on resolveTurn
// and the single-affinity chart. Multipliers come from dualElements.ts.
import {
  AFFINITY, actionMove, actionTarget, createBattle, defaultReplacementIndex,
  legalSwitchTarget, resolveTurn, typeMultiplier,
  type ActionChoice, type BattleRules, type BattleState, type Creature,
  type Element, type ResolveTurnOptions, type SideState, type TurnOutcome,
} from "./arcadeBattle.js";
import {
  DUAL_ELEMENTS_LIVE, affinityLabel, dualMatchup, dualStrikeFactor,
  hostTypeMultiplier, type AffinitySet, type DualMatchup,
} from "./dualElements.js";

/** Format switch. Default live hunts and Open Arena stay single-affinity. */
export const LIVE_DUAL_LAB_DEFAULT = false;

export interface DualLabOptions {
  dual?: boolean;
  p1Secondary?: Array<Element | undefined>;
  p2Secondary?: Array<Element | undefined>;
}

export interface DualLabBattle {
  battle: BattleState;
  enabled: boolean;
  p1Secondary: Array<Element | undefined>;
  p2Secondary: Array<Element | undefined>;
  labLog: [ActionChoice, ActionChoice][];
}

export interface DualLabLookup {
  enabled: boolean;
  attacker: string;
  defender: string;
  multiplier: number;
  livePrimary: number;
  match: DualMatchup | null;
}

const fillSecondary = (
  team: Creature[],
  values: Array<Element | undefined> | undefined,
): Array<Element | undefined> =>
  team.map((creature, index) => {
    const secondary = values?.[index];
    if (!secondary || secondary === creature.element) return undefined;
    return secondary;
  });

export const labAffinitySet = (
  creature: Creature,
  secondary?: Element,
): AffinitySet =>
  secondary && secondary !== creature.element
    ? { primary: creature.element, secondary }
    : { primary: creature.element };

const sideSecondary = (lab: DualLabBattle, side: "p1" | "p2"): Array<Element | undefined> =>
  side === "p1" ? lab.p1Secondary : lab.p2Secondary;

export const labAffinitiesOf = (
  lab: DualLabBattle,
  side: "p1" | "p2",
  creature: Creature,
): AffinitySet => {
  const index = lab.battle[side].team.indexOf(creature);
  const secondary = index >= 0 ? sideSecondary(lab, side)[index] : undefined;
  return labAffinitySet(creature, secondary);
};

/** Host lookup. Omitted `dual` follows LIVE_DUAL_LAB_DEFAULT, which stays false. */
export const dualLabTypeMultiplier = (
  attacker: AffinitySet,
  defender: AffinitySet,
  options: { dual?: boolean } = {},
): number => {
  const dual = options.dual ?? LIVE_DUAL_LAB_DEFAULT;
  return hostTypeMultiplier(attacker, defender, { dual });
};

export const dualLabLookup = (
  attacker: AffinitySet,
  defender: AffinitySet,
  options: { dual?: boolean } = {},
): DualLabLookup => {
  const enabled = options.dual ?? LIVE_DUAL_LAB_DEFAULT;
  const livePrimary = typeMultiplier(attacker.primary, defender.primary);
  const multiplier = dualLabTypeMultiplier(attacker, defender, { dual: enabled });
  return {
    enabled,
    attacker: affinityLabel(attacker),
    defender: affinityLabel(defender),
    multiplier,
    livePrimary,
    match: enabled ? dualMatchup(attacker, defender) : null,
  };
};

export interface DualLabJournalInspect {
  attacker: string;
  defender: string;
  livePrimary: number;
  dualMultiplier: number;
  unrestrictedProduct: number;
  geometricMean: number;
  doubleResistance: boolean;
  reason: string;
  liveSwitch: boolean;
}

/** Journal inspect of live primary vs opted-in dual. Live hunts stay single-affinity. */
export const dualLabJournalInspect = (
  attacker: AffinitySet,
  defender: AffinitySet,
): DualLabJournalInspect => {
  const trial = dualLabLookup(attacker, defender, { dual: true });
  const match = trial.match!;
  return {
    attacker: trial.attacker,
    defender: trial.defender,
    livePrimary: trial.livePrimary,
    dualMultiplier: trial.multiplier,
    unrestrictedProduct: match.unrestrictedProduct,
    geometricMean: match.geometricMean,
    doubleResistance: match.doubleResistance,
    reason: match.reason,
    liveSwitch: DUAL_ELEMENTS_LIVE,
  };
};

export const dualLabStrikeFactor = (
  attacker: AffinitySet,
  defender: AffinitySet,
  physical: boolean,
  options: { dual?: boolean; strikeAffinity?: Element } = {},
): number => {
  const dual = options.dual ?? LIVE_DUAL_LAB_DEFAULT;
  if (!dual) {
    const live = typeMultiplier(attacker.primary, defender.primary);
    return physical ? live : live * AFFINITY;
  }
  return dualStrikeFactor(attacker, defender, physical, options.strikeAffinity ?? attacker.primary);
};

/** Live resolveStrike still applies the primary-chart multiplier. Scale offense by dual/live. */
export const dualLabCorrection = (
  attacker: AffinitySet,
  defender: AffinitySet,
  dual: boolean,
): number => {
  const live = typeMultiplier(attacker.primary, defender.primary);
  const used = hostTypeMultiplier(attacker, defender, { dual });
  if (live === 0) return 1;
  return used / live;
};

const actingCreature = (side: SideState, choice: ActionChoice): Creature => {
  const act = actionMove(choice);
  if (act !== "switch") return side.team[side.activeIndex] ?? side.team[0]!;
  const target = actionTarget(choice);
  if (legalSwitchTarget(side, target)) return side.team[target]!;
  if (target === undefined) {
    const idx = defaultReplacementIndex(side);
    if (idx >= 0) return side.team[idx]!;
  }
  return side.team[side.activeIndex] ?? side.team[0]!;
};

const willStrike = (choice: ActionChoice): boolean => actionMove(choice) === "strike";

interface StatSave {
  creature: Creature;
  atk: number;
  spAtk: number;
}

const saveOffense = (creature: Creature): StatSave => ({
  creature,
  atk: creature.atk,
  spAtk: creature.spAtk,
});

const restoreOffense = (saved: StatSave): void => {
  saved.creature.atk = saved.atk;
  saved.creature.spAtk = saved.spAtk;
};

const scaleOffense = (creature: Creature, mult: number): void => {
  if (mult === 1) return;
  creature.atk *= mult;
  creature.spAtk *= mult;
};

export const createDualLab = (
  seed: number,
  p1Name: string,
  p1Team: Creature[],
  p2Name: string,
  p2Team: Creature[],
  options: DualLabOptions = {},
  rules?: Partial<BattleRules>,
): DualLabBattle => ({
  battle: createBattle(seed, p1Name, p1Team, p2Name, p2Team, rules),
  enabled: options.dual === true,
  p1Secondary: fillSecondary(p1Team, options.p1Secondary),
  p2Secondary: fillSecondary(p2Team, options.p2Secondary),
  labLog: [],
});

export const resolveDualLabTurn = (
  lab: DualLabBattle,
  a1: ActionChoice,
  a2: ActionChoice,
  options?: ResolveTurnOptions,
): TurnOutcome => {
  if (!lab.enabled) {
    const outcome = resolveTurn(lab.battle, a1, a2, options);
    lab.labLog.push([a1, a2]);
    return outcome;
  }

  const actor1 = actingCreature(lab.battle.p1, a1);
  const actor2 = actingCreature(lab.battle.p2, a2);
  const saved: StatSave[] = [];

  if (willStrike(a1)) {
    const correction = dualLabCorrection(
      labAffinitiesOf(lab, "p1", actor1),
      labAffinitiesOf(lab, "p2", actor2),
      true,
    );
    if (correction !== 1) {
      saved.push(saveOffense(actor1));
      scaleOffense(actor1, correction);
    }
  }
  if (willStrike(a2)) {
    const correction = dualLabCorrection(
      labAffinitiesOf(lab, "p2", actor2),
      labAffinitiesOf(lab, "p1", actor1),
      true,
    );
    if (correction !== 1) {
      saved.push(saveOffense(actor2));
      scaleOffense(actor2, correction);
    }
  }

  let outcome: TurnOutcome;
  try {
    outcome = resolveTurn(lab.battle, a1, a2, options);
  } finally {
    for (const entry of saved) restoreOffense(entry);
  }

  lab.labLog.push([a1, a2]);
  return outcome;
};

export const dualLabLiveSwitch = (): boolean => DUAL_ELEMENTS_LIVE;
