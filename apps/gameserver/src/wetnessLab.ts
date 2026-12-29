// D05 opt-in wetness lab. Live Expedition combat never imports this module.
// Callers must pass `{ wetnessLab: true }`. Default live hunts stay on
// resolveTurn. D04 relaxation lives in packages/combat/src/wetness.ts.
//
// Principle: ion-rich water carries current; very pure water does not.
// Mechanism: a Volt Strike multiplies by 1 + ION_TRANSFER * W when the
// defender's water is ion-rich. W is D04 wetness in [0, 1].
// Exception: ion-poor water, W = 0, or a non-Volt Strike leaves transfer at 1.
// Counter: Dry spends the turn, sets W to DRY_TARGET, and deals no Strike.
import {
  ambientWetness, boundWetness, relaxWetness,
} from "@wildloom/combat";
import {
  ACTIONS, STATUS_FAMILY, activeOf, aiChooseAction, buildTeam, createBattle,
  resolveTurn,
  type Action, type BattleState, type Creature, type Element, type TurnOutcome,
} from "./arcadeBattle.js";

export const LIVE_WETNESS_LAB_DEFAULT = false;

/** Extra electrical transfer at wetness 1 in ion-rich water. */
export const ION_TRANSFER = 0.20;

/** Dry clears wetness to this target, before humidity relaxation. */
export const DRY_TARGET = 0;

export const ELECTRICAL_ELEMENT: Element = "Volt";

export type LabAction = Action | "dry";

export interface WetnessLabOptions {
  wetnessLab?: boolean;
  humidity?: number;
  ionRich?: boolean;
  p1Wetness?: number;
  p2Wetness?: number;
}

export interface WetnessLabBattle {
  battle: BattleState;
  enabled: boolean;
  humidity: number;
  ionRich: boolean;
  p1Wetness: number[];
  p2Wetness: number[];
  labLog: [LabAction, LabAction][];
}

export interface WetnessSeatScore {
  voltSeat: "p1" | "p2";
  wet: boolean;
  seeds: number;
  voltWins: number;
  foeWins: number;
  draws: number;
  voltScore: number;
  meanOpeningDamage: number;
}

export interface WetnessMirrorReport {
  seeds: number;
  pairing: "Volt vs Stone";
  dry: { p1Volt: WetnessSeatScore; p2Volt: WetnessSeatScore };
  wet: { p1Volt: WetnessSeatScore; p2Volt: WetnessSeatScore };
  dryVoltScore: number;
  wetVoltScore: number;
  voltBenefit: number;
  openingDamageDry: number;
  openingDamageWet: number;
  tideOpeningDry: number;
  tideOpeningWet: number;
  stoneDryOnceVoltScore: number;
  stoneGuardOnceVoltScore: number;
}

function fail(message: string): never {
  throw new Error(message);
}

const fillWetness = (team: Creature[], value: number): number[] =>
  team.map(() => boundWetness(value));

const sideWetness = (lab: WetnessLabBattle, side: "p1" | "p2"): number[] =>
  side === "p1" ? lab.p1Wetness : lab.p2Wetness;

export const activeWetness = (lab: WetnessLabBattle, side: "p1" | "p2"): number => {
  const values = sideWetness(lab, side);
  return values[lab.battle[side].activeIndex] ?? values[0] ?? 0;
};

/**
 * Electrical transfer multiplier. Ion-rich wetness raises Volt Strikes.
 * Pure water, dry targets and non-Volt Strikes keep multiplier 1.
 */
export const electricalTransfer = (
  attacker: Element,
  defenderWetness: number,
  ionRich: boolean,
): number => {
  if (attacker !== ELECTRICAL_ELEMENT) return 1;
  if (!ionRich) return 1;
  return 1 + ION_TRANSFER * boundWetness(defenderWetness);
};

const isLabAction = (value: unknown): value is LabAction =>
  value === "dry" || (typeof value === "string" && (ACTIONS as readonly string[]).includes(value));

const liveWhenOff = (action: LabAction): Action => {
  if (action === "dry") fail("dry is a lab action");
  if (!isLabAction(action)) fail(`unknown lab action ${String(action)}`);
  return action;
};

const toLiveAction = (action: LabAction, enabled: boolean): Action => {
  if (!isLabAction(action)) fail(`unknown lab action ${String(action)}`);
  if (action !== "dry") return action;
  if (!enabled) fail("dry is a lab action");
  return "setup";
};

interface StatSave {
  atk: number;
  spAtk: number;
}

const saveOffense = (creature: Creature): StatSave => ({
  atk: creature.atk,
  spAtk: creature.spAtk,
});

const restoreOffense = (creature: Creature, saved: StatSave): void => {
  creature.atk = saved.atk;
  creature.spAtk = saved.spAtk;
};

const scaleOffense = (creature: Creature, mult: number): void => {
  if (mult === 1) return;
  creature.atk *= mult;
  creature.spAtk *= mult;
};

