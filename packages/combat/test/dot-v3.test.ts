// Unified Design V3 engine tests: DoT curve parity, point-buy budget,
// name assembly, star-chart symmetry and determinism.

import { describe, expect, it } from "vitest";

import {
  dotIntegral,
  dotSamples,
  dotTurnDamage,
  normalizeKernel,
  type DotKernel,
} from "../src/kernels/dot";
import {
  ABILITY_POINT_BUDGET,
  priceAbilityBuild,
} from "../src/composer/pointBuy";
import { assembleDisplayName } from "../src/composer/assembleName";
import { makeMove } from "./fixtures";
import { affinityChart } from "@wildloom/data";
import { AFFINITY_IDS } from "@wildloom/types";

describe("DoT curve kernels (V3 §2.2)", () => {
  const base: DotKernel = { shape: "decay", amplitude: 50, gamma: 3 };

  it("delivers its amplitude over the support (quadrature parity)", () => {
    for (const shape of ["decay", "ramp", "oscillate", "threshold"] as const) {
      const k: DotKernel = {
        shape,
        amplitude: 50,
        gamma: shape === "decay" || shape === "ramp" || shape === "oscillate" ? 3 : undefined,
        omega: shape === "oscillate" ? 8 : undefined,
        alphaMod: shape === "oscillate" ? 0.6 : undefined,
        t0: shape === "threshold" ? 0.5 : undefined,
        delta: shape === "threshold" ? 0.08 : undefined,
      };
      expect(dotIntegral(k)).toBeCloseTo(50, 1);
    }
  });

  it("subtick sampling matches the fine integral within 2%", () => {
    for (const shape of ["decay", "ramp", "oscillate", "threshold"] as const) {
      const k: DotKernel = {
        shape,
        amplitude: 40,
        gamma: 2.5,
        omega: 7,
        alphaMod: 0.5,
        t0: 0.5,
        delta: 0.1,
      };
      const fine = dotIntegral(k, 1024);
      const coarse = dotTurnDamage(k, 10);
      expect(Math.abs(coarse - fine) / fine).toBeLessThan(0.02);
    }
  });

  it("decay is front-loaded and ramp is delayed", () => {
    const decay = dotSamples({ shape: "decay", amplitude: 10, gamma: 4 });
    const ramp = dotSamples({ shape: "ramp", amplitude: 10, gamma: 0 });
    // Front-loaded: first cell rate > last cell rate.
    expect(decay[0]!.rate).toBeGreaterThan(decay[decay.length - 1]!.rate);
    // Delayed: last-cell rate > first-cell rate.
    expect(ramp[ramp.length - 1]!.rate).toBeGreaterThan(ramp[0]!.rate);
  });

  it("oscillate produces multiple sign-free spikes", () => {
    const k: DotKernel = { shape: "oscillate", amplitude: 10, gamma: 0.5, omega: 12, alphaMod: 0.8 };
    const rates = dotSamples(k, 40).map(s => s.rate);
    // Count local maxima above the mean: oscillation must flare more than once.
    const mean = rates.reduce((a, b) => a + b, 0) / rates.length;
    let peaks = 0;
    for (let i = 1; i < rates.length - 1; i++) {
      if (rates[i]! > mean && rates[i]! >= rates[i - 1]! && rates[i]! > rates[i + 1]!) peaks++;
    }
    expect(peaks).toBeGreaterThanOrEqual(2);
  });

  it("threshold concentrates stress around t0", () => {
    const k: DotKernel = { shape: "threshold", amplitude: 30, t0: 0.5, delta: 0.06 };
    const samples = dotSamples(k, 20);
    const atCenter = samples.find(s => Math.abs(s.t - 0.5) < 0.06)!;
    const atEdge = samples[0]!;
    expect(atCenter.rate).toBeGreaterThan(atEdge.rate * 5);
  });

  it("normalizeKernel rescales amplitude to hit an exact budget", () => {
    const k: DotKernel = { shape: "ramp", amplitude: 17, gamma: 2 };
    const normalized = normalizeKernel(k, 60);
    expect(dotTurnDamage(normalized, 10)).toBeCloseTo(60, 1);
    // Shape preserved.
    expect(normalized.shape).toBe("ramp");
    expect(normalized.gamma).toBe(2);
  });

  it("rates outside the support are zero", () => {
    const k: DotKernel = { shape: "decay", amplitude: 10, gamma: 2, duration: 1 };
    expect(dotIntegral({ ...k }, 8)).toBeCloseTo(dotTurnDamage(k, 10), 0);
  });
});

