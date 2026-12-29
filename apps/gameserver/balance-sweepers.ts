// B07: sweeper policies. From apps/gameserver: node --import tsx balance-sweepers.ts
// Setup-heavy, defensive, tactical switch and counter-reading policies play
// mirrored 3v3 vs the mixed request mix at levels 5, 25 and 100. Setup still
// has no stage cap.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  BOOST_STEP, OVERTIME_TURN, activeOf, buildTeam, createBattle, resolveTurn, subRng,
  typeMultiplier, type Action, type BattleState, type Creature, type SideState,
} from "./src/arcadeBattle.js";

export const B07_LEVELS = [5, 25, 100] as const;
export const B07_SEEDS = 2000;
export const B07_SEED_START = 0;
export const B07_POLICIES = ["setup-heavy", "defensive", "tactical-switch", "counter-reading"] as const;
export type SweeperPolicy = (typeof B07_POLICIES)[number];
export type Side = "p1" | "p2";

// Existing 3v3 mixed requests: 50/25/15/10% Strike/Guard/Setup/Switch.
export const MIXED_WEIGHTS = { strike: 0.5, guard: 0.25, setup: 0.15, switch: 0.1 } as const;

const COUNTER_OF: Record<Action, Action> = {
  strike: "guard",
  guard: "setup",
  setup: "strike",
  switch: "setup",
};

const TEAM_SIZE = 3;
const STALL_BOUND = OVERTIME_TURN + 12;
const SETUP_CASH_IN = 2;
const CRITICAL_HP = 0.35;
const HURT_HP = 0.45;
const LOW_HP = 0.3;
const DEFENSIVE_STREAK = 2;
const NEAR_HALF = 0.05;

export type ChooseAction = (battle: BattleState, side: Side) => Action;

const foeOf = (side: Side): Side => (side === "p1" ? "p2" : "p1");
const hpFrac = (creature: Creature): number => creature.hp / creature.maxHp;
const cloneTeam = (team: Creature[]): Creature[] => structuredClone(team);

const livingBench = (side: SideState): boolean =>
  side.team.some((creature, index) => index !== side.activeIndex && creature.hp > 0);

const requestSwitch = (side: SideState): boolean =>
  livingBench(side) && side.lastAction !== "switch";

export const mixedAction: ChooseAction = (battle, side) => {
  const rng = subRng(battle.seed, `b07-mixed:${side}:${battle.actionLog.length}`);
  const roll = rng();
  if (roll < MIXED_WEIGHTS.strike) return "strike";
  if (roll < MIXED_WEIGHTS.strike + MIXED_WEIGHTS.guard) return "guard";
  if (roll < MIXED_WEIGHTS.strike + MIXED_WEIGHTS.guard + MIXED_WEIGHTS.setup) return "setup";
  return "switch";
};

// Setup-heavy sweeper: stack Setup, cash Strike at two stages. Guard only
// when HP is critical. Strike a foe that already holds two stages. This
// cash-in is a policy choice; combat still has no boost ceiling.
export const setupHeavyAction: ChooseAction = (battle, side) => {
  const me = battle[side];
  const foe = battle[foeOf(side)];
  if (me.boosts >= SETUP_CASH_IN) return "strike";
  if (foe.boosts >= SETUP_CASH_IN) return "strike";
  if (hpFrac(activeOf(battle, side)) < CRITICAL_HP) return "guard";
  return "setup";
};

// Defensive: Guard unless the consecutive-guard streak is already tired.
// Strike then resets decay. No Setup and no voluntary Switch.
export const defensiveAction: ChooseAction = (battle, side) =>
  battle[side].guardStreak >= DEFENSIVE_STREAK ? "strike" : "guard";

// Tactical switch: rotate off a type-disadvantaged active, or off a badly
// hurt active, when a living bench ally exists. Switch still cycles to the
// next living slot; directed targets are not live. Otherwise interrupt a
// boosted or just-setup foe, Guard when hurt, else Strike.
export const tacticalSwitchAction: ChooseAction = (battle, side) => {
  const me = battle[side];
  const foeSide = battle[foeOf(side)];
  const mine = activeOf(battle, side);
  const foe = activeOf(battle, foeOf(side));
  if (requestSwitch(me)) {
    const weak = typeMultiplier(foe.element, mine.element) > 1;
    const strong = typeMultiplier(mine.element, foe.element) > 1;
    if ((weak && !strong) || hpFrac(mine) < LOW_HP) return "switch";
  }
  if (foeSide.boosts >= 1) return "strike";
  if (hpFrac(mine) < HURT_HP) return "guard";
  if (foeSide.lastAction === "setup") return "strike";
  return "strike";
};

