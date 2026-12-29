// E13 isolated cooldown experiment. Compare no cooldown, one-turn cooldown
// and repetition decay on E11 loadouts. Live Expedition combat never imports
// this module; resolveTurn stays on Strike/Guard/Setup/Switch with no extra
// cooldown. Every policy must leave at least one legal action. Skip/pass is
// rejected. Equipped Slam/Blast/Brace resolve through the live Strike/Guard
// path with `liveMoveFromDraft` scales; this module does not change live turns.

import {
  BEGINNER_LOADOUT_ACTIONS,
  EXPEDITION_CUSTOM_MOVES_LIVE,
  GUARD_BRACE_TEMPLATE,
  PHYSICAL_SLAM_TEMPLATE,
  PULSE_BLAST_TEMPLATE,
  expectedExpeditionMoveSwing,
  liveActionForMove,
  liveMoveFromDraft,
  parseStoredLoadout,
  type ExpeditionMoveDraft,
  type ExpeditionStoredLoadout,
} from "@wildloom/protocol";
import {
  GUARD_DECAY, OVERTIME_TURN, activeOf, buildTeam, createBattle, resolveTurn,
  type Action, type ActionChoice, type BattleState, type Creature, type TurnOutcome,
} from "./arcadeBattle.js";

export const LIVE_COOLDOWN_POLICY = "none" as const;
export const COOLDOWN_POLICIES = ["none", "one-turn", "repetition-decay"] as const;
export type CooldownPolicy = (typeof COOLDOWN_POLICIES)[number];

/** Same consecutive-use factor as live Guard decay. All moves stay legal. */
export const REPETITION_DECAY = GUARD_DECAY;
export const COOLDOWN_RULES = "expedition.cooldown.experiment.v1" as const;
export const DOMINANT_SHARE = 0.6;
export const E13_SEEDS = 64;
export const E13_SEED_START = 0;
export const E13_LEVEL = 5;

export const SKIP_TOKENS = ["skip", "pass", "wait", "none", ""] as const;

export class CooldownError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CooldownError";
  }
}

export type RequestPolicy = "spam" | "mixed";
export type FormatId = "1v1" | "3v3";
export type LoadoutId = "beginner" | "pair" | "trio" | "eight";

export interface CooldownMove {
  id: string;
  liveAction: Action;
  swing: number;
}

export interface CooldownSideState {
  loadout: ExpeditionStoredLoadout;
  lastMoveId: string | null;
  streak: number;
  cooling: Record<string, number>;
}

export interface CooldownBattle {
  rules: typeof COOLDOWN_RULES;
  policy: CooldownPolicy;
  battle: BattleState;
  p1: CooldownSideState;
  p2: CooldownSideState;
  forcedSkips: number;
  minLegal: number;
}

export interface TurnTrace {
  outcome: TurnOutcome;
  p1Move: string;
  p2Move: string;
  p1Legal: string[];
  p2Legal: string[];
  p1Dead: boolean;
  p2Dead: boolean;
  inert: boolean;
}

export interface PolicySample {
  policy: CooldownPolicy;
  loadout: LoadoutId;
  format: FormatId;
  request: RequestPolicy;
  matches: number;
  medianTurns: number;
  meanTurns: number;
  drawRate: number;
  deadTurnRate: number;
  inertTurnRate: number;
  forcedSkips: number;
  minLegal: number;
  topMove: string;
  topShare: number;
  dominant: boolean;
}

export interface CooldownReport {
  rules: typeof COOLDOWN_RULES;
  livePolicy: typeof LIVE_COOLDOWN_POLICY;
  customMovesLive: boolean;
  seeds: number;
  seedStart: number;
  samples: PolicySample[];
}

const STALL_BOUND = OVERTIME_TURN + 12;
const SWITCH_ID = "switch";

const slam = (id: string, power = 55, accuracy = 90, pierce = 0.1): ExpeditionMoveDraft => ({
  ...PHYSICAL_SLAM_TEMPLATE,
  move_id: id,
  display_title: "Slam",
  base_power: power,
  accuracy,
  pierce,
});

const blast = (id: string, power = 55, accuracy = 90, pierce = 0.2): ExpeditionMoveDraft => ({
  ...PULSE_BLAST_TEMPLATE,
  move_id: id,
  display_title: "Blast",
  base_power: power,
  accuracy,
  pierce,
});

