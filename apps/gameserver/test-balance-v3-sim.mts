// WP2 Step 2 tests (WP2-PLAN.md §3/§7): adapter determinism + scaling,
// pierce wiring, mini-sweep determinism, registry version accessor.
// Run: cd apps/gameserver && pnpm exec tsx --test test-balance-v3-sim.mts

import { test } from "node:test";
import assert from "node:assert/strict";
import { getRegistryVersion } from "@wildloom/data";
import type { PointBuyInput } from "@wildloom/combat";
import {
  adaptBuildToUnit, playGame, runSim, gameSeed, SIM_LEVEL,
} from "./balance-v3-sim.js";
import { createBattle, refStat, resolveTurn, maxHpFor } from "./src/arcadeBattle.js";

const base = (over: Partial<PointBuyInput> = {}): PointBuyInput => ({
  stress_per_turn: 40,
  curve: "decay",
  kinetic_share: 0.5,
  ...over,
});

test("registry version accessor returns a positive number", () => {
  const v = getRegistryVersion();
  assert.equal(typeof v, "number");
  assert.ok(v > 0);
});

test("adaptBuildToUnit: deterministic and registry-anchored", () => {
  const a = adaptBuildToUnit(base(), "TH");
  const b = adaptBuildToUnit(base(), "TH");
  assert.deepEqual(a, b);
  // stress == anchor (40) → pool == refStat(level) → wk 0.5 splits evenly
  assert.equal(a.atk, Math.round(refStat(SIM_LEVEL) * 0.5));
  assert.equal(a.spAtk, Math.round(refStat(SIM_LEVEL) * 0.5));
  assert.equal(a.maxHp, maxHpFor(SIM_LEVEL));
  assert.equal(a.hp, a.maxHp);
  assert.equal(a.def, refStat(SIM_LEVEL));
  assert.equal(a.spDef, refStat(SIM_LEVEL));
});

test("adaptBuildToUnit: stress scaling is linear in the offense pool", () => {
  const lo = adaptBuildToUnit(base({ stress_per_turn: 40, kinetic_share: 1 }), "TH");
  const hi = adaptBuildToUnit(base({ stress_per_turn: 80, kinetic_share: 1 }), "TH");
  assert.equal(hi.atk, lo.atk * 2); // anchor-multiple stress doubles the pool exactly (no rounding residue)
});

function meanStrikeDamage(input: PointBuyInput, element: "TH" | "CY", seeds: number): number {
  let total = 0;
  for (let s = 0; s < seeds; s++) {
    const att = adaptBuildToUnit(input, element);
    const def = adaptBuildToUnit(base({ kinetic_share: 0 }), "CY");
    const b = createBattle(s, "A", [att], "D", [def]);
    const hpBefore = def.hp;
    // force a physical-channel strike via custom mods (wk >= 0.5 → physical)
    resolveTurn(b, { move: "strike", custom: {
      move_id: "t", title: "T", liveAction: "strike", channel: "physical",
      strikeScale: 1, pierce: input.pierce ?? 0, powerRatio: 1, hit: 1, guardScale: 1,
    } }, "guard");
    total += hpBefore - def.hp;
  }
  return total / seeds;
}

test("adapter: more stress → strictly more mean strike damage (fixed seeds)", () => {
  const lo = meanStrikeDamage(base({ stress_per_turn: 40, kinetic_share: 1 }), "TH", 32);
  const hi = meanStrikeDamage(base({ stress_per_turn: 80, kinetic_share: 1 }), "TH", 32);
  assert.ok(hi > lo * 1.5, `expected ~2x, got hi=${hi} lo=${lo}`);
});

test("pierce wiring: pierce 1.0 deals strictly more damage than 0", () => {
  const noPierce = meanStrikeDamage(base({ stress_per_turn: 40, kinetic_share: 1, pierce: 0 }), "TH", 32);
  const pierce = meanStrikeDamage(base({ stress_per_turn: 40, kinetic_share: 1, pierce: 1 }), "TH", 32);
  assert.ok(pierce > noPierce, `pierce ${pierce} should exceed ${noPierce}`);
});

test("gameSeed: deterministic per (run, i, j, k, seat) tuple", () => {
  assert.equal(gameSeed(7, 1, 2, 3, 0), gameSeed(7, 1, 2, 3, 0));
  assert.notEqual(gameSeed(7, 1, 2, 3, 0), gameSeed(7, 2, 1, 3, 0));
  assert.notEqual(gameSeed(7, 1, 2, 3, 0), gameSeed(8, 1, 2, 3, 0));
});

test("playGame: same seed → same result and turn count", () => {
  const a = playGame(gameSeed(7, 0, 1, 0, 0), base(), base({ stress_per_turn: 60 }), "TH", "CY");
  const b = playGame(gameSeed(7, 0, 1, 0, 0), base(), base({ stress_per_turn: 60 }), "TH", "CY");
  assert.deepEqual(a, b);
  assert.ok(a.turns > 0);
});

test("runSim: mini sweep is deterministic (generated_at excluded)", () => {
  const opts = { seed: 7, builds: 4, games: 2, level: 5 };
  const r1 = runSim(opts);
  const r2 = runSim(opts);
  const strip = (r: typeof r1) => ({ ...r, generated_at: "" });
  assert.deepEqual(strip(r1), strip(r2));
  assert.equal(r1.builds.length, 4);
  assert.equal(r1.n_builds, 4);
  assert.equal(r1.registry_version, getRegistryVersion());
  for (const b of r1.builds) {
    assert.ok(b.win_rate >= 0 && b.win_rate <= 1);
    assert.ok(b.games > 0);
    assert.ok(b.priced_not_simulated.includes("omega"));
  }
  // pair matrix is square with a null diagonal
  assert.equal(r1.pair_matrix.length, 4);
  for (let i = 0; i < 4; i++) assert.equal(r1.pair_matrix[i]![i], null);
});