// Counter-reading: answer the foe's last public action with the named
// counter. Opening Strike. Any foe boost is answered with Strike. Setup
// cashes in at two stages; Guard breaks a tired streak.
export const counterReadingAction: ChooseAction = (battle, side) => {
  const me = battle[side];
  const foe = battle[foeOf(side)];
  if (foe.boosts >= 1) return "strike";
  if (foe.lastAction === null) return "strike";
  const answer = COUNTER_OF[foe.lastAction];
  if (answer === "setup" && me.boosts >= SETUP_CASH_IN) return "strike";
  if (answer === "guard" && me.guardStreak >= DEFENSIVE_STREAK) return "strike";
  return answer;
};

export const SWEEPER_CHOOSE: Record<SweeperPolicy, ChooseAction> = {
  "setup-heavy": setupHeavyAction,
  defensive: defensiveAction,
  "tactical-switch": tacticalSwitchAction,
  "counter-reading": counterReadingAction,
};

export const POLICY_DEFINITIONS: Record<SweeperPolicy, string> = {
  "setup-heavy":
    "Setup until 2 stages, then Strike. Guard below 35% HP. Strike a foe already at 2+ stages.",
  defensive:
    "Guard unless the consecutive Guard streak is already 2, then Strike. No Setup or Switch.",
  "tactical-switch":
    "Switch off a type-disadvantaged or sub-30% HP active when a bench ally lives. Else interrupt boosts/Setup, Guard below 45% HP, otherwise Strike.",
  "counter-reading":
    "Answer last foe action: Strike→Guard, Guard→Setup, Setup→Strike, Switch→Setup. Opening Strike. Strike any foe boost. Cash Setup at 2; break Guard streak at 2.",
};

export interface MatchTrace {
  result: NonNullable<BattleState["result"]>;
  turns: number;
  boostPeak: number;
  policyBoostPeak: number;
  interruptions: number;
  policyInterruptions: number;
  overtime: boolean;
}

export interface PolicyLevelReport {
  policy: SweeperPolicy;
  level: number;
  seeds: number;
  matches: number;
  wins: number;
  draws: number;
  losses: number;
  winRate: number;
  drawRate: number;
  score: number;
  turns: { p50: number; p90: number; max: number };
  boostPeak: { p50: number; p90: number; max: number };
  policyBoostPeak: { p50: number; max: number };
  interruptions: { mean: number; max: number };
  policyInterruptions: { mean: number };
  overtimeRate: number;
}

export interface SweeperReport {
  ticket: "B07";
  format: "3v3";
  opponent: "mixed";
  mixedWeights: typeof MIXED_WEIGHTS;
  seats: "both";
  seeds: number;
  seedStart: number;
  levels: readonly number[];
  boostStep: number;
  boostCap: null;
  policies: Record<SweeperPolicy, string>;
  rows: PolicyLevelReport[];
}

const pct = (x: number): string => `${(100 * x).toFixed(2)}%`;
const quantile = (sorted: number[], p: number): number =>
  sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))]!;
const mean = (xs: number[]): number => xs.reduce((sum, x) => sum + x, 0) / xs.length;

const teamNames = (tag: string): string[] =>
  Array.from({ length: TEAM_SIZE }, (_, i) => `${tag}${i + 1}`);

const makeTeams = (seed: number, level: number): { a: Creature[]; d: Creature[] } => ({
  a: buildTeam(seed, "A", level, teamNames("A"), TEAM_SIZE),
  d: buildTeam(seed, "D", level, teamNames("D"), TEAM_SIZE),
});

const policyScore = (result: MatchTrace["result"], policySide: Side): number =>
  result === "draw" ? 0.5 : result === policySide ? 1 : 0;

// Record boosts after Setup would have applied, including a stage later
// wiped by a faint. resolveTurn does not expose that intermediate value,
// so a successful Setup is inferred from the requested pair.
const observeTurn = (
  battle: BattleState,
  requested: [Action, Action],
  before: { p1: number; p2: number; p1Active: number; p2Active: number },
  policySide: Side,
  peaks: { match: number; policy: number },
  interrupts: { match: number; policy: number },
): void => {
  const [a1, a2] = requested;
  const interrupted = (own: Action, other: Action): boolean =>
    own === "setup" && other === "strike";

  if (interrupted(a1, a2)) {
    interrupts.match += 1;
    if (policySide === "p1") interrupts.policy += 1;
  }
  if (interrupted(a2, a1)) {
    interrupts.match += 1;
    if (policySide === "p2") interrupts.policy += 1;
  }

  const inferred = (side: Side, own: Action, other: Action, beforeBoost: number, beforeActive: number): number => {
    const after = battle[side];
    let peak = after.boosts;
    if (own === "setup" && other !== "strike" && after.activeIndex === beforeActive) {
      peak = Math.max(peak, beforeBoost + 1);
    }
    return peak;
  };

  const p1Peak = inferred("p1", a1, a2, before.p1, before.p1Active);
  const p2Peak = inferred("p2", a2, a1, before.p2, before.p2Active);
  peaks.match = Math.max(peaks.match, p1Peak, p2Peak, battle.p1.boosts, battle.p2.boosts);
  peaks.policy = Math.max(peaks.policy, policySide === "p1" ? p1Peak : p2Peak);
};