const brace = (id: string, guard = 38): ExpeditionMoveDraft => ({
  ...GUARD_BRACE_TEMPLATE,
  move_id: id,
  display_title: "Brace",
  guard_value: guard,
});

export const LOADOUTS: Record<LoadoutId, ExpeditionStoredLoadout> = {
  beginner: { schema: "expedition.loadout.v1", preset: "beginner", moves: [] },
  pair: parseStoredLoadout({
    preset: "custom",
    moves: [slam("e13.slam.pair"), brace("e13.brace.pair")],
  }),
  trio: parseStoredLoadout({
    preset: "custom",
    moves: [slam("e13.slam.trio"), blast("e13.blast.trio"), brace("e13.brace.trio")],
  }),
  eight: parseStoredLoadout({
    preset: "custom",
    moves: [
      slam("e13.slam.a", 25, 70, 0),
      slam("e13.slam.b", 25, 70, 0),
      slam("e13.slam.c", 25, 70, 0),
      blast("e13.blast.a", 25, 70, 0.05),
      blast("e13.blast.b", 25, 70, 0.05),
      brace("e13.brace.a", 16),
      brace("e13.brace.b", 16),
      brace("e13.brace.c", 16),
    ],
  }),
};

const emptySide = (loadout: ExpeditionStoredLoadout): CooldownSideState => ({
  loadout,
  lastMoveId: null,
  streak: 0,
  cooling: {},
});

const livingBench = (battle: BattleState, side: "p1" | "p2"): boolean =>
  battle[side].team.some((creature, index) =>
    index !== battle[side].activeIndex && creature.hp > 0);

const beginnerMoves = (): CooldownMove[] =>
  BEGINNER_LOADOUT_ACTIONS.map((action) => ({
    id: action,
    liveAction: action,
    swing: action === "strike" ? 26 : action === "guard" ? 38 : 0,
  }));

export const movesOf = (loadout: ExpeditionStoredLoadout): CooldownMove[] => {
  if (loadout.preset === "beginner") return beginnerMoves();
  return loadout.moves.map((move) => ({
    id: move.move_id,
    liveAction: liveActionForMove(move.kind),
    swing: expectedExpeditionMoveSwing(move),
  }));
};

const catalogFor = (
  battle: BattleState,
  side: "p1" | "p2",
  loadout: ExpeditionStoredLoadout,
): CooldownMove[] => {
  const moves = movesOf(loadout);
  if (loadout.preset === "custom" && livingBench(battle, side)) {
    moves.push({ id: SWITCH_ID, liveAction: "switch", swing: 0 });
  }
  if (loadout.preset === "beginner" && !livingBench(battle, side)) {
    return moves.filter((move) => move.id !== "switch");
  }
  return moves;
};

const coolingLeft = (state: CooldownSideState, id: string): number =>
  state.cooling[id] ?? 0;

export const legalMoves = (
  experiment: CooldownBattle,
  side: "p1" | "p2",
): CooldownMove[] => {
  const catalog = catalogFor(experiment.battle, side, experiment[side].loadout);
  if (catalog.length === 0) {
    throw new CooldownError("loadout has no actions");
  }
  if (experiment.policy !== "one-turn") return catalog;
  const open = catalog.filter((move) => coolingLeft(experiment[side], move.id) <= 0);
  // Safety valve: never empty the legal set and never skip the turn.
  return open.length > 0 ? open : catalog;
};

export const rejectForcedSkip = (choice: unknown): void => {
  if (choice === null || choice === undefined) {
    throw new CooldownError("forced skipped turns are rejected");
  }
  if (typeof choice === "string" && (SKIP_TOKENS as readonly string[]).includes(choice.trim().toLowerCase())) {
    throw new CooldownError("forced skipped turns are rejected");
  }
};

const moveById = (catalog: CooldownMove[], id: string): CooldownMove | undefined =>
  catalog.find((move) => move.id === id);