const relaxTeam = (values: number[], humidity: number): void => {
  for (let i = 0; i < values.length; i++) {
    values[i] = relaxWetness(values[i] ?? 0, humidity, 1);
  }
};

export const createWetnessLab = (
  seed: number,
  p1Name: string,
  p1Team: Creature[],
  p2Name: string,
  p2Team: Creature[],
  options: WetnessLabOptions = {},
): WetnessLabBattle => {
  const enabled = options.wetnessLab === true;
  const humidity = ambientWetness(options.humidity ?? (enabled ? 1 : 0));
  const start1 = boundWetness(options.p1Wetness ?? humidity);
  const start2 = boundWetness(options.p2Wetness ?? humidity);
  return {
    battle: createBattle(seed, p1Name, p1Team, p2Name, p2Team),
    enabled,
    humidity,
    ionRich: options.ionRich !== false,
    p1Wetness: fillWetness(p1Team, start1),
    p2Wetness: fillWetness(p2Team, start2),
    labLog: [],
  };
};

export const resolveWetnessLabTurn = (
  lab: WetnessLabBattle,
  a1: LabAction,
  a2: LabAction,
): TurnOutcome => {
  if (!lab.enabled) {
    return resolveTurn(lab.battle, liveWhenOff(a1), liveWhenOff(a2));
  }

  const live1 = toLiveAction(a1, true);
  const live2 = toLiveAction(a2, true);
  const start1 = activeOf(lab.battle, "p1");
  const start2 = activeOf(lab.battle, "p2");
  const index1 = lab.battle.p1.activeIndex;
  const index2 = lab.battle.p2.activeIndex;
  const boosts1 = lab.battle.p1.boosts;
  const boosts2 = lab.battle.p2.boosts;
  const wet1 = lab.p1Wetness[index1] ?? 0;
  const wet2 = lab.p2Wetness[index2] ?? 0;
  const saved1 = saveOffense(start1);
  const saved2 = saveOffense(start2);

  scaleOffense(start1, electricalTransfer(start1.element, wet2, lab.ionRich));
  scaleOffense(start2, electricalTransfer(start2.element, wet1, lab.ionRich));

  let outcome: TurnOutcome;
  try {
    outcome = resolveTurn(lab.battle, live1, live2);
  } finally {
    restoreOffense(start1, saved1);
    restoreOffense(start2, saved2);
  }

  lab.labLog.push([a1, a2]);
  const lines = outcome.lines;

  const finishDry = (side: "p1" | "p2", action: LabAction, actor: Creature, index: number, boostsBefore: number): void => {
    if (action !== "dry") return;
    const state = lab.battle[side];
    if (state.boosts > boostsBefore) state.boosts = boostsBefore;
    state.lastAction = null;
    const values = sideWetness(lab, side);
    const before = values[index] ?? 0;
    values[index] = boundWetness(DRY_TARGET);
    lines.push(`${actor.name} dries: wetness ${before.toFixed(2)} → ${(values[index] ?? 0).toFixed(2)}. Dry spends the turn.`);
  };

  finishDry("p1", a1, start1, index1, boosts1);
  finishDry("p2", a2, start2, index2, boosts2);

  relaxTeam(lab.p1Wetness, lab.humidity);
  relaxTeam(lab.p2Wetness, lab.humidity);

  const after1 = activeOf(lab.battle, "p1");
  const after2 = activeOf(lab.battle, "p2");
  outcome.p1Hp = Math.max(0, Math.round(after1.hp));
  outcome.p2Hp = Math.max(0, Math.round(after2.hp));
  outcome.p1Name = after1.name;
  outcome.p2Name = after2.name;
  outcome.p1MaxHp = after1.maxHp;
  outcome.p2MaxHp = after2.maxHp;
  outcome.p1Active = lab.battle.p1.activeIndex;
  outcome.p2Active = lab.battle.p2.activeIndex;
  return outcome;
};

const withElement = (creature: Creature, element: Element): Creature => ({
  ...creature,
  element,
  statusFamily: STATUS_FAMILY[element],
  statuses: [],
});

const makeLab = (
  seed: number,
  voltSeat: "p1" | "p2",
  foe: Element,
  wet: boolean,
): WetnessLabBattle => {
  const volt = withElement(buildTeam(seed, "volt", 5, ["Volt"], 1)[0]!, "Volt");
  const other = withElement(buildTeam(seed + 17, "foe", 5, ["Foe"], 1)[0]!, foe);
  const humidity = wet ? 1 : 0;
  const options: WetnessLabOptions = {
    wetnessLab: true, humidity, ionRich: true, p1Wetness: humidity, p2Wetness: humidity,
  };
  return voltSeat === "p1"
    ? createWetnessLab(seed, "A", [volt], "B", [other], options)
    : createWetnessLab(seed, "A", [other], "B", [volt], options);
};

