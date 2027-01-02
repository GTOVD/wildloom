// WP2 Step 1 tests (WP2-PLAN.md §2/§7): pricer sampler determinism,
// registry-constrained axes, over-cap + degenerate flagging, pass consistency.
// Run: cd apps/gameserver && pnpm exec tsx --test test-balance-v3.mts

import { test } from "node:test";
import assert from "node:assert/strict";
import { priceAbilityBuild, type PointBuyInput } from "@wildloom/combat";
import {
  getBudget,
  getCurveMultipliers,
  listStatusPricing,
  getStatusTierMult,
  getStatusMax,
  getSpecialMax,
} from "@wildloom/data";
import { DOT_CURVE_SHAPES } from "@wildloom/types";
import {
  mulberry32,
  sampleBuild,
  runPricerPass,
  classifyBuild,
  PRICER_KNOBS,
  statusBases,
} from "./balance-v3-pricer.js";

test("mulberry32: deterministic and in [0,1)", () => {
  const a = mulberry32(123);
  const b = mulberry32(123);
  for (let i = 0; i < 100; i++) {
    const v = a();
    assert.equal(v, b());
    assert.ok(v >= 0 && v < 1, `out of range: ${v}`);
  }
});

test("sampleBuild: same seed yields identical inputs; different seed differs", () => {
  const seq = (seed: number) => {
    const rng = mulberry32(seed);
    return JSON.stringify(Array.from({ length: 8 }, () => sampleBuild(rng)));
  };
  assert.equal(seq(7), seq(7));
  assert.notEqual(seq(7), seq(8));
});

test("sampleBuild: axes conform to registry constraints", () => {
  const rng = mulberry32(99);
  const statusIds = new Set(Object.keys(listStatusPricing()));
  const tierMax = Math.max(1, getStatusTierMult().length - 1);
  const curveKeys = new Set(Object.keys(getCurveMultipliers()));
  for (let i = 0; i < 64; i++) {
    const b = sampleBuild(rng);
    assert.ok(DOT_CURVE_SHAPES.includes(b.curve), `bad curve ${b.curve}`);
    assert.ok(curveKeys.has(b.curve), `curve ${b.curve} missing from registry curve_mult`);
    assert.ok(
      b.kinetic_share >= PRICER_KNOBS.kineticMin - 1e-9 &&
        b.kinetic_share <= PRICER_KNOBS.kineticMax + 1e-9,
      `kinetic_share out of range: ${b.kinetic_share}`,
    );
    if (b.statuses) {
      assert.ok(b.statuses.length <= getStatusMax(), "too many statuses");
      for (const s of b.statuses) {
        assert.ok(statusIds.has(s.status_id), `unknown status ${s.status_id}`);
        assert.ok(s.tier >= 1 && s.tier <= tierMax, `tier out of range: ${s.tier}`);
      }
    }
    if (b.specials) {
      assert.ok(b.specials.length <= getSpecialMax(), "too many specials");
      for (const sp of b.specials) {
        assert.ok(sp.level >= 1, `level out of range: ${sp.level}`);
      }
    }
  }
});

test("classifyBuild: extreme stress flags over-cap", () => {
  const input: PointBuyInput = {
    stress_per_turn: 500,
    curve: "decay",
    kinetic_share: 0.5,
    omega: { concussive: 1, piercing: 0, slashing: 0 },
  };
  const bd = priceAbilityBuild(input);
  const f = classifyBuild(bd);
  assert.ok(f.over_cap, `expected over_cap, got ok=${bd.ok} total=${bd.total}`);
  assert.ok(f.reasons.length > 0);
});

test("classifyBuild: status-dominant build flags degenerate", () => {
  const bases = statusBases();
  const topId = Object.entries(bases).sort((a, b) => b[1] - a[1])[0]![0];
  const tierMax = Math.max(1, getStatusTierMult().length - 1);
  const input: PointBuyInput = {
    stress_per_turn: PRICER_KNOBS.stressMin,
    curve: "decay",
    kinetic_share: 0.5,
    omega: { concussive: 1, piercing: 0, slashing: 0 },
    statuses: [{ status_id: topId, tier: tierMax }],
  };
  const bd = priceAbilityBuild(input);
  const f = classifyBuild(bd);
  assert.ok(
    bd.status_cost >= PRICER_KNOBS.degenerateStatusFraction * bd.gross,
    `expected status-dominant: status=${bd.status_cost} gross=${bd.gross}`,
  );
  assert.ok(f.degenerate, `expected degenerate, reasons: ${f.reasons.join("; ")}`);
  assert.ok(f.reasons.some((r) => r.includes("status-dominant")));
});

test("runPricerPass: deterministic, complete, summary consistent", () => {
  const r1 = runPricerPass(42, PRICER_KNOBS.quickBuilds);
  const r2 = runPricerPass(42, PRICER_KNOBS.quickBuilds);
  assert.equal(JSON.stringify(r1.builds), JSON.stringify(r2.builds));
  assert.equal(r1.builds.length, r1.count);
  assert.equal(r1.summary.total, r1.count);
  assert.equal(
    r1.summary.over_cap + r1.summary.degenerate + r1.summary.clean,
    r1.count,
    "summary buckets must partition the sample",
  );
  const r3 = runPricerPass(43, PRICER_KNOBS.quickBuilds);
  assert.notEqual(JSON.stringify(r1.builds), JSON.stringify(r3.builds));
  // every build carries a full breakdown (never dropped — §2 acceptance)
  for (const b of r1.builds) {
    assert.equal(typeof b.breakdown.total, "number");
    assert.ok(Array.isArray(b.breakdown.errors));
    assert.equal(typeof b.flags.over_cap, "boolean");
    assert.equal(typeof b.flags.degenerate, "boolean");
  }
});

test("runPricerPass: summary counts agree with per-build flags", () => {
  const r = runPricerPass(7, PRICER_KNOBS.quickBuilds);
  const over = r.builds.filter((b) => b.flags.over_cap).length;
  const degen = r.builds.filter((b) => b.flags.degenerate && !b.flags.over_cap).length;
  assert.equal(r.summary.over_cap, over);
  assert.equal(r.summary.degenerate, degen);
  assert.ok(getBudget().ability_cap > 0, "registry budget must be positive");
});