// WP2 Step 2 — Sim pass (WP2-PLAN.md §3). Diagnostics only — no live-game
// behavior changes. Run from apps/gameserver:
//   pnpm exec tsx balance-v3-sim.ts [--quick] [--seed N] [--builds N] [--games N] [--out path]
//
// Adapter mapping (PointBuyInput → arcadeBattle unit), see docs/WP2-STEP2-NOTES.md:
//   stress_per_turn → offense pool: pool = refStat(level) * stress / anchor,
//     where anchor = registry reference.incoming_stress_per_turn (a stress-40
//     build prices at exactly the engine baseline offense 1.0).
//   kinetic_share  → atk:spAtk split of the pool (W_k physical, 1−W_k special).
//   pierce         → CustomMoveMods.pierce (the engine's only pierce path).
//   omega / curve delivery / statuses / specials / drawbacks → priced-only
//     this WP (D19); the report marks them per build.
// Defense stays at the refStat baseline (builds buy offense only), guardType
// "ward", zeroed talents — equal-defense 1v1 keeps win rate a signal about the
// offense axes only.

import { writeFileSync } from "node:fs";
import {
  ELEMENTS, OVERTIME_TURN, STATUS_FAMILY, createBattle, refStat, maxHpFor,
  resolveTurn, subRng, typeMultiplier,
  type ActionChoice, type Creature, type CustomMoveMods, type Element,
} from "./src/arcadeBattle.js";
import { getBalanceReference, getRegistryVersion } from "@wildloom/data";
import type { PointBuyInput } from "@wildloom/combat";
import { PRICER_KNOBS, mulberry32, sampleBuild } from "./balance-v3-pricer.js";

/** Harness level for sweeps (module constant, not a registry number). */
export const SIM_LEVEL = 25;
/** Stall bound mirrors balance.mts: OVERTIME_TURN + 12, then count a draw. */
export const STALL_BOUND = OVERTIME_TURN + 12;

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

// ---- adapter (one pure function — WP3/WP8 extend it, never rewrite) ----

export function adaptBuildToUnit(
  input: PointBuyInput,
  element: Element,
  level: number = SIM_LEVEL,
  name = "WP2",
): Creature {
  const anchor = getBalanceReference().incoming_stress_per_turn;
  const stress = Math.max(0, input.stress_per_turn);
  const pool = refStat(level) * (stress / anchor);
  const wk = clamp01(input.kinetic_share);
  const hp = maxHpFor(level);
  const defense = refStat(level);
  return {
    name,
    element,
    level,
    hp,
    maxHp: hp,
    atk: Math.max(1, Math.round(pool * wk)),
    def: defense,
    spAtk: Math.max(1, Math.round(pool * (1 - wk))),
    spDef: defense,
    talents: { hp: 0, atk: 0, def: 0, spAtk: 0, spDef: 0 },
    guardType: "ward",
    statusFamily: STATUS_FAMILY[element],
    statuses: [],
  };
}

function strikeMods(input: PointBuyInput): CustomMoveMods {
  const wk = clamp01(input.kinetic_share);
  return {
    move_id: "wp2-sim",
    title: "WP2 Sim Strike",
    liveAction: "strike",
    channel: wk >= 0.5 ? "physical" : "elemental",
    strikeScale: 1,
    pierce: clamp01(input.pierce ?? 0),
    powerRatio: 1,
    hit: 1,
    guardScale: 1,
  };
}

/** Mixed policy like balance.mts: 50% strike (custom mods), 25% guard, 10% setup, 15% switch. */
function choose(rng: () => number, input: PointBuyInput): ActionChoice {
  const r = rng();
  if (r < 0.5) return { move: "strike", custom: strikeMods(input) };
  if (r < 0.75) return "guard";
  if (r < 0.9) return "setup";
  return "switch"; // 1-creature team → engine defaults to guard
}

export interface GameResult {
  result: "p1" | "p2" | "draw";
  turns: number;
  stalled: boolean;
}

/** One seeded game. Fresh units per call — battles mutate hp. */
export function playGame(
  battleSeed: number,
  inputA: PointBuyInput,
  inputB: PointBuyInput,
  elementA: Element,
  elementB: Element,
  level: number = SIM_LEVEL,
): GameResult {
  const a = adaptBuildToUnit(inputA, elementA, level);
  const b = adaptBuildToUnit(inputB, elementB, level);
  const battle = createBattle(battleSeed, "A", [a], "D", [b]);
  const rng = subRng(battleSeed, "wp2-policy");
  let turns = 0;
  while (!battle.over && turns < STALL_BOUND) {
    resolveTurn(battle, choose(rng, inputA), choose(rng, inputB));
    turns += 1;
  }
  const result = battle.over && battle.result ? battle.result : "draw";
  return { result, turns, stalled: !battle.over };
}

