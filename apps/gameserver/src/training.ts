// E07 training ledger. Level grants reallocatable points taken from existing
// growth, never bonus stats. Live Expedition combat applies a legal ledger
// while LIVE_TRAINING_DEFAULT is true. A caller can still pass
// `{ training: true }` or `{ training: false }` to override that default.
import type { Companion, ExpeditionTrainingView } from "@wildloom/protocol";
import { maxHpFor, refStat, type Creature, type GuardType } from "./arcadeBattle.js";
import { clampLevel, inspect, materialize, type Identity } from "./ecology.js";

export const LIVE_TRAINING_DEFAULT = true;
export const TRAINING_AXES = ["hp", "atk", "def", "spAtk", "spDef"] as const;
export type TrainingAxis = (typeof TRAINING_AXES)[number];
export type AxisPoints = Record<TrainingAxis, number>;

export type TrainingUndo = {
  trained: AxisPoints;
  unspent: number;
};

export type TrainingUnit = {
  seed: number;
  trained: AxisPoints;
  unspent: number;
  /** Allocation saved by the last free respec. Restore puts it back. */
  undo?: TrainingUndo;
};

export type TrainingLedger = {
  level: number;
  /** Increments on every accepted spend, respec, restore, level or roster change. */
  revision?: number;
  units: TrainingUnit[];
};

export class TrainingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TrainingError";
  }
}

export type TrainingEdit = {
  op: unknown;
  index: unknown;
  revision: unknown;
  level: unknown;
  trained?: unknown;
  unspent?: unknown;
};

export type TrainingApplyOptions = {
  training?: boolean;
};

/** Five-stat total at level L: H + 4R = 70 + 8L. */
export const statBudget = (level: number): number => {
  const L = clampLevel(level);
  return maxHpFor(L) + 4 * refStat(L);
};

/** Reallocatable growth above the level-1 identity floor. */
export const grantedPoints = (level: number): number => 8 * (clampLevel(level) - 1);

/** Half of granted growth. Default HP spend sits on this cap. */
export const axisCap = (level: number): number => 4 * (clampLevel(level) - 1);

export function emptyAxes(): AxisPoints {
  return { hp: 0, atk: 0, def: 0, spAtk: 0, spDef: 0 };
}

export function defaultTrained(level: number): AxisPoints {
  const growth = clampLevel(level) - 1;
  return { hp: 4 * growth, atk: growth, def: growth, spAtk: growth, spDef: growth };
}

export function sumAxes(points: AxisPoints): number {
  return TRAINING_AXES.reduce((sum, axis) => sum + points[axis], 0);
}

export function innateStats(identity: Identity): AxisPoints {
  const unit = materialize(identity, 1);
  return { hp: unit.maxHp, atk: unit.atk, def: unit.def, spAtk: unit.spAtk, spDef: unit.spDef };
}

export function growthStats(identity: Identity, level: number): AxisPoints {
  const unit = materialize(identity, clampLevel(level));
  return { hp: unit.maxHp, atk: unit.atk, def: unit.def, spAtk: unit.spAtk, spDef: unit.spDef };
}

function cloneAxes(points: AxisPoints): AxisPoints {
  return { hp: points.hp, atk: points.atk, def: points.def, spAtk: points.spAtk, spDef: points.spDef };
}

function cloneUndo(undo: TrainingUndo): TrainingUndo {
  return { trained: cloneAxes(undo.trained), unspent: undo.unspent };
}

export function cloneUnit(unit: TrainingUnit): TrainingUnit {
  const next: TrainingUnit = { seed: unit.seed, trained: cloneAxes(unit.trained), unspent: unit.unspent };
  if (unit.undo) next.undo = cloneUndo(unit.undo);
  return next;
}

function ledgerRevision(ledger: TrainingLedger | undefined): number {
  return Number.isInteger(ledger?.revision) && (ledger!.revision as number) >= 0 ? (ledger!.revision as number) : 0;
}

export function cloneLedger(ledger: TrainingLedger): TrainingLedger {
  return { level: ledger.level, revision: ledgerRevision(ledger), units: ledger.units.map(cloneUnit) };
}

export function emptyLedger(level = 5): TrainingLedger {
  return { level: clampLevel(level), revision: 0, units: [] };
}

function isAxisPoints(value: unknown): value is AxisPoints {
  if (!value || typeof value !== "object") return false;
  const points = value as Record<string, unknown>;
  return TRAINING_AXES.every(axis => Number.isInteger(points[axis]) && (points[axis] as number) >= 0);
}

function spentOf(unit: TrainingUnit): number {
  return sumAxes(unit.trained) + unit.unspent;
}

