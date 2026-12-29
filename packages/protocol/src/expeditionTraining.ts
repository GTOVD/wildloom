/** E08 training preview contract. Growth points are reallocatable; live
 * Expedition combat still uses current materialize totals unless the host
 * is called with `{ training: true }`. Initial respec is free. */

export const EXPEDITION_TRAINING_AXES = ["hp", "atk", "def", "spAtk", "spDef"] as const;
export type ExpeditionTrainingAxis = (typeof EXPEDITION_TRAINING_AXES)[number];
export type ExpeditionAxisPoints = Record<ExpeditionTrainingAxis, number>;

/** Live battles stay on current growth totals. */
export const EXPEDITION_TRAINING_LIVE = false;
/** Currency does not exist yet, so the first respec costs nothing. */
export const EXPEDITION_RESPEC_COST = 0;

export type ExpeditionTrainOp = "spend" | "respec" | "restore";

export type ExpeditionTrainingUndo = {
  trained: ExpeditionAxisPoints;
  unspent: number;
};

export type ExpeditionTrainingUnitView = {
  seed: number;
  trained: ExpeditionAxisPoints;
  unspent: number;
  innate: ExpeditionAxisPoints;
  before: ExpeditionAxisPoints;
  undo?: ExpeditionTrainingUndo;
};

export type ExpeditionTrainingView = {
  level: number;
  revision: number;
  granted: number;
  cap: number;
  respecCost: number;
  live: boolean;
  units: ExpeditionTrainingUnitView[];
};

export function emptyTrainingAxes(): ExpeditionAxisPoints {
  return { hp: 0, atk: 0, def: 0, spAtk: 0, spDef: 0 };
}

export function cloneTrainingAxes(points: ExpeditionAxisPoints): ExpeditionAxisPoints {
  return { hp: points.hp, atk: points.atk, def: points.def, spAtk: points.spAtk, spDef: points.spDef };
}

export function sumTrainingAxes(points: ExpeditionAxisPoints): number {
  return EXPEDITION_TRAINING_AXES.reduce((sum, axis) => sum + points[axis], 0);
}

export function previewTrainingStats(
  innate: ExpeditionAxisPoints,
  trained: ExpeditionAxisPoints,
): ExpeditionAxisPoints {
  const stats = emptyTrainingAxes();
  for (const axis of EXPEDITION_TRAINING_AXES) stats[axis] = innate[axis] + trained[axis];
  return stats;
}

export function remainingTrainingPoints(granted: number, trained: ExpeditionAxisPoints): number {
  return granted - sumTrainingAxes(trained);
}

/** Default growth allocation used by a ledger reset. */
export function defaultTrainingAxes(level: number): ExpeditionAxisPoints {
  const growth = Math.max(0, Math.min(100, Math.trunc(level)) - 1);
  return { hp: 4 * growth, atk: growth, def: growth, spAtk: growth, spDef: growth };
}

export const TRAINING_AXIS_LABELS: Record<ExpeditionTrainingAxis, string> = {
  hp: "Health",
  atk: "Attack",
  def: "Defense",
  spAtk: "Sp. attack",
  spDef: "Sp. defense",
};