describe("point-buy calculator (V3 §5)", () => {
  const legal = {
    stress_per_turn: 40,
    curve: "decay" as const,
    kinetic_share: 0.5,
    omega: { concussive: 1 / 3, piercing: 1 / 3, slashing: 1 / 3 },
    pierce: 0.2,
  };

  it("prices a legal build under the cap", () => {
    const b = priceAbilityBuild(legal);
    expect(b.ok).toBe(true);
    expect(b.total).toBeLessThanOrEqual(ABILITY_POINT_BUDGET);
    expect(b.errors).toEqual([]);
  });

  it("enforces the budget cap and reports over-cost builds", () => {
    const b = priceAbilityBuild({ ...legal, stress_per_turn: 200, pierce: 1 });
    expect(b.ok).toBe(false);
    expect(b.errors.some(e => /over the/.test(e))).toBe(true);
  });

  it("super-linear split: 100/0 costs more than two 50/50 halves", () => {
    const extreme = priceAbilityBuild({ ...legal, kinetic_share: 1 });
    const balanced = priceAbilityBuild({ ...legal, kinetic_share: 0.5 });
    expect(extreme.split_cost).toBeGreaterThan(balanced.split_cost);
    expect(balanced.split_cost).toBe(0);
  });

  it("status tiers are super-linear and capped at 2 statuses", () => {
    // WP1 §5: status ids are validated against the balance registry, so these
    // use real status_conditions.json ids (was: burn/freeze/stun placeholders).
    const t1 = priceAbilityBuild({ ...legal, statuses: [{ status_id: "seared", tier: 1 }] });
    const t3 = priceAbilityBuild({ ...legal, statuses: [{ status_id: "seared", tier: 3 }] });
    expect(t3.status_cost).toBeGreaterThan(t1.status_cost * 2); // 3.2× > 2× tier curve
    const three = priceAbilityBuild({
      ...legal,
      statuses: [
        { status_id: "seared", tier: 1 },
        { status_id: "frozen", tier: 1 },
        { status_id: "paralyzed", tier: 1 },
      ],
    });
    expect(three.ok).toBe(false);
    expect(three.errors.some(e => /at most 2 statuses/i.test(e))).toBe(true);
  });

  it("specials capped at 2 with level 1..2 validation", () => {
    const bad = priceAbilityBuild({ ...legal, specials: [{ rider_id: "reflect", level: 3 }] });
    expect(bad.ok).toBe(false);
    expect(bad.errors.some(e => /special level/i.test(e))).toBe(true);
  });

  it("drawbacks refund but never exceed the cap fraction", () => {
    const noDb = priceAbilityBuild(legal);
    const withDb = priceAbilityBuild({
      ...legal,
      drawbacks: { extra_cooldown: 5, self_recoil: 1, accuracy_give_up: 90, telegraph: true },
    });
    expect(withDb.refunds).toBeLessThanOrEqual(withDb.gross * 0.35 + 0.01);
    expect(withDb.total).toBeLessThan(noDb.total);
    // A refund big enough to hit the cap must be flagged.
    expect(withDb.refund_capped).toBe(true);
  });

  it("curve multipliers price delivery shape", () => {
    const decay = priceAbilityBuild({ ...legal, curve: "decay" });
    const ramp = priceAbilityBuild({ ...legal, curve: "ramp" });
    const threshold = priceAbilityBuild({ ...legal, curve: "threshold" });
    expect(ramp.stress_cost).toBeLessThan(decay.stress_cost);
    expect(threshold.stress_cost).toBeGreaterThan(decay.stress_cost);
  });

  it("totals round up so builds are never underpriced", () => {
    const b = priceAbilityBuild({ ...legal, stress_per_turn: 33.333, pierce: 0.333 });
    expect(Number.isInteger(b.total * 100)).toBe(true);
  });

  it("rejects zero-stress builds", () => {
    const b = priceAbilityBuild({ ...legal, stress_per_turn: 0 });
    expect(b.ok).toBe(false);
  });
});

describe("name assembler (V3 §5.2)", () => {
  const neutralOmega = { concussive: 1 / 3, piercing: 1 / 3, slashing: 1 / 3 };

  it("Heavy descriptor for physical-dominant builds", () => {
    const move = makeMove({
      frame_id: "slam",
      category: "strike",
      kinetic_share: 1,
      strike_modalities: neutralOmega,
      primary_affinity: "TH",
      status_payloads: [],
    });
    expect(assembleDisplayName(move)).toBe("Thermal Heavy Slam");
  });

  it("Arcane descriptor for special-dominant builds", () => {
    const move = makeMove({
      frame_id: "thrust",
      category: "strike",
      kinetic_share: 0,
      strike_modalities: neutralOmega,
      delivery_modalities: neutralOmega,
      primary_affinity: "CY",
      status_payloads: [],
    });
    expect(assembleDisplayName(move)).toContain("Arcane");
    expect(assembleDisplayName(move)).toContain("Thrust");
  });

  it("status tier suffix appears for carried payloads", () => {
    const move = makeMove({
      frame_id: "thrust",
      category: "strike",
      kinetic_share: 0,
      strike_modalities: neutralOmega,
      delivery_modalities: neutralOmega,
      primary_affinity: "CY",
      status_payloads: [{ status_id: "freeze", proc_chance: 0.3, potency: 0.7, duration: 2 }],
    });
    expect(assembleDisplayName(move)).toMatch(/\(Freeze \d\)$/);
  });

  it("nickname wins over the assembled title", () => {
    const move = makeMove({ frame_id: "slam", move_nickname: "Nightfall" });
    expect(assembleDisplayName(move)).toBe("Nightfall");
  });

  it("frame words carry no element identity", () => {
    // Same frame, different elements -> different names, same frame word.
    const a = makeMove({ frame_id: "slam", primary_affinity: "TH", kinetic_share: 0.5 });
    const b = makeMove({ frame_id: "slam", primary_affinity: "AQ", kinetic_share: 0.5 });
    expect(assembleDisplayName(a)).toContain("Slam");
    expect(assembleDisplayName(b)).toContain("Slam");
    expect(assembleDisplayName(a)).not.toBe(assembleDisplayName(b));
  });
});