/** FNV-1a over the (run_seed, i, j, k, seat) tuple — deterministic battle seeds. */
export function gameSeed(runSeed: number, i: number, j: number, k: number, seat: number): number {
  let h = 2166136261 >>> 0;
  const s = `wp2-sim:${runSeed}:${i}:${j}:${k}:${seat}`;
  for (let c = 0; c < s.length; c++) {
    h ^= s.charCodeAt(c);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

// ---- report types ----

export interface BuildRow {
  id: string;
  index: number;
  element: Element;
  stress_per_turn: number;
  kinetic_share: number;
  pierce: number;
  curve: string;
  win_rate: number;
  games: number;
  wins: number;
  draws: number;
  losses: number;
  median_turns: number;
  pick_dominance: number;
  priced_not_simulated: string[];
}

export interface SimReport {
  run_seed: number;
  games_per_pair: number;
  n_builds: number;
  level: number;
  registry_version: number;
  generated_at: string;
  builds: BuildRow[];
  pair_matrix: (number | null)[][];
  element_pair_spread: Record<string, number>;
  summary: { games: number; stalls: number; draws: number; mean_win_rate: number };
}

function median(xs: number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

function pricedNotSimulated(input: PointBuyInput): string[] {
  const axes = ["omega", "curve-delivery"];
  if (input.statuses?.length) axes.push("statuses");
  if (input.specials?.length) axes.push("specials");
  if (input.drawbacks && Object.keys(input.drawbacks).length > 0) axes.push("drawbacks");
  return axes;
}

// ---- sweep ----

export interface SimOptions {
  seed?: number;
  builds?: number;
  games?: number;
  level?: number;
}

/**
 * Round-robin over `builds` seeded samples (same sampler as the pricer pass),
 * `games` per ordered pair (covers both seats), score = win + 0.5·draw.
 * One process, seeded end-to-end — no Math.random anywhere.
 */
export function runSim(opts: SimOptions = {}): SimReport {
  const seed = opts.seed ?? 1;
  const n = opts.builds ?? PRICER_KNOBS.builds;
  const games = opts.games ?? 32;
  const level = opts.level ?? SIM_LEVEL;

  const rng = mulberry32(seed);
  const inputs: PointBuyInput[] = [];
  for (let i = 0; i < n; i++) inputs.push(sampleBuild(rng));
  const elements: Element[] = inputs.map((_, i) => ELEMENTS[i % ELEMENTS.length]!);

  const score = new Array<number>(n).fill(0);
  const gamesCount = new Array<number>(n).fill(0);
  const wins = new Array<number>(n).fill(0);
  const draws = new Array<number>(n).fill(0);
  const losses = new Array<number>(n).fill(0);
  const turns: number[][] = Array.from({ length: n }, () => []);
  const pairSum: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const pairGames: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const epSum = new Map<string, number>();
  const epGames = new Map<string, number>();
  let stalls = 0;
  let drawTotal = 0;
  let gameTotal = 0;

  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      for (let k = 0; k < games; k++) {
        const seat = i < j ? 0 : 1; // ordered pairs already cover both seats
        const g = playGame(gameSeed(seed, i, j, k, seat), inputs[i], inputs[j], elements[i], elements[j], level);
        gameTotal += 1;
        if (g.stalled) stalls += 1;
        if (g.result === "draw") drawTotal += 1;
        const s1 = g.result === "p1" ? 1 : g.result === "draw" ? 0.5 : 0;
        score[i] += s1;
        score[j] += 1 - s1;
        gamesCount[i] += 1;
        gamesCount[j] += 1;
        if (s1 === 1) { wins[i] += 1; losses[j] += 1; }
        else if (s1 === 0.5) { draws[i] += 1; draws[j] += 1; }
        else { losses[i] += 1; wins[j] += 1; }
        turns[i].push(g.turns);
        turns[j].push(g.turns);
        pairSum[i]![j]! += s1;
        pairGames[i]![j]! += 1;
        // B08 input: neutral element pairs only, same convention as balance.mts.
        if (typeMultiplier(elements[i], elements[j]) === 1) {
          const key = `${elements[i]}>${elements[j]}`;
          epSum.set(key, (epSum.get(key) ?? 0) + s1);
          epGames.set(key, (epGames.get(key) ?? 0) + 1);
        }
      }
    }
  }

  // Element-group win rate → pick dominance (1.0 = neutral vs the field).
  const groupScore = new Map<Element, number>();
  const groupGames = new Map<Element, number>();
  for (let i = 0; i < n; i++) {
    const el = elements[i]!;
    groupScore.set(el, (groupScore.get(el) ?? 0) + score[i]);
    groupGames.set(el, (groupGames.get(el) ?? 0) + gamesCount[i]);
  }
  const totalScore = score.reduce((a, b) => a + b, 0);
  const totalGames = gamesCount.reduce((a, b) => a + b, 0);
  const overall = totalGames > 0 ? totalScore / totalGames : 0.5;

  const builds: BuildRow[] = [];
  for (let i = 0; i < n; i++) {
    const el = elements[i]!;
    const gRate = (groupScore.get(el) ?? 0) / Math.max(1, groupGames.get(el) ?? 1);
    builds.push({
      id: `s${seed}-b${i}`,
      index: i,
      element: el,
      stress_per_turn: inputs[i]!.stress_per_turn,
      kinetic_share: inputs[i]!.kinetic_share,
      pierce: inputs[i]!.pierce ?? 0,
      curve: inputs[i]!.curve,
      win_rate: gamesCount[i]! > 0 ? score[i]! / gamesCount[i]! : 0.5,
      games: gamesCount[i]!,
      wins: wins[i]!,
      draws: draws[i]!,
      losses: losses[i]!,
      median_turns: median(turns[i]!),
      pick_dominance: overall > 0 ? gRate / overall : 0,
      priced_not_simulated: pricedNotSimulated(inputs[i]!),
    });
  }

  const pair_matrix: (number | null)[][] = pairSum.map((row, i) =>
    row.map((_, j) => (i === j ? null : pairGames[i]![j]! > 0 ? row[j]! / pairGames[i]![j]! : null)),
  );
  const element_pair_spread: Record<string, number> = {};
  for (const [key, sum] of epSum) {
    const g = epGames.get(key) ?? 0;
    if (g > 0) element_pair_spread[key] = sum / g;
  }

  return {
    run_seed: seed,
    games_per_pair: games,
    n_builds: n,
    level,
    registry_version: getRegistryVersion(),
    generated_at: new Date().toISOString(),
    builds,
    pair_matrix,
    element_pair_spread,
    summary: {
      games: gameTotal,
      stalls,
      draws: drawTotal,
      mean_win_rate: overall,
    },
  };
}

export function writeReport(report: SimReport, outPath: string): void {
  writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
}

// ---- CLI ----

const pct = (x: number): string => `${(100 * x).toFixed(1)}%`;

function numArg(argv: string[], flag: string, dflt: number): number {
  const i = argv.indexOf(flag);
  if (i < 0 || i + 1 >= argv.length) return dflt;
  const v = Number(argv[i + 1]);
  return Number.isFinite(v) ? v : dflt;
}

function strArg(argv: string[], flag: string, dflt: string): string {
  const i = argv.indexOf(flag);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1]! : dflt;
}