export function unitLegal(unit: TrainingUnit, level: number): boolean {
  if (!Number.isInteger(unit.seed) || !Number.isInteger(unit.unspent) || unit.unspent < 0) return false;
  if (!isAxisPoints(unit.trained)) return false;
  const cap = axisCap(level);
  if (TRAINING_AXES.some(axis => unit.trained[axis] > cap)) return false;
  return spentOf(unit) === grantedPoints(level);
}

export function defaultUnit(identity: Identity, level: number): TrainingUnit {
  return { seed: identity.seed, trained: defaultTrained(level), unspent: 0 };
}

export function defaultLedger(team: readonly Identity[], level: number): TrainingLedger {
  const L = clampLevel(level);
  return { level: L, revision: 0, units: team.map(identity => defaultUnit(identity, L)) };
}

function grantUp(unit: TrainingUnit, from: number, to: number): TrainingUnit {
  const delta = to - from;
  const trained = cloneAxes(unit.trained);
  trained.hp += 4 * delta;
  trained.atk += delta;
  trained.def += delta;
  trained.spAtk += delta;
  trained.spDef += delta;
  return { seed: unit.seed, trained, unspent: unit.unspent };
}

/** Floor-scale trained points. Leftover growth stays unspent, never extra. */
export function downscaleUnit(unit: TrainingUnit, fromLevel: number, toLevel: number): TrainingUnit {
  const from = clampLevel(fromLevel);
  const to = clampLevel(toLevel);
  if (to === from) return cloneUnit(unit);
  if (to > from) return grantUp(unit, from, to);
  const fromGranted = grantedPoints(from);
  const toGranted = grantedPoints(to);
  if (fromGranted === 0 || toGranted === 0) {
    return { seed: unit.seed, trained: emptyAxes(), unspent: toGranted };
  }
  const trained = emptyAxes();
  for (const axis of TRAINING_AXES) {
    trained[axis] = Math.floor(unit.trained[axis] * toGranted / fromGranted);
  }
  const cap = axisCap(to);
  for (const axis of TRAINING_AXES) {
    if (trained[axis] > cap) trained[axis] = cap;
  }
  const spent = sumAxes(trained);
  return { seed: unit.seed, trained, unspent: toGranted - spent };
}

export function fitUnit(unit: TrainingUnit, fromLevel: number, toLevel: number): TrainingUnit {
  const from = clampLevel(fromLevel);
  const to = clampLevel(toLevel);
  if (to < from) return downscaleUnit(unit, from, to);
  if (to > from) return grantUp(unit, from, to);
  return cloneUnit(unit);
}

export function appliedStats(identity: Identity, unit: TrainingUnit, level: number): AxisPoints {
  const innate = innateStats(identity);
  const stats = emptyAxes();
  for (const axis of TRAINING_AXES) stats[axis] = innate[axis] + unit.trained[axis];
  void level;
  return stats;
}

const guardTypeFor = (def: number, spDef: number): GuardType => {
  if (def > spDef) return "physical";
  if (spDef > def) return "special";
  return "ward";
};

export function applyTraining(
  creature: Creature,
  identity: Identity,
  unit: TrainingUnit,
  earnedLevel: number,
  formatLevel: number,
): Creature {
  const fitted = fitUnit(unit, earnedLevel, formatLevel);
  const stats = appliedStats(identity, fitted, formatLevel);
  creature.level = clampLevel(formatLevel);
  creature.maxHp = stats.hp;
  creature.hp = stats.hp;
  creature.atk = stats.atk;
  creature.def = stats.def;
  creature.spAtk = stats.spAtk;
  creature.spDef = stats.spDef;
  creature.guardType = guardTypeFor(stats.def, stats.spDef);
  return creature;
}

export function trainingApplies(options: TrainingApplyOptions = {}): boolean {
  return options.training ?? LIVE_TRAINING_DEFAULT;
}

export function materializeTrained(
  identity: Identity,
  earnedLevel: number,
  unit: TrainingUnit | undefined,
  formatLevel: number,
  options: TrainingApplyOptions = {},
): Creature {
  const format = clampLevel(formatLevel);
  const creature = materialize(identity, format);
  if (!trainingApplies(options) || !unit) return creature;
  return applyTraining(creature, identity, unit, earnedLevel, format);
}

/** Journal inspect that follows the same live-training switch as combat. */
export function inspectTrained(
  identity: Identity,
  earnedLevel: number,
  unit: TrainingUnit | undefined,
  formatLevel: number,
  options: TrainingApplyOptions = {},
): Companion {
  const format = clampLevel(formatLevel);
  const creature = materializeTrained(identity, earnedLevel, unit, format, options);
  const base = inspect(identity, format);
  return {
    ...base,
    level: creature.level,
    hp: creature.hp,
    maxHp: creature.maxHp,
    atk: creature.atk,
    def: creature.def,
    spAtk: creature.spAtk,
    spDef: creature.spDef,
    guardType: creature.guardType,
    channel: creature.atk >= creature.spAtk ? "physical" : "elemental",
  };
}

