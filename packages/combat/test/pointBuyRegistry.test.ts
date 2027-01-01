// WP1 step 4 — registry-driven pricing tests (WP1-PLAN §5a-c):
//   (a) runtime registry edits change prices (priceAbilityBuild reads the
//       accessors live per call, D13),
//   (b) invalid registry shapes throw naming the offending key,
//   (c) derived status ordering is sane (D12: frozen > seared > hypothermic;
//       the incoming-amplification statuses are the documented top tier).
import { afterEach, describe, expect, it } from "vitest";

import {
  getBudget,
  getKnobs,
  getSpecialPricing,
  getStatusPricing,
  listStatusPricing,
  validateBalanceSections,
} from "@wildloom/data";
import { priceAbilityBuild } from "../src/composer/pointBuy";

/** Restore hooks for live-registry mutations (a). */
const undo: Array<() => void> = [];
afterEach(() => {
  while (undo.length) undo.pop()!();
});

const base = {
  stress_per_turn: 10,
  curve: "decay" as const,
  kinetic_share: 0.5,
};

describe("point-buy tracks the registry at runtime (§5a)", () => {
  it("budget cap mutation changes what fits", () => {
    const input = { ...base, stress_per_turn: 60 }; // total ≈ 60, no riders
    expect(priceAbilityBuild(input).ok).toBe(true); // under the real cap
    const budget = getBudget();
    const orig = budget.ability_cap;
    budget.ability_cap = orig - 50;
    undo.push(() => {
      budget.ability_cap = orig;
    });
    const b = priceAbilityBuild(input);
    expect(b.ok).toBe(false);
    expect(b.budget).toBe(orig - 50);
    expect(b.errors.some((e) => /over the/.test(e))).toBe(true);
  });

  it("split knob mutation changes split cost proportionally", () => {
    const input = { ...base, kinetic_share: 1 }; // full extreme
    const before = priceAbilityBuild(input).split_cost;
    const knobs = getKnobs();
    const orig = knobs.split_convex;
    knobs.split_convex = orig * 2;
    undo.push(() => {
      knobs.split_convex = orig;
    });
    expect(priceAbilityBuild(input).split_cost).toBe(before * 2);
  });

  it("status base mutation changes status cost (base × tier_mult)", () => {
    const pricing = getStatusPricing("seared");
    expect(pricing).toBeDefined();
    const orig = pricing!.base;
    pricing!.base = 60;
    undo.push(() => {
      pricing!.base = orig;
    });
    const b = priceAbilityBuild({
      ...base,
      statuses: [{ status_id: "seared", tier: 2 }],
    });
    expect(b.status_cost).toBe(60 * pricing!.tier_mult[2]!);
  });

  it("unknown status id is a hard error, not a silent zero (§5)", () => {
    const b = priceAbilityBuild({
      ...base,
      statuses: [{ status_id: "burn", tier: 1 }],
    });
    expect(b.status_cost).toBe(0);
    expect(b.ok).toBe(false);
    expect(b.errors.some((e) => /Unknown status id "burn"/.test(e))).toBe(true);
  });

  it("special rider base mutation changes special cost (base × level2_mult)", () => {
    const pricing = getSpecialPricing("reflect");
    const orig = pricing.base;
    pricing.base = 20;
    undo.push(() => {
      pricing.base = orig;
    });
    const b = priceAbilityBuild({
      ...base,
      specials: [{ rider_id: "reflect", level: 2 }],
    });
    expect(b.special_cost).toBe(20 * pricing.level2_mult);
  });
});

describe("invalid registry shapes throw naming the key (§5b)", () => {
  type Reg = Record<string, unknown>;

  /** Minimal complete registry fixture (mirrors the real shape). */
  function validRegistry(): Reg {
    return {
      budget: { ability_cap: 100, pillar_subcap_fraction: 0.6, loadout_moves: 12 },
      stress: { points_per_unit: 1 },
      curve_mult: { decay: 1, ramp: 0.9, oscillate: 0.95, threshold: 1.05 },
      knobs: { split_convex: 12, geometry_convex: 8, pierce_k: 20, pierce_exponent: 1.5 },
      statuses: { seared: { base: 30, tier_mult: [0, 1, 1.8, 3.2] } },
      status_tier_mult: [0, 1, 1.8, 3.2],
      status_max: 2,
      specials: { _default: { base: 14, level2_mult: 1.85 } },
      special_max: 2,
      special_level_max: 2,
      drawbacks: {
        refund_per_extra_cooldown: 4,
        refund_per_recoil: 30,
        refund_per_accuracy_point: 0.5,
        refund_telegraph: 6,
        refund_cap_fraction: 0.35,
      },
      reference: {
        reference_battle_turns: 12,
        reference_incoming_stress: 40,
        dot_points_per_smax_fraction: 250,
        mitigation_points_per_unit: 60,
        amplify_points_per_unit: 60,
        action_denial_points: 40,
      },
    };
  }

  it("accepts the fixture", () => {
    expect(() => validateBalanceSections(validRegistry())).not.toThrow();
  });

  it("throws naming the key when a section is missing", () => {
    const bad = validRegistry();
    delete bad.knobs;
    expect(() => validateBalanceSections(bad)).toThrow(/knobs/);
  });

  it("throws naming the key when a knob is non-positive", () => {
    const bad = validRegistry();
    (bad.knobs as Reg).pierce_k = 0;
    expect(() => validateBalanceSections(bad)).toThrow(/knobs\.pierce_k/);
  });

  it("throws naming the key when a derived status base is not > 0", () => {
    const bad = validRegistry();
    (bad.statuses as Reg).seared = { base: 0, tier_mult: [0, 1, 1.8, 3.2] };
    expect(() => validateBalanceSections(bad)).toThrow(/statuses\.seared\.base/);
  });

  it("throws naming the key when a refund fraction is out of [0,1]", () => {
    const bad = validRegistry();
    (bad.drawbacks as Reg).refund_cap_fraction = 2;
    expect(() => validateBalanceSections(bad)).toThrow(/drawbacks\.refund_cap_fraction/);
  });
});

describe("derived status ordering is sane (§5c, restated per D12)", () => {
  it("tier-1 ordering: frozen > seared > hypothermic", () => {
    const pricing = listStatusPricing();
    expect(pricing.frozen!.base).toBeGreaterThan(pricing.seared!.base);
    expect(pricing.seared!.base).toBeGreaterThan(pricing.hypothermic!.base);
  });

  it("documents the top tier: incoming-amp statuses outrank frozen (D12)", () => {
    const pricing = listStatusPricing();
    expect(pricing.waterlogged!.base).toBeGreaterThan(pricing.frozen!.base);
    expect(pricing.fractured!.base).toBeGreaterThan(pricing.frozen!.base);
  });

  it("every status carries {base, value, tier_mult, formula_id, note}", () => {
    const pricing = listStatusPricing();
    expect(Object.keys(pricing).length).toBe(12);
    for (const [id, p] of Object.entries(pricing)) {
      expect(p.base, `${id} base`).toBeGreaterThan(0);
      expect(p.tier_mult, `${id} tier_mult`).toEqual([0, 1.0, 1.8, 3.2]);
      const entry = pricing[id] as Record<string, unknown>;
      expect(entry.value, `${id} value`).toBe(p.base);
      expect(typeof entry.formula_id, `${id} formula_id`).toBe("string");
      expect(String(entry.formula_id)).toMatch(/^s3\./);
      expect(typeof entry.note, `${id} note`).toBe("string");
    }
  });
});