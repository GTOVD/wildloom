// E05 dual-element trial. Two affinities combine by geometric mean of the
// live single-affinity chart, plus at most one same-element affinity bonus.
// Live Expedition 1v1 stays on arcadeBattle typeMultiplier unless a caller
// opts in. DUAL_ELEMENTS_LIVE remains false after the pair evaluation.
import {
  AFFINITY, ELEMENTS, typeMultiplier, type Element,
} from "./arcadeBattle.js";

/** Format switch. Default live 1v1 ignores secondary affinities. */
export const DUAL_ELEMENTS_LIVE = false;

export const DUAL_MULT_MIN = 2 / 3;
export const DUAL_MULT_MAX = 1.5;
export const SINGLE_RESIST = 1 / 1.25;
export const SINGLE_WEAK = 1.25;
/** Product of two live resistances. Forbidden as a dual-type result. */
export const UNRESTRICTED_DOUBLE_RESIST = SINGLE_RESIST * SINGLE_RESIST;
/** Product of two live advantages. Outside the dual clamp. */
export const UNRESTRICTED_DOUBLE_WEAK = SINGLE_WEAK * SINGLE_WEAK;

export interface AffinitySet {
  primary: Element;
  secondary?: Element;
}

export interface DualMatchup {
  multiplier: number;
  geometricMean: number;
  singles: number[];
  unrestrictedProduct: number;
  clamped: boolean;
  doubleResistance: boolean;
  reason: string;
}

export interface PairRow {
  attacker: string;
  defender: string;
  attackerCount: number;
  defenderCount: number;
  multiplier: number;
  geometricMean: number;
  unrestrictedProduct: number;
  doubleResistance: boolean;
  clamped: boolean;
}

export interface PairEvaluation {
  live: boolean;
  pairCount: number;
  rowCount: number;
  min: number;
  max: number;
  doubleResistanceCount: number;
  unrestrictedProductEscapes: number;
  clampBoundCount: number;
  singleFallbackMismatches: number;
  rows: PairRow[];
}

const EPS = 1e-12;

export const clampDualMultiplier = (value: number): number =>
  Math.min(DUAL_MULT_MAX, Math.max(DUAL_MULT_MIN, value));

export const geometricMean = (values: readonly number[]): number => {
  if (values.length === 0) return 1;
  let product = 1;
  for (const value of values) product *= value;
  return product ** (1 / values.length);
};

export const affinitiesOf = (set: AffinitySet): Element[] => {
  if (!set.secondary || set.secondary === set.primary) return [set.primary];
  return [set.primary, set.secondary];
};

export const affinityLabel = (set: AffinitySet): string => {
  const list = affinitiesOf(set);
  return list.length === 1 ? list[0]! : `${list[0]}/${list[1]}`;
};

export const dualPairs = (): Array<readonly [Element, Element]> => {
  const pairs: Array<readonly [Element, Element]> = [];
  for (let i = 0; i < ELEMENTS.length; i++) {
    for (let j = i + 1; j < ELEMENTS.length; j++) {
      pairs.push([ELEMENTS[i]!, ELEMENTS[j]!]);
    }
  }
  return pairs;
};

const singlesOf = (attacker: AffinitySet, defender: AffinitySet): number[] => {
  const singles: number[] = [];
  for (const att of affinitiesOf(attacker)) {
    for (const def of affinitiesOf(defender)) {
      singles.push(typeMultiplier(att, def));
    }
  }
  return singles;
};

const isResist = (value: number): boolean => value < 1 - EPS;

export const dualMatchup = (attacker: AffinitySet, defender: AffinitySet): DualMatchup => {
  const singles = singlesOf(attacker, defender);
  const unrestrictedProduct = singles.reduce((product, value) => product * value, 1);
  const mean = geometricMean(singles);
  const multiplier = clampDualMultiplier(mean);
  const resistCount = singles.filter(isResist).length;
  const doubleResistance = resistCount >= 2 && affinitiesOf(defender).length === 2;
  const reason = affinitiesOf(attacker).length === 1 && affinitiesOf(defender).length === 1
    ? "single-affinity fallback"
    : doubleResistance
      ? "restricted double resistance via geometric mean"
      : "geometric mean of single-affinity multipliers";
  return {
    multiplier,
    geometricMean: mean,
    singles,
    unrestrictedProduct,
    clamped: Math.abs(multiplier - mean) > EPS,
    doubleResistance,
    reason,
  };
};

export const dualTypeMultiplier = (attacker: AffinitySet, defender: AffinitySet): number =>
  dualMatchup(attacker, defender).multiplier;

