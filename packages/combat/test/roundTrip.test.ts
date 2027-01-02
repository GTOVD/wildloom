// WP3 §Step 3 — build ↔ MoveInstance round-trip (lossless + deterministic).
import { describe, it, expect } from "vitest";
import type { MoveInstance } from "@wildloom/types";
import { statusConditions } from "@wildloom/data";
import {
  buildToMoveInstance,
  moveInstanceToBuild,
  potencyToTier,
  tierToPotency,
  type MoveInstanceContext,
} from "../src/composer/roundTrip";
import { priceAbilityBuild, type PointBuyInput } from "../src/composer/pointBuy";

function makeCtx(): MoveInstanceContext {
  return {
    move_id: "mv_test_1",
    frame_id: "fr_test",
    system_display_title: "Test Frame",
    category: "strike" as MoveInstance["category"],
    blend_eta: 0,
    base_power: 10,
    accuracy: 90,
    cooldown_turns: 1,
    endurance_share: 1,
    status_guard_shred_share: 0,
    status_delivery_share: 0,
    utility_field_share: 0,
    utility_pressure_share: 0,
    accumulator_impulses: {},
    passive_hooks: [],
    infusion_coeffs: {},
    priority_tier: 0,
    contact: true,
    tags: [],
    patch_hash: "test-hash",
  };
}

const fullInput: PointBuyInput = {
  stress_per_turn: 40,
  curve: "oscillate",
  kinetic_share: 0.7,
  omega: { concussive: 0.5, piercing: 0.3, slashing: 0.2 },
  pierce: 0.4,
  statuses: [
    { status_id: "seared", tier: 2 },
    { status_id: "frozen", tier: 3 },
  ],
  specials: [{ rider_id: "rider_a", level: 2 }],
  drawbacks: { extra_cooldown: 1, self_recoil: 0.3, telegraph: true },
  kernel: { amplitude: 40, gamma: 0.4, omega: 2.5, alphaMod: 0.5, phase: 0.75, t0: 0.5, delta: 0.1, duration: 2 },
};

describe("round-trip conversion (WP3 §Step 3)", () => {
  it("build→move→build is deep-equal (lossless, full spec)", () => {
    const move = buildToMoveInstance(fullInput, makeCtx());
    const back = moveInstanceToBuild(move);
    expect(back).toEqual(fullInput);
  });

  it("derives status_payloads from tiers via band midpoints + registry durations", () => {
    const move = buildToMoveInstance(fullInput, makeCtx());
    expect(move.status_payloads).toEqual([
      {
        status_id: "seared",
        proc_chance: 1,
        potency: 0.5,
        duration: (statusConditions as Record<string, any>).seared.duration_turns,
      },
      {
        status_id: "frozen",
        proc_chance: 1,
        potency: 0.8,
        duration: (statusConditions as Record<string, any>).frozen.duration_turns,
      },
    ]);
  });

  it("derives kinetic/pierce/modalities and carries a detached composer snapshot", () => {
    const move = buildToMoveInstance(fullInput, makeCtx());
    expect(move.kinetic_share).toBe(0.7);
    expect(move.pierce).toBe(0.4);
    expect(move.strike_modalities).toEqual({ concussive: 0.5, piercing: 0.3, slashing: 0.2 });
    // Mutating the original input must not touch the stored snapshot.
    fullInput.statuses![0]!.tier = 1;
    expect(move.composer!.point_buy.statuses![0]!.tier).toBe(2);
    fullInput.statuses![0]!.tier = 2; // restore
  });

  it("potency↔tier bands: edges and identity", () => {
    expect(potencyToTier(0.33)).toBe(1);
    expect(potencyToTier(0.34)).toBe(2);
    expect(potencyToTier(0.66)).toBe(2);
    expect(potencyToTier(0.67)).toBe(3);
    for (const t of [1, 2, 3] as const) {
      expect(potencyToTier(tierToPotency(t))).toBe(t); // tier→mid→tier identity
    }
  });

  it("legacy move without composer falls back to a priceable best-effort build", () => {
    const move = buildToMoveInstance(fullInput, makeCtx());
    delete (move as Partial<MoveInstance>).composer;
    move.status_payloads = [{ status_id: "seared", proc_chance: 1, potency: 0.8, duration: 4 }];
    const build = moveInstanceToBuild(move);
    expect(build.curve).toBe("decay");
    expect(build.stress_per_turn).toBe(move.base_power);
    expect(build.statuses).toEqual([{ status_id: "seared", tier: 3 }]);
    // The fallback must still be a legal point-buy input shape.
    const priced = priceAbilityBuild(build);
    expect(typeof priced.total).toBe("number");
  });

  it("determinism: same input + ctx twice → identical moves", () => {
    const a = buildToMoveInstance(fullInput, makeCtx());
    const b = buildToMoveInstance(fullInput, makeCtx());
    expect(a).toEqual(b);
  });
});