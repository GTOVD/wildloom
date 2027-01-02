// WP2 Step 1 — Pricer pass (WP2-PLAN.md §2).
// Seeded legal-build sampler + registry-driven pricing via priceAbilityBuild.
// Diagnostics only — no live-game behavior changes (WP2-PLAN §8).
//
// All balance values are read from the V3 registry at call time (D13).
// The only literals in this module are SAMPLING knobs (PRICER_KNOBS and the
// small domain grids in sampleBuild) — editable here, NOT registry numbers,
// same convention as the linter bars (WP2-PLAN §2/§4).

import {
  priceAbilityBuild,
  type PointBuyInput,
  type PointBuyBreakdown,
} from "@wildloom/combat";
import {
  getBudget,
  getStress,
  getCurveMultipliers,
  getKnobs,
  getDrawbacks,
  getBalanceValue,
  listStatusPricing,
  listStatusBases,
  getStatusTierMult,
  getStatusMax,
  getSpecialMax,
  getSpecialLevelMax,
} from "@wildloom/data";
import { DOT_CURVE_SHAPES, type DotCurveShape } from "@wildloom/types";

// ---- harness knobs (report tuning, not game numbers — WP2-PLAN §2) ----

export interface PricerKnobs {
  /** Default sample size (`--builds`). */
  builds: number;
  /** `--quick` sample size. */
  quickBuilds: number;
  /** stress_per_turn sampling grid (delivered stress/turn domain). */
  stressMin: number;
  stressMax: number;
  stressStep: number;
  /** kinetic_share sampling range (registry split axis is 0..1). */
  kineticMin: number;
  kineticMax: number;
  /** degenerate: stress_cost >= this fraction of gross. */
  degenerateStressFraction: number;
  /** degenerate: split_cost >= this fraction of the registry split extreme. */
  degenerateSplitFraction: number;
  /** degenerate: status_cost >= this fraction of gross. */
  degenerateStatusFraction: number;
}

export const PRICER_KNOBS: PricerKnobs = {
  builds: 40,
  quickBuilds: 16,
  stressMin: 10,
  stressMax: 60,
  stressStep: 10,
  kineticMin: 0.1,
  kineticMax: 0.9,
  degenerateStressFraction: 0.8,
  degenerateSplitFraction: 0.95,
  degenerateStatusFraction: 0.6,
};

// Sampling-domain grids for drawback magnitudes (the PointBuyDrawbacks type
// domain: recoil is accumulator impulse, accuracy give-up is points below the
// 90 baseline). Grid choices are harness knobs, not balance numbers.
const SELF_RECOIL_GRID = [0.2, 0.4, 0.6, 0.8, 1.0];
const EXTRA_COOLDOWN_GRID = [1, 2];
const ACCURACY_GIVE_UP_MAX = 30;

// ---- types ----

export interface PricedBuild {
  id: string;
  seed: number;
  index: number;
  input: PointBuyInput;
  breakdown: PointBuyBreakdown;
  flags: { over_cap: boolean; degenerate: boolean; reasons: string[] };
}

export interface PricerReport {
  seed: number;
  count: number;
  knobs: PricerKnobs;
  builds: PricedBuild[];
  summary: { total: number; over_cap: number; degenerate: number; clean: number };
}

// ---- deterministic RNG (mulberry32) — harness seeded end-to-end (§3) ----

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: () => number, arr: readonly T[]): T {
  return arr[Math.floor(rng() * arr.length)]!;
}

const round3 = (v: number): number => Math.round(v * 1000) / 1000;

// ---- sampler axes (all registry- or type-domain driven — §2) ----

function curveShapes(): DotCurveShape[] {
  const mult = getCurveMultipliers() as Record<string, number>;
  return DOT_CURVE_SHAPES.filter((s) => typeof mult[s] === "number");
}

function stressGrid(knobs: PricerKnobs): number[] {
  const out: number[] = [];
  for (let v = knobs.stressMin; v <= knobs.stressMax; v += knobs.stressStep) out.push(v);
  return out;
}

/** ω simplex over {concussive, piercing, slashing}: 40% corners, else Dirichlet(1,1,1). */
function sampleOmega(rng: () => number): { concussive: number; piercing: number; slashing: number } {
  if (rng() < 0.4) {
    const corner = Math.floor(rng() * 3);
    if (corner === 0) return { concussive: 1, piercing: 0, slashing: 0 };
    if (corner === 1) return { concussive: 0, piercing: 1, slashing: 0 };
    return { concussive: 0, piercing: 0, slashing: 1 };
  }
  const a = -Math.log(1 - rng());
  const b = -Math.log(1 - rng());
  const c = -Math.log(1 - rng());
  const s = a + b + c;
  return { concussive: a / s, piercing: b / s, slashing: c / s };
}

/**
 * Sample one legal build. Consumes the RNG in a fixed order so the same seed
 * yields the same sequence (test-proven). Status/special ids, counts, and
 * tier/level ranges all come from the registry (getStatusMax, getSpecialMax,
 * getSpecialLevelMax, listStatusPricing, specials section).
 */