export const parseCooldownMove = (
  experiment: CooldownBattle,
  side: "p1" | "p2",
  choice: unknown,
): CooldownMove => {
  rejectForcedSkip(choice);
  if (typeof choice !== "string" || !choice.trim()) {
    throw new CooldownError("cooldown move must be a move id");
  }
  const legal = legalMoves(experiment, side);
  const found = moveById(legal, choice);
  if (!found) {
    throw new CooldownError(`move ${choice} is not a legal action`);
  }
  return found;
};

export const defaultLegalMove = (legal: readonly CooldownMove[]): CooldownMove => {
  const strike = legal.find((move) => move.liveAction === "strike");
  const fallback = strike ?? legal[0];
  if (!fallback) throw new CooldownError("forced skipped turns are rejected");
  return fallback;
};

const choiceFor = (loadout: ExpeditionStoredLoadout, move: CooldownMove): ActionChoice => {
  if (loadout.preset !== "custom" || move.id === SWITCH_ID) return move.liveAction;
  const draft = loadout.moves.find((entry) => entry.move_id === move.id);
  if (!draft) return move.liveAction;
  return { move: move.liveAction, custom: liveMoveFromDraft(draft) };
};

const decayMultiplier = (state: CooldownSideState, moveId: string, policy: CooldownPolicy): number => {
  if (policy !== "repetition-decay") return 1;
  const streak = state.lastMoveId === moveId ? state.streak : 0;
  return (1 - REPETITION_DECAY) ** streak;
};

interface StatSave {
  atk: number;
  def: number;
  spAtk: number;
  spDef: number;
}

const saveStats = (creature: Creature): StatSave => ({
  atk: creature.atk, def: creature.def, spAtk: creature.spAtk, spDef: creature.spDef,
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

const tickCooling = (state: CooldownSideState): void => {
  for (const id of Object.keys(state.cooling)) {
    const next = Math.max(0, (state.cooling[id] ?? 0) - 1);
    if (next === 0) delete state.cooling[id];
    else state.cooling[id] = next;
  }
};

const rememberMove = (state: CooldownSideState, moveId: string, policy: CooldownPolicy): void => {
  tickCooling(state);
  if (policy === "one-turn") state.cooling[moveId] = 1;
  state.streak = state.lastMoveId === moveId ? state.streak + 1 : 1;
  state.lastMoveId = moveId;
};

const snapshotHp = (battle: BattleState): string =>
  [...battle.p1.team, ...battle.p2.team].map((creature) => creature.hp).join(",");

export const createCooldownBattle = (
  seed: number,
  p1Team: Creature[],
  p2Team: Creature[],
  options: {
    policy?: CooldownPolicy;
    p1Loadout?: ExpeditionStoredLoadout;
    p2Loadout?: ExpeditionStoredLoadout;
  } = {},
): CooldownBattle => ({
  rules: COOLDOWN_RULES,
  policy: options.policy ?? LIVE_COOLDOWN_POLICY,
  battle: createBattle(seed, "A", p1Team, "B", p2Team),
  p1: emptySide(options.p1Loadout ?? LOADOUTS.beginner),
  p2: emptySide(options.p2Loadout ?? LOADOUTS.beginner),
  forcedSkips: 0,
  minLegal: Number.POSITIVE_INFINITY,
});

export const resolveCooldownTurn = (
  experiment: CooldownBattle,
  a1: unknown,
  a2: unknown,
): TurnTrace => {
  if (experiment.battle.over) {
    return {
      outcome: resolveTurn(experiment.battle, "strike", "strike"),
      p1Move: "",
      p2Move: "",
      p1Legal: [],
      p2Legal: [],
      p1Dead: false,
      p2Dead: false,
      inert: true,
    };
  }

  try {
    rejectForcedSkip(a1);
    rejectForcedSkip(a2);
  } catch (error) {
    experiment.forcedSkips += 1;
    throw error;
  }

  const legal1 = legalMoves(experiment, "p1");
  const legal2 = legalMoves(experiment, "p2");
  experiment.minLegal = Math.min(experiment.minLegal, legal1.length, legal2.length);
  if (legal1.length < 1 || legal2.length < 1) {
    throw new CooldownError("forced skipped turns are rejected");
  }

  const move1 = parseCooldownMove(experiment, "p1", a1);
  const move2 = parseCooldownMove(experiment, "p2", a2);
  const actor1 = activeOf(experiment.battle, "p1");
  const actor2 = activeOf(experiment.battle, "p2");
  const saved1 = saveStats(actor1);
  const saved2 = saveStats(actor2);
  const decay1 = decayMultiplier(experiment.p1, move1.id, experiment.policy);
  const decay2 = decayMultiplier(experiment.p2, move2.id, experiment.policy);
  if (move1.liveAction === "strike") scaleOffense(actor1, decay1);
  if (move1.liveAction === "guard") scaleDefense(actor1, decay1);
  if (move2.liveAction === "strike") scaleOffense(actor2, decay2);
  if (move2.liveAction === "guard") scaleDefense(actor2, decay2);

  const before = snapshotHp(experiment.battle);
  let outcome: TurnOutcome;
  try {
    outcome = resolveTurn(
      experiment.battle,
      choiceFor(experiment.p1.loadout, move1),
      choiceFor(experiment.p2.loadout, move2),
    );
  } finally {
    restoreStats(actor1, saved1);
    restoreStats(actor2, saved2);
  }

  rememberMove(experiment.p1, move1.id, experiment.policy);
  rememberMove(experiment.p2, move2.id, experiment.policy);

  return {
    outcome,
    p1Move: move1.id,
    p2Move: move2.id,
    p1Legal: legal1.map((move) => move.id),
    p2Legal: legal2.map((move) => move.id),
    p1Dead: legal1.length === 1,
    p2Dead: legal2.length === 1,
    inert: snapshotHp(experiment.battle) === before,
  };
};

const mulberry = (seed: number): (() => number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

export const chooseCooldownMove = (
  experiment: CooldownBattle,
  side: "p1" | "p2",
  request: RequestPolicy,
  rng: () => number,
): string => {
  const legal = legalMoves(experiment, side);
  if (legal.length < 1) throw new CooldownError("forced skipped turns are rejected");
  if (request === "mixed") {
    return legal[Math.floor(rng() * legal.length)]!.id;
  }
  const damaging = legal.filter((move) => move.liveAction === "strike");
  const pool = damaging.length > 0 ? damaging : legal;
  let best = pool[0]!;
  for (const move of pool) {
    if (move.swing > best.swing) best = move;
  }
  return best.id;
};

const teamOf = (seed: number, tag: string, count: number): Creature[] =>
  buildTeam(seed, tag, E13_LEVEL, ["Ash", "Brin", "Cinder"], count);

const quantile = (sorted: number[], p: number): number =>
  sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))]!;