export function findUnit(ledger: TrainingLedger | undefined, seed: number): TrainingUnit | undefined {
  return ledger?.units.find(unit => unit.seed === seed);
}

function parseUndo(value: unknown): TrainingUndo | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (!Number.isInteger(raw.unspent) || (raw.unspent as number) < 0) return null;
  if (!isAxisPoints(raw.trained)) return null;
  return { trained: cloneAxes(raw.trained), unspent: raw.unspent as number };
}

function parseUnit(value: unknown): TrainingUnit | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (!Number.isInteger(raw.seed) || !Number.isInteger(raw.unspent) || (raw.unspent as number) < 0) {
    return null;
  }
  if (!isAxisPoints(raw.trained)) return null;
  const unit: TrainingUnit = {
    seed: raw.seed as number,
    trained: cloneAxes(raw.trained),
    unspent: raw.unspent as number,
  };
  if (raw.undo !== undefined) {
    const undo = parseUndo(raw.undo);
    if (!undo) return null;
    unit.undo = undo;
  }
  return unit;
}

/** Missing ledgers become defaults. Present but illegal ledgers return null. */
export function readLedger(
  raw: unknown,
  team: readonly Identity[],
  level: number,
): TrainingLedger | null {
  const L = clampLevel(level);
  if (raw === undefined) return defaultLedger(team, L);
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  const recorded = value.level === undefined ? L : value.level;
  if (!Number.isInteger(recorded) || (recorded as number) < 1 || (recorded as number) > 100) return null;
  const revision = value.revision === undefined ? 0 : value.revision;
  if (!Number.isInteger(revision) || (revision as number) < 0) return null;
  if (!Array.isArray(value.units)) return null;
  const parsed: TrainingUnit[] = [];
  for (const entry of value.units) {
    const unit = parseUnit(entry);
    if (!unit || !unitLegal(unit, recorded as number)) return null;
    if (unit.undo && !unitLegal({ seed: unit.seed, trained: unit.undo.trained, unspent: unit.undo.unspent }, recorded as number)) {
      return null;
    }
    parsed.push(unit);
  }
  return syncLedger({ level: recorded as number, revision: revision as number, units: parsed }, team, L);
}

export function syncLedger(
  ledger: TrainingLedger | undefined,
  team: readonly Identity[],
  level: number,
): TrainingLedger {
  const L = clampLevel(level);
  const previous = ledger?.level ?? L;
  const units = team.map(identity => {
    const existing = ledger?.units.find(unit => unit.seed === identity.seed);
    if (!existing) return defaultUnit(identity, L);
    const fitted = fitUnit(existing, previous, L);
    const next = unitLegal(fitted, L) ? fitted : defaultUnit(identity, L);
    if (previous === L && existing.undo && unitLegal(next, L)) next.undo = cloneUndo(existing.undo);
    return next;
  });
  const revision = ledgerRevision(ledger);
  const seedsBefore = ledger?.units.map(unit => unit.seed).join(",") ?? "";
  const seedsAfter = team.map(identity => identity.seed).join(",");
  const bumped = !!ledger && (previous !== L || seedsBefore !== seedsAfter);
  return { level: L, revision: revision + (bumped ? 1 : 0), units };
}

export function allocate(
  unit: TrainingUnit,
  next: AxisPoints,
  unspent: number,
  level: number,
): TrainingUnit {
  const candidate = { seed: unit.seed, trained: cloneAxes(next), unspent };
  if (!unitLegal(candidate, level)) {
    throw new Error("Invalid training allocation");
  }
  return candidate;
}

export function conserve(
  identity: Identity,
  unit: TrainingUnit,
  level: number,
): { stats: AxisPoints; total: number; budget: number; granted: number } {
  const stats = appliedStats(identity, unit, clampLevel(level));
  return {
    stats,
    total: sumAxes(stats) + unit.unspent,
    budget: statBudget(level),
    granted: grantedPoints(level),
  };
}

export const RESPEC_COST = 0;

function readTrained(value: unknown, level: number): AxisPoints {
  if (!value || typeof value !== "object") throw new TrainingError("Invalid training allocation.");
  const raw = value as Record<string, unknown>;
  const trained = emptyAxes();
  const cap = axisCap(level);
  for (const axis of TRAINING_AXES) {
    const points = raw[axis];
    if (!Number.isInteger(points)) throw new TrainingError("Invalid training allocation.");
    if ((points as number) < 0) throw new TrainingError("Training spend cannot be negative.");
    if ((points as number) > cap) throw new TrainingError("Training exceeds the per-axis cap.");
    trained[axis] = points as number;
  }
  return trained;
}