export function sampleBuild(rng: () => number): PointBuyInput {
  const knobs = PRICER_KNOBS;
  const input: PointBuyInput = {
    stress_per_turn: pick(rng, stressGrid(knobs)),
    curve: pick(rng, curveShapes()),
    kinetic_share: round3(knobs.kineticMin + rng() * (knobs.kineticMax - knobs.kineticMin)),
    omega: sampleOmega(rng),
    pierce: round3(rng()),
  };

  // statuses: 0..status_max entries; ids + tiers from the registry
  const statusIds = Object.keys(listStatusPricing());
  const tierMult = getStatusTierMult();
  const nStatus = Math.floor(rng() * (getStatusMax() + 1));
  if (nStatus > 0 && statusIds.length > 0) {
    input.statuses = [];
    for (let i = 0; i < nStatus; i++) {
      input.statuses!.push({
        status_id: pick(rng, statusIds),
        tier: 1 + Math.floor(rng() * Math.max(1, tierMult.length - 1)),
      });
    }
  }

  // specials: 0..special_max riders; ids from the specials section (no _default),
  // levels 1..special_level_max
  const specials = getBalanceValue("specials") as Record<string, unknown>;
  const riderIds = Object.keys(specials).filter((k) => !k.startsWith("_"));
  const nSpecial = Math.floor(rng() * (getSpecialMax() + 1));
  if (nSpecial > 0 && riderIds.length > 0) {
    input.specials = [];
    const levelMax = Math.max(1, getSpecialLevelMax());
    for (let i = 0; i < nSpecial; i++) {
      input.specials!.push({
        rider_id: pick(rng, riderIds),
        level: 1 + Math.floor(rng() * levelMax),
      });
    }
  }

  // drawbacks: the drawback set exists at all ~50%, each field independently
  // on/off with magnitudes from the sampling grids above
  if (rng() < 0.5) {
    const d = input.drawbacks = {};
    if (rng() < 0.5) d.extra_cooldown = pick(rng, EXTRA_COOLDOWN_GRID);
    if (rng() < 0.5) d.self_recoil = pick(rng, SELF_RECOIL_GRID);
    if (rng() < 0.5) d.accuracy_give_up = Math.floor(rng() * (ACCURACY_GIVE_UP_MAX + 1));
    if (rng() < 0.5) d.telegraph = true;
  }

  return input;
}

// ---- classification (over-cap / degenerate — §2) ----

export interface Classification {
  over_cap: boolean;
  degenerate: boolean;
  reasons: string[];
}

/**
 * Over-cap: pricer errors or total > budget. Degenerate: all-points-in-one-axis
 * patterns — stress-dominant, split at the registry extreme, or status-dominant
 * (status_cost is an aggregate in the breakdown, so multi-status dominance also
 * flags; that is intended). Thresholds are harness knobs, not registry.
 */
export function classifyBuild(breakdown: PointBuyBreakdown): Classification {
  const reasons: string[] = [];
  const budget = getBudget().ability_cap;
  const overCap = !breakdown.ok || breakdown.total > budget + 1e-9;
  if (overCap) {
    reasons.push(
      breakdown.ok
        ? `total ${breakdown.total} exceeds budget ${budget}`
        : `pricer errors: ${breakdown.errors.join("; ")}`,
    );
  }
  const degen: string[] = [];
  const gross = breakdown.gross;
  if (gross > 0) {
    if (breakdown.stress_cost >= knobs().degenerateStressFraction * gross) {
      degen.push("stress-dominant (>= knob fraction of gross)");
    }
    const splitMax = getKnobs().split_convex;
    if (breakdown.split_cost >= knobs().degenerateSplitFraction * splitMax) {
      degen.push("split at 100/0 extreme");
    }
    if (
      breakdown.status_cost >= knobs().degenerateStatusFraction * gross &&
      breakdown.status_cost > 0
    ) {
      degen.push("status-dominant (>= knob fraction of gross)");
    }
  }
  reasons.push(...degen);
  return { over_cap: overCap, degenerate: degen.length > 0, reasons };
}

// local accessor so classifyBuild reads knobs without threading them through
const knobs = (): PricerKnobs => PRICER_KNOBS;

// ---- pass runner ----

/**
 * Price `count` seeded samples. Never drops a build — over-cap and degenerate
 * builds are flagged, not silently removed (§2, §7 acceptance).
 */
export function runPricerPass(seed: number, count: number = PRICER_KNOBS.builds): PricerReport {
  const rng = mulberry32(seed);
  const builds: PricedBuild[] = [];
  for (let i = 0; i < count; i++) {
    const input = sampleBuild(rng);
    const breakdown = priceAbilityBuild(input);
    const flags = classifyBuild(breakdown);
    builds.push({ id: `b${seed}-${i}`, seed, index: i, input, breakdown, flags });
  }
  const overCap = builds.filter((b) => b.flags.over_cap).length;
  const degenerate = builds.filter((b) => b.flags.degenerate && !b.flags.over_cap).length;
  return {
    seed,
    count,
    knobs: PRICER_KNOBS,
    builds,
    summary: {
      total: builds.length,
      over_cap: overCap,
      degenerate,
      clean: builds.length - overCap - degenerate,
    },
  };
}

// Re-exported for the sim pass (step 2) and tests: stress scale helper.
export function stressScale(): number {
  return getStress().points_per_unit;
}

/** Status base values (registry-derived, WP1) — for tests and drift checks. */
export function statusBases(): Record<string, number> {
  return listStatusBases();
}