const openingDamage = (
  seed: number,
  voltSeat: "p1" | "p2",
  foe: Element,
  wet: boolean,
): number => {
  const lab = makeLab(seed, voltSeat, foe, wet);
  const foeSide = voltSeat === "p1" ? "p2" : "p1";
  const before = lab.battle[foeSide].team[0]!.hp;
  if (voltSeat === "p1") resolveWetnessLabTurn(lab, "strike", "strike");
  else resolveWetnessLabTurn(lab, "strike", "strike");
  return before - lab.battle[foeSide].team[0]!.hp;
};

const playSeat = (
  seed: number,
  voltSeat: "p1" | "p2",
  foe: Element,
  wet: boolean,
  foeFirst: LabAction = "strike",
): "volt" | "foe" | "draw" => {
  const lab = makeLab(seed, voltSeat, foe, wet);
  if (voltSeat === "p1") resolveWetnessLabTurn(lab, "strike", foeFirst);
  else resolveWetnessLabTurn(lab, foeFirst, "strike");
  while (!lab.battle.over && lab.battle.turn < 65) {
    resolveWetnessLabTurn(lab, "strike", "strike");
  }
  if (!lab.battle.over) fail(`wetness lab seed ${seed} did not terminate`);
  if (lab.battle.result === "draw") return "draw";
  const voltWon = (voltSeat === "p1" && lab.battle.result === "p1")
    || (voltSeat === "p2" && lab.battle.result === "p2");
  return voltWon ? "volt" : "foe";
};

const scoreSeat = (
  seeds: number,
  voltSeat: "p1" | "p2",
  wet: boolean,
): WetnessSeatScore => {
  let voltWins = 0;
  let foeWins = 0;
  let draws = 0;
  let opening = 0;
  for (let seed = 0; seed < seeds; seed++) {
    const result = playSeat(1000 + seed, voltSeat, "Stone", wet);
    if (result === "volt") voltWins++;
    else if (result === "foe") foeWins++;
    else draws++;
    opening += openingDamage(1000 + seed, voltSeat, "Stone", wet);
  }
  return {
    voltSeat,
    wet,
    seeds,
    voltWins,
    foeWins,
    draws,
    voltScore: (voltWins + 0.5 * draws) / seeds,
    meanOpeningDamage: opening / seeds,
  };
};

const meanOpening = (seeds: number, foe: Element, wet: boolean): number => {
  let total = 0;
  for (let seed = 0; seed < seeds; seed++) {
    total += openingDamage(1000 + seed, "p1", foe, wet);
    total += openingDamage(1000 + seed, "p2", foe, wet);
  }
  return total / (2 * seeds);
};

const policyScore = (seeds: number, first: LabAction): number => {
  let total = 0;
  for (const voltSeat of ["p1", "p2"] as const) {
    let voltWins = 0;
    let draws = 0;
    for (let seed = 0; seed < seeds; seed++) {
      const result = playSeat(1000 + seed, voltSeat, "Stone", true, first);
      if (result === "volt") voltWins++;
      else if (result === "draw") draws++;
    }
    total += (voltWins + 0.5 * draws) / seeds;
  }
  return total / 2;
};

/** Always-strike Volt vs Stone, both seats, dry and ion-rich wet. */
export const simulateWetnessLab = (seeds = 64): WetnessMirrorReport => {
  const dryP1 = scoreSeat(seeds, "p1", false);
  const dryP2 = scoreSeat(seeds, "p2", false);
  const wetP1 = scoreSeat(seeds, "p1", true);
  const wetP2 = scoreSeat(seeds, "p2", true);
  const dryVoltScore = 0.5 * (dryP1.voltScore + dryP2.voltScore);
  const wetVoltScore = 0.5 * (wetP1.voltScore + wetP2.voltScore);
  return {
    seeds,
    pairing: "Volt vs Stone",
    dry: { p1Volt: dryP1, p2Volt: dryP2 },
    wet: { p1Volt: wetP1, p2Volt: wetP2 },
    dryVoltScore,
    wetVoltScore,
    voltBenefit: wetVoltScore - dryVoltScore,
    openingDamageDry: 0.5 * (dryP1.meanOpeningDamage + dryP2.meanOpeningDamage),
    openingDamageWet: 0.5 * (wetP1.meanOpeningDamage + wetP2.meanOpeningDamage),
    tideOpeningDry: meanOpening(seeds, "Tide", false),
    tideOpeningWet: meanOpening(seeds, "Tide", true),
    stoneDryOnceVoltScore: policyScore(seeds, "dry"),
    stoneGuardOnceVoltScore: policyScore(seeds, "guard"),
  };
};

export const liveLabAiTurn = (lab: WetnessLabBattle): TurnOutcome =>
  resolveWetnessLabTurn(
    lab,
    aiChooseAction(lab.battle, "p1"),
    aiChooseAction(lab.battle, "p2"),
  );