/** Elemental hits take AFFINITY once when the strike affinity is owned. */
export const affinityBonus = (
  strikeAffinity: Element,
  attacker: AffinitySet,
  physical: boolean,
): number => {
  if (physical) return 1;
  return affinitiesOf(attacker).includes(strikeAffinity) ? AFFINITY : 1;
};

export const dualStrikeFactor = (
  attacker: AffinitySet,
  defender: AffinitySet,
  physical: boolean,
  strikeAffinity: Element = attacker.primary,
): number => dualTypeMultiplier(attacker, defender) * affinityBonus(strikeAffinity, attacker, physical);

/** Host lookup. Default live 1v1 ignores secondary affinities. */
export const hostTypeMultiplier = (
  attacker: AffinitySet,
  defender: AffinitySet,
  options: { dual?: boolean } = {},
): number => {
  const dual = options.dual ?? DUAL_ELEMENTS_LIVE;
  if (!dual) return typeMultiplier(attacker.primary, defender.primary);
  return dualTypeMultiplier(attacker, defender);
};

const asSet = (primary: Element, secondary?: Element): AffinitySet =>
  secondary ? { primary, secondary } : { primary };

const rowOf = (attacker: AffinitySet, defender: AffinitySet): PairRow => {
  const match = dualMatchup(attacker, defender);
  return {
    attacker: affinityLabel(attacker),
    defender: affinityLabel(defender),
    attackerCount: affinitiesOf(attacker).length,
    defenderCount: affinitiesOf(defender).length,
    multiplier: match.multiplier,
    geometricMean: match.geometricMean,
    unrestrictedProduct: match.unrestrictedProduct,
    doubleResistance: match.doubleResistance,
    clamped: match.clamped,
  };
};

/** Evaluate every single, mixed and dual pairing on the live ten-element chart. */
export const evaluateEveryPair = (): PairEvaluation => {
  const pairs = dualPairs();
  const rows: PairRow[] = [];

  for (const att of ELEMENTS) {
    for (const def of ELEMENTS) {
      rows.push(rowOf(asSet(att), asSet(def)));
    }
  }
  for (const att of ELEMENTS) {
    for (const [a, b] of pairs) {
      rows.push(rowOf(asSet(att), asSet(a, b)));
    }
  }
  for (const [a, b] of pairs) {
    for (const def of ELEMENTS) {
      rows.push(rowOf(asSet(a, b), asSet(def)));
    }
  }
  for (const [a1, a2] of pairs) {
    for (const [d1, d2] of pairs) {
      rows.push(rowOf(asSet(a1, a2), asSet(d1, d2)));
    }
  }

  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  let doubleResistanceCount = 0;
  let unrestrictedProductEscapes = 0;
  let clampBoundCount = 0;
  let singleFallbackMismatches = 0;

  for (const row of rows) {
    min = Math.min(min, row.multiplier);
    max = Math.max(max, row.multiplier);
    if (row.doubleResistance) doubleResistanceCount++;
    if (row.unrestrictedProduct < DUAL_MULT_MIN - EPS || row.unrestrictedProduct > DUAL_MULT_MAX + EPS) {
      unrestrictedProductEscapes++;
    }
    if (row.clamped) clampBoundCount++;
    if (row.attackerCount === 1 && row.defenderCount === 1) {
      const live = typeMultiplier(row.attacker as Element, row.defender as Element);
      if (Math.abs(row.multiplier - live) > EPS) singleFallbackMismatches++;
    }
  }

  return {
    live: DUAL_ELEMENTS_LIVE,
    pairCount: pairs.length,
    rowCount: rows.length,
    min,
    max,
    doubleResistanceCount,
    unrestrictedProductEscapes,
    clampBoundCount,
    singleFallbackMismatches,
    rows,
  };
};

export const summarizePairEvaluation = (evaluation: PairEvaluation = evaluateEveryPair()): string =>
  [
    `E05 dual pairs: ${evaluation.pairCount} unordered dual types, ${evaluation.rowCount} matchups.`,
    `Multiplier range ${evaluation.min.toFixed(6)}–${evaluation.max.toFixed(6)}; clamp binds ${evaluation.clampBoundCount} times.`,
    `Double-resistance rows ${evaluation.doubleResistanceCount}; unrestricted products outside [${DUAL_MULT_MIN}, ${DUAL_MULT_MAX}]: ${evaluation.unrestrictedProductEscapes}.`,
    `Single-element fallback mismatches: ${evaluation.singleFallbackMismatches}. Live switch ${evaluation.live}.`,
  ].join(" ");