function main(argv: string[]): void {
  const quick = argv.includes("--quick");
  const seed = numArg(argv, "--seed", 1);
  const report = runSim({
    seed,
    builds: numArg(argv, "--builds", quick ? PRICER_KNOBS.quickBuilds : PRICER_KNOBS.builds),
    games: numArg(argv, "--games", quick ? 8 : 32),
  });
  const out = strArg(argv, "--out", "balance-v3.json");
  writeReport(report, out);
  const rows = [...report.builds].sort((a, b) => b.win_rate - a.win_rate);
  console.log(
    `WP2 sim: seed ${report.run_seed}, ${report.n_builds} builds, ` +
    `${report.games_per_pair} games/pair, L${report.level}, registry v${report.registry_version}`,
  );
  for (const r of rows) {
    console.log(
      `${r.id.padEnd(9)} ${r.element} stress ${String(r.stress_per_turn).padStart(3)} ` +
      `wk ${r.kinetic_share.toFixed(2)} pierce ${r.pierce.toFixed(2)} ${r.curve.padEnd(9)} ` +
      `win ${pct(r.win_rate)} med ${String(r.median_turns).padStart(2)}t dom ${r.pick_dominance.toFixed(2)}`,
    );
  }
  console.log(
    `summary: ${report.summary.games} games, ${report.summary.stalls} stalls, ` +
    `${report.summary.draws} draws, mean win ${pct(report.summary.mean_win_rate)}`,
  );
  console.log(`report → ${out}`);
}

if (process.argv[1]?.endsWith("balance-v3-sim.ts")) {
  main(process.argv.slice(2));
}