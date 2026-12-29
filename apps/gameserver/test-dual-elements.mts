// E05 — dual-element trial. Live 1v1 stays on the single-affinity chart.
// Run from apps/gameserver: node --import tsx --test test-dual-elements.mts
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  AFFINITY, ELEMENTS, typeMultiplier, type Element,
} from "./src/arcadeBattle.js";
import {
  DUAL_ELEMENTS_LIVE, DUAL_MULT_MAX, DUAL_MULT_MIN, SINGLE_RESIST, SINGLE_WEAK,
  UNRESTRICTED_DOUBLE_RESIST, UNRESTRICTED_DOUBLE_WEAK, affinityBonus, affinitiesOf,
  clampDualMultiplier, dualMatchup, dualPairs, dualStrikeFactor, dualTypeMultiplier,
  evaluateEveryPair, geometricMean, hostTypeMultiplier, summarizePairEvaluation,
} from "./src/dualElements.js";

const EPS = 1e-12;
const dual = (primary: Element, secondary: Element) => ({ primary, secondary });
const single = (primary: Element) => ({ primary });

test("live switch stays off and host lookup ignores secondary affinities", () => {
  assert.equal(DUAL_ELEMENTS_LIVE, false);
  for (const att of ELEMENTS) {
    for (const def of ELEMENTS) {
      const live = typeMultiplier(att, def);
      assert.equal(hostTypeMultiplier(single(att), single(def)), live);
      assert.equal(hostTypeMultiplier(dual(att, "Tide"), dual(def, "Ember")), live);
    }
  }
  const trial = hostTypeMultiplier(single("Tide"), dual("Ember", "Bloom"), { dual: true });
  assert.ok(Math.abs(trial - 1) < EPS);
  assert.notEqual(trial, typeMultiplier("Tide", "Ember"));
});

test("clamp keeps multipliers inside [2/3, 1.5]", () => {
  assert.equal(DUAL_MULT_MIN, 2 / 3);
  assert.equal(DUAL_MULT_MAX, 1.5);
  assert.equal(clampDualMultiplier(UNRESTRICTED_DOUBLE_RESIST), DUAL_MULT_MIN);
  assert.equal(clampDualMultiplier(UNRESTRICTED_DOUBLE_WEAK), DUAL_MULT_MAX);
  assert.equal(clampDualMultiplier(SINGLE_RESIST), SINGLE_RESIST);
  assert.equal(clampDualMultiplier(1), 1);
  assert.equal(clampDualMultiplier(SINGLE_WEAK), SINGLE_WEAK);
  assert.equal(clampDualMultiplier(0.5), DUAL_MULT_MIN);
  assert.equal(clampDualMultiplier(2), DUAL_MULT_MAX);
  assert.ok(UNRESTRICTED_DOUBLE_RESIST < DUAL_MULT_MIN);
  assert.ok(UNRESTRICTED_DOUBLE_WEAK > DUAL_MULT_MAX);
});

test("single-element fallback matches the live chart and one affinity bonus", () => {
  for (const att of ELEMENTS) {
    for (const def of ELEMENTS) {
      const live = typeMultiplier(att, def);
      const match = dualMatchup(single(att), single(def));
      assert.equal(match.singles.length, 1);
      assert.ok(Math.abs(match.multiplier - live) < EPS);
      assert.equal(match.doubleResistance, false);
      assert.ok(Math.abs(dualStrikeFactor(single(att), single(def), true) - live) < EPS);
      assert.ok(Math.abs(dualStrikeFactor(single(att), single(def), false) - live * AFFINITY) < EPS);
    }
  }
  assert.ok(Math.abs(dualTypeMultiplier(single("Tide"), single("Ember")) - SINGLE_WEAK) < EPS);
  assert.ok(Math.abs(dualTypeMultiplier(dual("Tide", "Tide"), dual("Ember", "Ember")) - SINGLE_WEAK) < EPS);
});