export const playMatch = (
  seed: number,
  level: number,
  p1Choose: ChooseAction,
  p2Choose: ChooseAction,
  policySide: Side,
  teams: { a: Creature[]; d: Creature[] },
  swapped: boolean,
): MatchTrace => {
  const p1Team = cloneTeam(swapped ? teams.d : teams.a);
  const p2Team = cloneTeam(swapped ? teams.a : teams.d);
  const battle = createBattle(
    seed,
    swapped ? "D" : "A",
    p1Team,
    swapped ? "A" : "D",
    p2Team,
  );
  const peaks = { match: 0, policy: 0 };
  const interrupts = { match: 0, policy: 0 };

  while (!battle.over) {
    assert.ok(battle.turn < STALL_BOUND, `stall exceeded the 3v3 bound at seed ${seed} L${level}`);
    const requested: [Action, Action] = [p1Choose(battle, "p1"), p2Choose(battle, "p2")];
    const before = {
      p1: battle.p1.boosts,
      p2: battle.p2.boosts,
      p1Active: battle.p1.activeIndex,
      p2Active: battle.p2.activeIndex,
    };
    resolveTurn(battle, requested[0], requested[1]);
    observeTurn(battle, requested, before, policySide, peaks, interrupts);
  }

  assert.ok(battle.result, `seed ${seed} L${level} finished without a result`);
  return {
    result: battle.result,
    turns: battle.turn,
    boostPeak: peaks.match,
    policyBoostPeak: peaks.policy,
    interruptions: interrupts.match,
    policyInterruptions: interrupts.policy,
    overtime: battle.turn > OVERTIME_TURN,
  };
};

const summarize = (
  policy: SweeperPolicy,
  level: number,
  traces: { trace: MatchTrace; policySide: Side }[],
): PolicyLevelReport => {
  const matches = traces.length;
  let wins = 0;
  let draws = 0;
  let losses = 0;
  let overtime = 0;
  const turns: number[] = [];
  const boostPeak: number[] = [];
  const policyBoostPeak: number[] = [];
  const interruptions: number[] = [];
  const policyInterruptions: number[] = [];

  for (const { trace, policySide } of traces) {
    const score = policyScore(trace.result, policySide);
    wins += Number(score === 1);
    draws += Number(score === 0.5);
    losses += Number(score === 0);
    overtime += Number(trace.overtime);
    turns.push(trace.turns);
    boostPeak.push(trace.boostPeak);
    policyBoostPeak.push(trace.policyBoostPeak);
    interruptions.push(trace.interruptions);
    policyInterruptions.push(trace.policyInterruptions);
  }

  turns.sort((a, b) => a - b);
  boostPeak.sort((a, b) => a - b);
  policyBoostPeak.sort((a, b) => a - b);
  interruptions.sort((a, b) => a - b);

  return {
    policy,
    level,
    seeds: matches / 2,
    matches,
    wins,
    draws,
    losses,
    winRate: wins / matches,
    drawRate: draws / matches,
    score: (wins + 0.5 * draws) / matches,
    turns: { p50: quantile(turns, 0.5), p90: quantile(turns, 0.9), max: turns.at(-1)! },
    boostPeak: { p50: quantile(boostPeak, 0.5), p90: quantile(boostPeak, 0.9), max: boostPeak.at(-1)! },
    policyBoostPeak: { p50: quantile(policyBoostPeak, 0.5), max: policyBoostPeak.at(-1)! },
    interruptions: { mean: mean(interruptions), max: interruptions.at(-1)! },
    policyInterruptions: { mean: mean(policyInterruptions) },
    overtimeRate: overtime / matches,
  };
};

const assertUncappedSetup = (): void => {
  const left = buildTeam(1, "cap-a", 5, ["A"], 1);
  const right = buildTeam(1, "cap-d", 5, ["D"], 1);
  const battle = createBattle(1, "A", left, "D", right);
  for (let i = 0; i < 8; i++) resolveTurn(battle, "setup", "guard");
  assert.equal(battle.p1.boosts, 8, "Setup must still stack with no automatic cap");
  assert.equal(BOOST_STEP, 0.12);
};

