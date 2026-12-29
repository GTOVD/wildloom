// B06: strategy check. From apps/gameserver: node --import tsx strategy.mts
// Solve finite zero-sum matrices with bounded regret matching. Validate a
// synthetic symmetric three-action cycle, then report exploitability and
// state-dependent action use on the live B05 payoff matrices. Combat is not
// retuned. Zero use in one snapshot is not a global domination claim.
import assert from "node:assert/strict";
import { B05_CASES, payoffMatrix, type PayoffMatrix } from "./payoffs.mts";

const ITERATIONS = 40_000;
const CYCLE_TOLERANCE = 0.02;
const CYCLE_EXPLOIT_TOLERANCE = 0.02;
const LOW_USE = 0.05;
const ZERO_USE = 1e-4;
const PROB_TOLERANCE = 1e-9;

export interface MixedStrategy {
  actions: string[];
  probs: number[];
}

export interface SolveResult {
  row: MixedStrategy;
  col: MixedStrategy;
  value: number;
  rowBestResponse: number;
  colBestResponse: number;
  exploitability: number;
  iterations: number;
}

const zeros = (n: number): number[] => Array.from({ length: n }, () => 0);

const sum = (xs: number[]): number => xs.reduce((acc, x) => acc + x, 0);

const assertMatrix = (values: number[][]): { rows: number; cols: number } => {
  assert.ok(values.length > 0, "matrix needs at least one row");
  const cols = values[0]!.length;
  assert.ok(cols > 0, "matrix needs at least one column");
  for (const row of values) {
    assert.equal(row.length, cols, "payoff rows must share a column count");
    for (const cell of row) assert.ok(Number.isFinite(cell), "payoffs must be finite");
  }
  return { rows: values.length, cols };
};

const normalize = (weights: number[]): number[] => {
  const total = sum(weights);
  if (total <= 0) return weights.map(() => 1 / weights.length);
  return weights.map((w) => w / total);
};

// Play each action in proportion to its positive cumulative regret. A zero
// positive-regret mass falls back to the uniform mix.
export const regretMatch = (regrets: number[]): number[] =>
  normalize(regrets.map((r) => Math.max(r, 0)));

const rowPayoffs = (values: number[][], col: number[]): number[] =>
  values.map((row) => row.reduce((acc, cell, j) => acc + cell * col[j]!, 0));

const colPayoffs = (values: number[][], row: number[]): number[] => {
  const cols = values[0]!.length;
  return Array.from({ length: cols }, (_, j) =>
    values.reduce((acc, line, i) => acc + line[j]! * row[i]!, 0),
  );
};

export const expectedValue = (values: number[][], row: number[], col: number[]): number =>
  rowPayoffs(values, col).reduce((acc, u, i) => acc + u * row[i]!, 0);

export const bestResponses = (
  values: number[][],
  row: number[],
  col: number[],
): { rowBestResponse: number; colBestResponse: number } => {
  const vsCol = rowPayoffs(values, col);
  const vsRow = colPayoffs(values, row);
  return {
    rowBestResponse: Math.max(...vsCol),
    colBestResponse: Math.min(...vsRow),
  };
};

// NashConv: how much each player can gain by unilaterally switching to a
// best response. Zero at a Nash equilibrium of a zero-sum matrix game.
export const exploitability = (values: number[][], row: number[], col: number[]): number => {
  const { rowBestResponse, colBestResponse } = bestResponses(values, row, col);
  return rowBestResponse - colBestResponse;
};

// Bounded regret matching on a finite matrix. Cumulative regrets stay
// nonnegative (RM+) and the loop stops after `iterations` steps. The
// returned mix is the unweighted average strategy, which converges in
// two-player zero-sum games.
export const solveZeroSum = (
  values: number[][],
  iterations = ITERATIONS,
  rowActions: string[] = values.map((_, i) => `r${i}`),
  colActions: string[] = (values[0] ?? []).map((_, j) => `c${j}`),
): SolveResult => {
  const { rows, cols } = assertMatrix(values);
  assert.equal(rowActions.length, rows);
  assert.equal(colActions.length, cols);
  assert.ok(iterations > 0 && Number.isInteger(iterations), "iterations must be a positive integer");

  const rowRegret = zeros(rows);
  const colRegret = zeros(cols);
  const rowAvg = zeros(rows);
  const colAvg = zeros(cols);

  for (let t = 0; t < iterations; t++) {
    const x = regretMatch(rowRegret);
    const y = regretMatch(colRegret);
    for (let i = 0; i < rows; i++) rowAvg[i]! += x[i]!;
    for (let j = 0; j < cols; j++) colAvg[j]! += y[j]!;

    const vsCol = rowPayoffs(values, y);
    const vsRow = colPayoffs(values, x);
    const value = vsCol.reduce((acc, u, i) => acc + u * x[i]!, 0);

    for (let i = 0; i < rows; i++) {
      rowRegret[i] = Math.max(0, rowRegret[i]! + vsCol[i]! - value);
    }
    for (let j = 0; j < cols; j++) {
      // Column minimizes the row payoff, so its utility is the negation.
      colRegret[j] = Math.max(0, colRegret[j]! + value - vsRow[j]!);
    }
  }

  const row = normalize(rowAvg);
  const col = normalize(colAvg);
  const { rowBestResponse, colBestResponse } = bestResponses(values, row, col);
  return {
    row: { actions: rowActions, probs: row },
    col: { actions: colActions, probs: col },
    value: expectedValue(values, row, col),
    rowBestResponse,
    colBestResponse,
    exploitability: rowBestResponse - colBestResponse,
    iterations,
  };
};