export const playCooldownMatch = (
  seed: number,
  options: {
    policy: CooldownPolicy;
    loadout: LoadoutId;
    format: FormatId;
    request: RequestPolicy;
  },
): {
  turns: number;
  result: BattleState["result"];
  deadTurns: number;
  inertTurns: number;
  sideTurns: number;
  forcedSkips: number;
  minLegal: number;
  uses: Record<string, number>;
} => {
  const count = options.format === "3v3" ? 3 : 1;
  const loadout = LOADOUTS[options.loadout];
  const experiment = createCooldownBattle(
    seed,
    teamOf(seed, "e13-p1", count),
    teamOf(seed, "e13-p2", count),
    { policy: options.policy, p1Loadout: loadout, p2Loadout: loadout },
  );
  const rng = mulberry(seed ^ 0x9e3779b9);
  const uses: Record<string, number> = {};
  let deadTurns = 0;
  let inertTurns = 0;
  let sideTurns = 0;
  while (!experiment.battle.over) {
    if (experiment.battle.turn >= STALL_BOUND) {
      throw new CooldownError(`stall exceeded ${STALL_BOUND} turns`);
    }
    const a1 = chooseCooldownMove(experiment, "p1", options.request, rng);
    const a2 = chooseCooldownMove(experiment, "p2", options.request, rng);
    const trace = resolveCooldownTurn(experiment, a1, a2);
    deadTurns += Number(trace.p1Dead) + Number(trace.p2Dead);
    inertTurns += Number(trace.inert);
    sideTurns += 2;
    uses[trace.p1Move] = (uses[trace.p1Move] ?? 0) + 1;
    uses[trace.p2Move] = (uses[trace.p2Move] ?? 0) + 1;
  }
  return {
    turns: experiment.battle.turn,
    result: experiment.battle.result,
    deadTurns,
    inertTurns,
    sideTurns,
    forcedSkips: experiment.forcedSkips,
    minLegal: experiment.minLegal,
    uses,
  };
};