const assertMixedMirror = (seeds: number): void => {
  let score = 0;
  const n = Math.min(seeds, 256);
  for (let i = 0; i < n; i++) {
    const seed = B07_SEED_START + i;
    const teams = makeTeams(seed, 5);
    const forward = playMatch(seed, 5, mixedAction, mixedAction, "p1", teams, false);
    const swapped = playMatch(seed, 5, mixedAction, mixedAction, "p2", teams, true);
    score += policyScore(forward.result, "p1") + policyScore(swapped.result, "p2");
  }
  const meanScore = score / (n * 2);
  // Teams A and D are independent rolls, so the mirrored mean is near 0.5
  // rather than exactly 0.5. Seat reversal still scores one side only.
  assert.ok(Math.abs(meanScore - 0.5) < 0.08, `mixed vs mixed mirrored score ${meanScore} drifted from 0.5`);
};

export const runSweeperReport = (opts: { seeds?: number; seedStart?: number } = {}): SweeperReport => {
  const seeds = opts.seeds ?? B07_SEEDS;
  const seedStart = opts.seedStart ?? B07_SEED_START;
  assert.ok(seeds > 0 && Number.isInteger(seeds), "seeds must be a positive integer");
  assertUncappedSetup();
  assertMixedMirror(seeds);

  const rows: PolicyLevelReport[] = [];
  for (const policy of B07_POLICIES) {
    const choose = SWEEPER_CHOOSE[policy];
    for (const level of B07_LEVELS) {
      const traces: { trace: MatchTrace; policySide: Side }[] = [];
      for (let i = 0; i < seeds; i++) {
        const seed = seedStart + i;
        const teams = makeTeams(seed, level);
        traces.push({
          trace: playMatch(seed, level, choose, mixedAction, "p1", teams, false),
          policySide: "p1",
        });
        traces.push({
          trace: playMatch(seed, level, mixedAction, choose, "p2", teams, true),
          policySide: "p2",
        });
      }
      rows.push(summarize(policy, level, traces));
    }
  }

  return {
    ticket: "B07",
    format: "3v3",
    opponent: "mixed",
    mixedWeights: MIXED_WEIGHTS,
    seats: "both",
    seeds,
    seedStart,
    levels: B07_LEVELS,
    boostStep: BOOST_STEP,
    boostCap: null,
    policies: POLICY_DEFINITIONS,
    rows,
  };
};

export const formatSweeperLines = (report: SweeperReport): string[] => {
  const lines = [
    `B07 sweeper policies: mirrored 3v3 vs mixed, ${report.seeds} seeds from ${report.seedStart}, ` +
      `levels ${report.levels.join("/")}, both seats. Mixed requests ` +
      `${pct(MIXED_WEIGHTS.strike)}/${pct(MIXED_WEIGHTS.guard)}/${pct(MIXED_WEIGHTS.setup)}/${pct(MIXED_WEIGHTS.switch)} ` +
      `strike/guard/setup/switch. Score = win + 0.5 draw. Setup boost +${report.boostStep}/stage, no automatic cap.`,
  ];
  for (const policy of B07_POLICIES) {
    lines.push(`${policy}: ${report.policies[policy]}`);
  }
  for (const row of report.rows) {
    const near = Math.abs(row.score - 0.5) <= NEAR_HALF ? "near 50%" : "outside 50% band";
    lines.push(
      `${row.policy} L${row.level}: score ${pct(row.score)} (${near}), wins ${pct(row.winRate)}, ` +
        `draws ${pct(row.drawRate)}, turns p50/p90/max ${row.turns.p50}/${row.turns.p90}/${row.turns.max}, ` +
        `boost peak p50/p90/max ${row.boostPeak.p50}/${row.boostPeak.p90}/${row.boostPeak.max}, ` +
        `policy peak p50/max ${row.policyBoostPeak.p50}/${row.policyBoostPeak.max}, ` +
        `interrupts mean/max ${row.interruptions.mean.toFixed(2)}/${row.interruptions.max}, ` +
        `policy interrupts ${row.policyInterruptions.mean.toFixed(2)}, overtime ${pct(row.overtimeRate)}`,
    );
  }
  lines.push(
    "B07 records current sweeper scores and does not add a Setup cap. " +
      "A score far from 50% is a counter-strength finding for later tuning.",
  );
  return lines;
};

const ranDirectly = (): boolean => {
  const entry = process.argv[1];
  if (!entry) return false;
  const href = pathToFileURL(resolve(entry)).href;
  return href === import.meta.url || href.toLowerCase() === import.meta.url.toLowerCase();
};

if (ranDirectly()) {
  const report = runSweeperReport();
  for (const line of formatSweeperLines(report)) console.log(line);
}