export const solvePayoffMatrix = (matrix: PayoffMatrix, iterations = ITERATIONS): SolveResult =>
  solveZeroSum(matrix.values, iterations, matrix.rows, matrix.cols);

// Symmetric RPS-like cycle: each action beats the next and loses to the
// previous. Unique Nash mix is uniform one-third, value 0.
export const CYCLE_ACTIONS = ["rock", "paper", "scissors"] as const;
export const CYCLE_MATRIX: number[][] = [
  [0, -1, 1],
  [1, 0, -1],
  [-1, 1, 0],
];

const fmtProb = (p: number): string => p.toFixed(4);
const fmtPay = (n: number): string => {
  const sign = n > 0 ? "+" : n < 0 ? "-" : " ";
  return `${sign}${Math.abs(n).toFixed(4)}`;
};

const printMix = (label: string, mix: MixedStrategy): void => {
  const parts = mix.actions.map((action, i) => `${action} ${fmtProb(mix.probs[i]!)}`);
  console.log(`  ${label}: ${parts.join("  ")}`);
};

const lowUse = (mix: MixedStrategy): string[] =>
  mix.actions.filter((_, i) => mix.probs[i]! < LOW_USE);

const zeroUse = (mix: MixedStrategy): string[] =>
  mix.actions.filter((_, i) => mix.probs[i]! <= ZERO_USE);

const assertProbabilities = (mix: MixedStrategy, label: string): void => {
  assert.equal(mix.probs.length, mix.actions.length, `${label}: mix length`);
  for (const p of mix.probs) {
    assert.ok(p >= -PROB_TOLERANCE && p <= 1 + PROB_TOLERANCE, `${label}: probability ${p} out of range`);
  }
  assert.ok(Math.abs(sum(mix.probs) - 1) <= 1e-8, `${label}: probabilities must sum to 1`);
};

console.log(
  `B06 strategy check. Bounded regret matching, ${ITERATIONS} iterations. ` +
    `Low use < ${LOW_USE}. Combat coefficients unchanged.`,
);
console.log("");

const cycle = solveZeroSum(CYCLE_MATRIX, ITERATIONS, [...CYCLE_ACTIONS], [...CYCLE_ACTIONS]);
assertProbabilities(cycle.row, "cycle p1");
assertProbabilities(cycle.col, "cycle p2");
console.log("Synthetic symmetric three-action cycle (RPS-like):");
printMix("p1", cycle.row);
printMix("p2", cycle.col);
console.log(`  value ${fmtPay(cycle.value)}  exploitability ${cycle.exploitability.toFixed(6)}`);
for (const [side, mix] of [["p1", cycle.row], ["p2", cycle.col]] as const) {
  for (const [i, action] of mix.actions.entries()) {
    const gap = Math.abs(mix.probs[i]! - 1 / 3);
    assert.ok(
      gap <= CYCLE_TOLERANCE,
      `cycle ${side} ${action} should be near 1/3, got ${mix.probs[i]} (gap ${gap})`,
    );
  }
}
assert.ok(
  cycle.exploitability <= CYCLE_EXPLOIT_TOLERANCE,
  `cycle exploitability ${cycle.exploitability} exceeds ${CYCLE_EXPLOIT_TOLERANCE}`,
);
assert.ok(Math.abs(cycle.value) <= CYCLE_EXPLOIT_TOLERANCE, `cycle value ${cycle.value} should be near 0`);
console.log(
  `  cycle validation: each action within ${CYCLE_TOLERANCE} of 1/3; ` +
    `exploitability <= ${CYCLE_EXPLOIT_TOLERANCE}.`,
);
console.log("");

interface StateReport {
  label: string;
  matrix: PayoffMatrix;
  solved: SolveResult;
}