const topOf = (uses: Record<string, number>): { topMove: string; topShare: number } => {
  let topMove = "";
  let topCount = 0;
  let total = 0;
  for (const [id, count] of Object.entries(uses)) {
    total += count;
    if (count > topCount || (count === topCount && id < topMove)) {
      topMove = id;
      topCount = count;
    }
  }
  return { topMove, topShare: total === 0 ? 0 : topCount / total };
};

export const runCooldownReport = (
  options: { seeds?: number; seedStart?: number } = {},
): CooldownReport => {
  const seeds = options.seeds ?? E13_SEEDS;
  const seedStart = options.seedStart ?? E13_SEED_START;
  const samples: PolicySample[] = [];
  for (const policy of COOLDOWN_POLICIES) {
    for (const loadout of ["beginner", "pair", "trio", "eight"] as const) {
      for (const format of ["1v1", "3v3"] as const) {
        for (const request of ["spam", "mixed"] as const) {
          const turns: number[] = [];
          let draws = 0;
          let deadTurns = 0;
          let inertTurns = 0;
          let sideTurns = 0;
          let forcedSkips = 0;
          let minLegal = Number.POSITIVE_INFINITY;
          const uses: Record<string, number> = {};
          for (let i = 0; i < seeds; i++) {
            const played = playCooldownMatch(seedStart + i, { policy, loadout, format, request });
            turns.push(played.turns);
            draws += Number(played.result === "draw");
            deadTurns += played.deadTurns;
            inertTurns += played.inertTurns;
            sideTurns += played.sideTurns;
            forcedSkips += played.forcedSkips;
            minLegal = Math.min(minLegal, played.minLegal);
            for (const [id, count] of Object.entries(played.uses)) {
              uses[id] = (uses[id] ?? 0) + count;
            }
          }
          turns.sort((a, b) => a - b);
          const { topMove, topShare } = topOf(uses);
          samples.push({
            policy,
            loadout,
            format,
            request,
            matches: seeds,
            medianTurns: quantile(turns, 0.5),
            meanTurns: turns.reduce((sum, value) => sum + value, 0) / seeds,
            drawRate: draws / seeds,
            deadTurnRate: sideTurns === 0 ? 0 : deadTurns / sideTurns,
            inertTurnRate: turns.reduce((sum, value) => sum + value, 0) === 0
              ? 0
              : inertTurns / turns.reduce((sum, value) => sum + value, 0),
            forcedSkips,
            minLegal,
            topMove,
            topShare,
            dominant: topShare >= DOMINANT_SHARE,
          });
        }
      }
    }
  }
  return {
    rules: COOLDOWN_RULES,
    livePolicy: LIVE_COOLDOWN_POLICY,
    customMovesLive: EXPEDITION_CUSTOM_MOVES_LIVE,
    seeds,
    seedStart,
    samples,
  };
};

export const formatCooldownLines = (report: CooldownReport): string[] => {
  const pct = (value: number) => `${(100 * value).toFixed(2)}%`;
  const lines = [
    `E13 ${report.rules}; live policy ${report.livePolicy}; custom moves live ${report.customMovesLive}`,
    `seeds ${report.seedStart}-${report.seedStart + report.seeds - 1} (${report.seeds}); L${E13_LEVEL}; dead turn = one legal action; dominant >= ${pct(DOMINANT_SHARE)}`,
  ];
  for (const sample of report.samples) {
    lines.push(
      `${sample.policy} ${sample.loadout} ${sample.format} ${sample.request}: ` +
      `median ${sample.medianTurns} mean ${sample.meanTurns.toFixed(2)} turns, ` +
      `draws ${pct(sample.drawRate)}, dead ${pct(sample.deadTurnRate)}, inert ${pct(sample.inertTurnRate)}, ` +
      `top ${sample.topMove} ${pct(sample.topShare)}${sample.dominant ? " dominant" : ""}, ` +
      `forced skips ${sample.forcedSkips}, min legal ${sample.minLegal}`,
    );
  }
  return lines;
};