test("geometric mean uses two single-affinity multipliers and at most one affinity bonus", () => {
  const mixed = dualMatchup(single("Tide"), dual("Ember", "Bloom"));
  assert.equal(mixed.singles.length, 2);
  assert.ok(Math.abs(mixed.geometricMean - geometricMean(mixed.singles)) < EPS);
  assert.ok(Math.abs(mixed.multiplier - Math.sqrt(SINGLE_WEAK * SINGLE_RESIST)) < 1e-12);
  assert.ok(Math.abs(mixed.multiplier - 1) < 1e-12);

  const swapped = dualTypeMultiplier(single("Tide"), dual("Bloom", "Ember"));
  assert.ok(Math.abs(swapped - mixed.multiplier) < EPS);

  const both = dualMatchup(dual("Tide", "Volt"), dual("Ember", "Ferro"));
  assert.equal(both.singles.length, 4);
  assert.ok(Math.abs(both.multiplier - geometricMean(both.singles)) < EPS);

  assert.equal(affinityBonus("Ember", dual("Ember", "Tide"), false), AFFINITY);
  assert.equal(affinityBonus("Tide", dual("Ember", "Tide"), false), AFFINITY);
  assert.equal(affinityBonus("Bloom", dual("Ember", "Tide"), false), 1);
  assert.equal(affinityBonus("Ember", dual("Ember", "Tide"), true), 1);
  const factor = dualStrikeFactor(dual("Ember", "Tide"), single("Bloom"), false, "Ember");
  const type = dualTypeMultiplier(dual("Ember", "Tide"), single("Bloom"));
  assert.ok(Math.abs(factor - type * AFFINITY) < EPS);
  assert.ok(Math.abs(factor - type * AFFINITY * AFFINITY) > 0.01);
});

test("every pair stays in range and forbids unrestricted double resistance", () => {
  const pairs = dualPairs();
  assert.equal(pairs.length, 45);
  assert.equal(affinitiesOf(dual("Ember", "Tide")).length, 2);

  const evaluation = evaluateEveryPair();
  assert.equal(evaluation.live, false);
  assert.equal(evaluation.pairCount, 45);
  assert.equal(evaluation.rowCount, 10 * 10 + 10 * 45 + 45 * 10 + 45 * 45);
  assert.equal(evaluation.singleFallbackMismatches, 0);
  assert.ok(evaluation.min >= DUAL_MULT_MIN - EPS);
  assert.ok(evaluation.max <= DUAL_MULT_MAX + EPS);
  assert.ok(evaluation.doubleResistanceCount > 0);
  assert.ok(evaluation.unrestrictedProductEscapes > 0);

  for (const row of evaluation.rows) {
    assert.ok(row.multiplier >= DUAL_MULT_MIN - EPS, `${row.attacker} vs ${row.defender}`);
    assert.ok(row.multiplier <= DUAL_MULT_MAX + EPS, `${row.attacker} vs ${row.defender}`);
    if (row.doubleResistance) {
      assert.ok(Math.abs(row.multiplier - UNRESTRICTED_DOUBLE_RESIST) > 1e-9);
      assert.ok(row.multiplier >= DUAL_MULT_MIN - EPS);
      if (row.attackerCount === 1 && row.defenderCount === 2) {
        assert.ok(Math.abs(row.unrestrictedProduct - UNRESTRICTED_DOUBLE_RESIST) < 1e-9);
        assert.ok(Math.abs(row.multiplier - SINGLE_RESIST) < EPS);
      }
    }
  }

  const tideVsBloomFrost = dualMatchup(single("Tide"), dual("Bloom", "Frost"));
  assert.equal(tideVsBloomFrost.doubleResistance, true);
  assert.ok(Math.abs(tideVsBloomFrost.unrestrictedProduct - UNRESTRICTED_DOUBLE_RESIST) < 1e-9);
  assert.ok(Math.abs(tideVsBloomFrost.multiplier - SINGLE_RESIST) < EPS);
  assert.notEqual(tideVsBloomFrost.multiplier, tideVsBloomFrost.unrestrictedProduct);

  const summary = summarizePairEvaluation(evaluation);
  assert.match(summary, /45 unordered dual types/);
  assert.match(summary, /Live switch false/);
});
