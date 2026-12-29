// B03: paired bootstrap intervals by seed. Aggregates only; no per-battle logs.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ELEMENTS, subRng, type Element } from "./src/arcadeBattle.js";
import type { MatchupPolicy, MatchupReport, SeedElementScores } from "./balance-matchups.js";

export const B03_BOOTSTRAP_REPLICATES = 2000;
export const B03_INTERVAL_LEVEL = 0.95;
export const B03_BOOTSTRAP_SEED = 0xb03;
const CONSTANT_FIXTURE_SCORE = 0.5;

export interface Interval {
  score: number;
  lo: number;
  hi: number;
  width: number;
}

export interface UncertaintyReport {
  ticket: "B03";
  level: 5;
  format: "1v1";
  statuses: true;
  method: "paired percentile bootstrap by seed";
  cluster: "one seed; both seats and the mirrored ordered pair stay together";
  drawScore: 0.5;
  reportSeeds: { start: 0; count: number; endExclusive: number };
  reservedSeeds: { start: number; count: number; endExclusive: number; used: false };
  replicates: number;
  intervalLevel: number;
  bootstrapSeed: number;
  constantScoreFixture: Interval & { seeds: number; expectedWidth: 0 };
  policies: Record<MatchupPolicy, { elements: Record<Element, Interval> }>;
}

const pct = (x: number) => `${(100 * x).toFixed(2)}%`;

function quantile(sorted: number[], p: number) {
  return sorted[Math.floor((sorted.length - 1) * p)]!;
}

function mean(values: readonly number[]) {
  return values.reduce((total, value) => total + value, 0) / values.length;
}

export function reservedSeedRange(reportSeedCount: number) {
  return {
    start: reportSeedCount,
    count: reportSeedCount,
    endExclusive: reportSeedCount * 2,
    used: false as const,
  };
}

export function pairedBootstrapInterval(
  seedScores: readonly number[],
  opts: { replicates: number; rng: () => number; level?: number },
): Interval {
  assert.ok(seedScores.length > 0, "bootstrap needs at least one seed cluster");
  const replicates = opts.replicates;
  const level = opts.level ?? B03_INTERVAL_LEVEL;
  assert.ok(replicates > 0);
  const n = seedScores.length;
  const draws: number[] = [];
  for (let r = 0; r < replicates; r++) {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const idx = Math.min(n - 1, Math.floor(opts.rng() * n));
      sum += seedScores[idx]!;
    }
    draws.push(sum / n);
  }
  draws.sort((a, b) => a - b);
  const tail = (1 - level) / 2;
  const lo = quantile(draws, tail);
  const hi = quantile(draws, 1 - tail);
  const score = mean(seedScores);
  return { score, lo, hi, width: hi - lo };
}

export function constantScoreFixture(seedCount: number, replicates = B03_BOOTSTRAP_REPLICATES): Interval {
  const scores = Array.from({ length: seedCount }, () => CONSTANT_FIXTURE_SCORE);
  const rng = subRng(B03_BOOTSTRAP_SEED, "b03-constant-fixture");
  const interval = pairedBootstrapInterval(scores, { replicates, rng });
  assert.equal(interval.score, CONSTANT_FIXTURE_SCORE);
  assert.equal(interval.lo, CONSTANT_FIXTURE_SCORE);
  assert.equal(interval.hi, CONSTANT_FIXTURE_SCORE);
  assert.equal(interval.width, 0, "constant-score fixture must have a zero-width interval");
  return interval;
}

export function runUncertaintyReport(opts: {
  repeats: number;
  matchups: MatchupReport;
  seedScores: SeedElementScores;
  outPath?: string;
}): UncertaintyReport {
  const { repeats, matchups, seedScores } = opts;
  assert.equal(matchups.seeds, repeats);
  assert.equal(matchups.seedStart, 0);
  const reserved = reservedSeedRange(repeats);
  assert.equal(reserved.start, repeats, "reserved seeds must start after the B01/B02 report range");
  assert.equal(reserved.used, false);

  const fixture = constantScoreFixture(repeats);
  const policies = {} as UncertaintyReport["policies"];

  for (const policy of ["strike", "ai"] as const) {
    const rng = subRng(B03_BOOTSTRAP_SEED, `b03-bootstrap-${policy}`);
    const elements = Object.fromEntries(ELEMENTS.map(el => {
      const clusters = seedScores[policy][el];
      assert.equal(clusters.length, repeats);
      const interval = pairedBootstrapInterval(clusters, {
        replicates: B03_BOOTSTRAP_REPLICATES,
        rng,
      });
      assert.ok(Math.abs(interval.score - matchups.policies[policy].elements[el].score) < 1e-12);
      assert.ok(interval.width >= 0);
      assert.ok(interval.lo <= interval.hi);
      return [el, interval];
    })) as Record<Element, Interval>;
    policies[policy] = { elements };
  }

  const report: UncertaintyReport = {
    ticket: "B03",
    level: 5,
    format: "1v1",
    statuses: true,
    method: "paired percentile bootstrap by seed",
    cluster: "one seed; both seats and the mirrored ordered pair stay together",
    drawScore: 0.5,
    reportSeeds: { start: 0, count: repeats, endExclusive: repeats },
    reservedSeeds: reserved,
    replicates: B03_BOOTSTRAP_REPLICATES,
    intervalLevel: B03_INTERVAL_LEVEL,
    bootstrapSeed: B03_BOOTSTRAP_SEED,
    constantScoreFixture: {
      ...fixture,
      seeds: repeats,
      expectedWidth: 0,
    },
    policies,
  };

  const outPath = opts.outPath ?? join(dirname(fileURLToPath(import.meta.url)), "balance-uncertainty.json");
  writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  return report;
}

export function formatUncertaintyLines(report: UncertaintyReport, focus: readonly Element[]) {
  const lines = [
    `B03 paired bootstrap ${pct(report.intervalLevel)} intervals: L5 1v1, seeds ${report.reportSeeds.start}-${report.reportSeeds.endExclusive - 1}, ` +
      `${report.replicates} replicates. Cluster = seed with both seats and mirrored match. Wrote balance-uncertainty.json`,
    `B03 reserved untouched seeds ${report.reservedSeeds.start}-${report.reservedSeeds.endExclusive - 1}; not used for intervals. B08 reports them as a holdout after the patch.`,
    `B03 constant-score fixture: score ${pct(report.constantScoreFixture.score)}, ` +
      `interval ${pct(report.constantScoreFixture.lo)}-${pct(report.constantScoreFixture.hi)}, width ${pct(report.constantScoreFixture.width)}`,
  ];
  for (const policy of ["strike", "ai"] as const) {
    const row = report.policies[policy];
    lines.push(
      `${policy} B03: ` +
        ELEMENTS.map(el => {
          const iv = row.elements[el];
          return `${el} ${pct(iv.score)} [${pct(iv.lo)}, ${pct(iv.hi)}]`;
        }).join(", "),
    );
    for (const el of focus) {
      const iv = row.elements[el];
      lines.push(
        `${policy} ${el} B03: ${pct(iv.score)} interval ${pct(iv.lo)}-${pct(iv.hi)} width ${pct(iv.width)}`,
      );
    }
  }
  return lines;
}