const reports: StateReport[] = [];
console.log("Live B05 matrices:");
for (const fixture of B05_CASES) {
  const matrix = payoffMatrix(fixture.snapshot);
  const solved = solvePayoffMatrix(matrix);
  assertProbabilities(solved.row, `${fixture.label} p1`);
  assertProbabilities(solved.col, `${fixture.label} p2`);
  assert.ok(Number.isFinite(solved.exploitability), `${fixture.label}: exploitability must be finite`);
  reports.push({ label: fixture.label, matrix, solved });

  console.log(`${fixture.label}`);
  console.log(`  legal p1: ${matrix.rows.join("/")}  p2: ${matrix.cols.join("/")}`);
  printMix("p1 mix", solved.row);
  printMix("p2 mix", solved.col);
  console.log(
    `  value ${fmtPay(solved.value)}  BR p1 ${fmtPay(solved.rowBestResponse)}  ` +
      `BR p2 ${fmtPay(solved.colBestResponse)}  exploitability ${solved.exploitability.toFixed(6)}`,
  );

  const p1Low = lowUse(solved.row);
  const p2Low = lowUse(solved.col);
  const p1Zero = zeroUse(solved.row);
  const p2Zero = zeroUse(solved.col);
  console.log(
    `  low use p1: ${p1Low.length ? p1Low.join("/") : "(none)"}  ` +
      `p2: ${p2Low.length ? p2Low.join("/") : "(none)"}`,
  );
  if (p1Zero.length || p2Zero.length) {
    console.log(
      `  near-zero use p1: ${p1Zero.length ? p1Zero.join("/") : "(none)"}  ` +
        `p2: ${p2Zero.length ? p2Zero.join("/") : "(none)"}`,
    );
  }
  console.log("");
}

const STATE_TAGS = ["1v1-open", "3v3-open", "3v3-mid", "3v3-faint"] as const;

const usageOf = (side: "p1" | "p2", action: string, report: StateReport): string => {
  const mix = side === "p1" ? report.solved.row : report.solved.col;
  const index = mix.actions.indexOf(action);
  if (index < 0) return "n/a";
  return fmtProb(mix.probs[index]!);
};

const ALL_ACTIONS = ["strike", "guard", "setup", "switch"] as const;
assert.equal(reports.length, STATE_TAGS.length, "state tags must match B05 fixtures");
console.log("State-dependent action use (average strategy):");
console.log(`${"p1".padEnd(12)}${STATE_TAGS.map((tag) => tag.padStart(12)).join("")}`);
for (const action of ALL_ACTIONS) {
  console.log(`${action.padEnd(12)}${reports.map((r) => usageOf("p1", action, r).padStart(12)).join("")}`);
}
console.log(`${"p2".padEnd(12)}${STATE_TAGS.map((tag) => tag.padStart(12)).join("")}`);
for (const action of ALL_ACTIONS) {
  console.log(`${action.padEnd(12)}${reports.map((r) => usageOf("p2", action, r).padStart(12)).join("")}`);
}
console.log("");

const noted: string[] = [];
for (const action of ALL_ACTIONS) {
  for (const side of ["p1", "p2"] as const) {
    const perState = reports.map((report) => {
      const mix = side === "p1" ? report.solved.row : report.solved.col;
      const index = mix.actions.indexOf(action);
      return { label: report.label, legal: index >= 0, prob: index >= 0 ? mix.probs[index]! : null };
    });
    const lowSomewhere = perState.some((s) => s.legal && s.prob !== null && s.prob < LOW_USE);
    if (lowSomewhere) {
      const detail = perState
        .map((s) => `${s.label}: ${s.legal ? fmtProb(s.prob!) : "illegal"}`)
        .join("; ");
      noted.push(`${side} ${action}  ${detail}`);
    }
  }
}

if (noted.length) {
  console.log("Actions with low or zero use in at least one sampled state:");
  for (const line of noted) console.log(`  ${line}`);
} else {
  console.log("No sampled action fell below the low-use threshold in these states.");
}
console.log("");
console.log(
  "Caveat: action use is local to each B05 snapshot. An action with low or " +
    "zero mix in one state can still be the equilibrium reply in another state. " +
    "Zero usage in one state is not proof of global domination.",
);
console.log(
  "These mixes solve the one-step B05 matrices (HP-fraction net plus two-turn " +
    "continuation). They are not a full-game policy and do not retune combat.",
);

const worstLive = Math.max(...reports.map((r) => r.solved.exploitability));
console.log(
  `B06 cycle near uniform 1/3; live exploitability worst ${worstLive.toFixed(6)} ` +
    `across ${reports.length} B05 states.`,
);