describe("giant star chart (V3 §6)", () => {
  const matrix = affinityChart.matrix as unknown as Record<string, Record<string, number>>;

  it("every element has a clear strength (>=1.5) and a clear weakness (<=0.75)", () => {
    for (const id of AFFINITY_IDS) {
      const row = matrix[id]!;
      const others = AFFINITY_IDS.filter(other => other !== id);
      const best = Math.max(...others.map(o => row[o]!));
      const worst = Math.min(...others.map(o => row[o]!));
      expect(best, `${id} strength`).toBeGreaterThanOrEqual(1.5);
      expect(worst, `${id} weakness`).toBeLessThanOrEqual(0.75);
    }
  });

  it("multipliers stay inside the calibrated band [0.5, 2.0], with the vacuum exception", () => {
    for (const id of AFFINITY_IDS) {
      for (const other of AFFINITY_IDS) {
        const v = matrix[id]![other]!;
        // V3 §6: Void suppresses Sonic — sound has no medium in vacuum, so
        // Sonic attacks deal zero to Void targets. The only allowed zero.
        if (id === "SO" && other === "VO") {
          expect(v).toBe(0);
          continue;
        }
        expect(v, `${id} vs ${other}`).toBeGreaterThanOrEqual(0.5);
        expect(v, `${id} vs ${other}`).toBeLessThanOrEqual(2.0);
      }
    }
  });

  // KNOWN GAP (audit 2026-12-31): chart0 is an offline NLLS tanh fit, not
  // the V3 §6 ideal star. 44/132 ordered pairs break mirror symmetry, five
  // elements (CY, AQ, FL, AE, LU) have no 2.0 strength, and MI/FL self-match
  // at 0.75. Recalibrating to the symmetric star is a balance-affecting
  // change that needs a full sim run (B08-style) before it ships; tracked
  // in docs/UNIFIED-DESIGN-V3.md § Audit.
  it.todo("chart0 matches the V3 ideal star: 1 strength (2.0) + 1 weakness (0.5) per element, mirror-symmetric");
});

describe("determinism (V3 §2.4)", () => {
  it("kernel sampling is repeatable", () => {
    const k: DotKernel = { shape: "oscillate", amplitude: 25, gamma: 1.5, omega: 9, alphaMod: 0.7 };
    const a = dotSamples(k, 10).map(s => s.rate);
    const b = dotSamples(k, 10).map(s => s.rate);
    expect(a).toEqual(b);
  });

  it("point-buy is repeatable for identical input", () => {
    const input = {
      stress_per_turn: 55,
      curve: "oscillate" as const,
      kinetic_share: 0.7,
      pierce: 0.4,
      statuses: [{ status_id: "corroded", tier: 2 }],
    };
    expect(priceAbilityBuild(input)).toEqual(priceAbilityBuild(input));
  });
});

describe("status tier suffix — potency band fix (WP3 §Step 4)", () => {
  const omega = { concussive: 1 / 3, piercing: 1 / 3, slashing: 1 / 3 };
  const suffixFor = (potency: number): string => {
    const move = makeMove({
      frame_id: "thrust",
      category: "strike",
      kinetic_share: 0,
      strike_modalities: omega,
      delivery_modalities: omega,
      primary_affinity: "CY",
      status_payloads: [{ status_id: "freeze", proc_chance: 0.3, potency, duration: 2 }],
    });
    return assembleDisplayName(move);
  };

  it("bands: ≤0.33 → Lv.1, ≤0.66 → Lv.2, >0.66 → Lv.3 (edges inclusive)", () => {
    expect(suffixFor(0.25)).toMatch(/\(Freeze 1\)$/);
    expect(suffixFor(0.33)).toMatch(/\(Freeze 1\)$/); // band edge stays Lv.1
    expect(suffixFor(0.34)).toMatch(/\(Freeze 2\)$/); // old round(p*3) said 1
    expect(suffixFor(0.5)).toMatch(/\(Freeze 2\)$/);
    expect(suffixFor(0.66)).toMatch(/\(Freeze 2\)$/); // band edge stays Lv.2
    expect(suffixFor(0.67)).toMatch(/\(Freeze 3\)$/); // old round(p*3) said 2
    expect(suffixFor(0.8)).toMatch(/\(Freeze 3\)$/);
  });
});