function spendTraining(unit: TrainingUnit, trainedRaw: unknown, unspentRaw: unknown, level: number): TrainingUnit {
  if (unspentRaw !== undefined) {
    if (!Number.isInteger(unspentRaw) || (unspentRaw as number) < 0) {
      throw new TrainingError("Training spend cannot be negative.");
    }
  }
  const trained = readTrained(trainedRaw, level);
  const unspent = grantedPoints(level) - sumAxes(trained);
  if (unspent < 0) throw new TrainingError("Training spend cannot be negative.");
  try {
    return allocate(unit, trained, unspent, level);
  } catch {
    throw new TrainingError("Invalid training allocation.");
  }
}

function respecTraining(unit: TrainingUnit, identityLevel: number, identitySeed: number): TrainingUnit {
  const reset = defaultUnit({ seed: identitySeed, element: "TH" }, identityLevel);
  if (sumAxes(unit.trained) === sumAxes(reset.trained) &&
      TRAINING_AXES.every(axis => unit.trained[axis] === reset.trained[axis]) &&
      unit.unspent === reset.unspent) {
    return cloneUnit(unit);
  }
  return {
    seed: unit.seed,
    trained: cloneAxes(reset.trained),
    unspent: reset.unspent,
    undo: { trained: cloneAxes(unit.trained), unspent: unit.unspent },
  };
}

export function assertTrainingFresh(
  ledger: TrainingLedger,
  team: readonly Identity[],
  level: number,
  edit: Pick<TrainingEdit, "revision" | "level" | "index">,
): TrainingLedger {
  const synced = syncLedger(ledger, team, level);
  if (!Number.isInteger(edit.revision) || edit.revision !== ledgerRevision(synced)) {
    throw new TrainingError("Stale training edit.");
  }
  if (!Number.isInteger(edit.level) || edit.level !== synced.level) {
    throw new TrainingError("Stale training version.");
  }
  if (!Number.isInteger(edit.index) || !team[edit.index as number]) {
    throw new TrainingError("Choose a companion to train.");
  }
  return synced;
}

function restoreTraining(unit: TrainingUnit, level: number): TrainingUnit {
  if (!unit.undo) throw new TrainingError("Nothing to restore.");
  const restored = { seed: unit.seed, trained: cloneAxes(unit.undo.trained), unspent: unit.undo.unspent };
  if (!unitLegal(restored, level)) throw new TrainingError("Invalid training allocation.");
  return restored;
}

/** Host-authored journal preview. `live` reports whether combat uses the ledger. */
export function viewTrainingLedger(
  ledger: TrainingLedger | undefined,
  team: readonly Identity[],
  level: number,
  cost = RESPEC_COST,
): ExpeditionTrainingView {
  const synced = syncLedger(ledger, team, level);
  return {
    level: synced.level,
    revision: ledgerRevision(synced),
    granted: grantedPoints(synced.level),
    cap: axisCap(synced.level),
    respecCost: cost,
    live: LIVE_TRAINING_DEFAULT,
    units: team.map(identity => {
      const unit = findUnit(synced, identity.seed) ?? defaultUnit(identity, synced.level);
      const view = {
        seed: identity.seed,
        trained: cloneAxes(unit.trained),
        unspent: unit.unspent,
        innate: innateStats(identity),
        before: appliedStats(identity, unit, synced.level),
      };
      return unit.undo
        ? { ...view, undo: { trained: cloneAxes(unit.undo.trained), unspent: unit.undo.unspent } }
        : view;
    }),
  };
}

/** Validate a client training edit against the current ledger. */
export function applyTrainingEdit(
  ledger: TrainingLedger,
  team: readonly Identity[],
  level: number,
  edit: TrainingEdit,
): TrainingLedger {
  const synced = syncLedger(ledger, team, level);
  if (!Number.isInteger(edit.revision) || edit.revision !== ledgerRevision(synced)) {
    throw new TrainingError("Stale training edit.");
  }
  if (!Number.isInteger(edit.level) || edit.level !== synced.level) {
    throw new TrainingError("Stale training version.");
  }
  if (!Number.isInteger(edit.index) || !team[edit.index as number]) {
    throw new TrainingError("Choose a companion to train.");
  }
  const identity = team[edit.index as number]!;
  const unit = findUnit(synced, identity.seed) ?? defaultUnit(identity, synced.level);
  let nextUnit: TrainingUnit;
  if (edit.op === "spend") nextUnit = spendTraining(unit, edit.trained, edit.unspent, synced.level);
  else if (edit.op === "respec") nextUnit = respecTraining(unit, synced.level, identity.seed);
  else if (edit.op === "restore") nextUnit = restoreTraining(unit, synced.level);
  else throw new TrainingError("Unknown training edit.");
  return {
    level: synced.level,
    revision: ledgerRevision(synced) + 1,
    units: synced.units.map(entry => entry.seed === identity.seed ? nextUnit : cloneUnit(entry)),
  };
}
