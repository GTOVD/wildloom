// WP1 step 1 — registry loader tests: the real registry validates, bad shapes
// throw naming the offending key, unknown status ids only warn.
import { describe, it, expect, vi } from "vitest";
import registryJson from "../json/balance_values.json";
import {
  validateBalanceSections,
  getBalanceValue,
  getBudget,
  getSpecialPricing,
  getStatusPricing,
  listStatusPricing,
  getStatusTierMult,
} from "../src/balanceValues";

type Reg = Record<string, unknown>;

function clone(): Reg {
  return structuredClone(registryJson) as Reg;
}

describe("balance registry (WP1 sections)", () => {
  it("validates the real registry without throwing", () => {
    expect(() => validateBalanceSections(registryJson)).not.toThrow();
  });

  it("throws naming the key when a required section is missing", () => {
    const bad = clone();
    delete bad.budget;
    expect(() => validateBalanceSections(bad)).toThrow(/budget/);
  });

  it("throws naming the key when a derived base is not > 0", () => {
    const bad = clone();
    (bad.statuses as Reg).frozen = { base: -1, tier_mult: [0, 1, 1.8, 3.2] };
    expect(() => validateBalanceSections(bad)).toThrow(/statuses\.frozen\.base/);
  });

  it("throws naming the key when a fraction is out of [0,1]", () => {
    const bad = clone();
    (bad.budget as Reg).pillar_subcap_fraction = 1.5;
    expect(() => validateBalanceSections(bad)).toThrow(/budget\.pillar_subcap_fraction/);
  });

  it("throws naming the key when a curve multiplier is negative", () => {
    const bad = clone();
    (bad.curve_mult as Reg).decay = -0.1;
    expect(() => validateBalanceSections(bad)).toThrow(/curve_mult\.decay/);
  });

  it("throws naming the key when status_max is negative", () => {
    const bad = clone();
    bad.status_max = -1;
    expect(() => validateBalanceSections(bad)).toThrow(/status_max/);
  });

  it("warns but does not fail on an unknown status id", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const bad = clone();
    (bad.statuses as Reg).not_a_real_status = { base: 10, tier_mult: [0, 1] };
    expect(() => validateBalanceSections(bad)).not.toThrow();
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it("prices all 12 known statuses with positive bases and the shared tier curve", () => {
    const pricing = listStatusPricing();
    const expectedIds = [
      "seared",
      "hypothermic",
      "frozen",
      "waterlogged",
      "paralyzed",
      "fractured",
      "concussed",
      "bleeding",
      "corroded",
      "irradiated",
      "deafened",
      "ionized",
    ];
    expect(Object.keys(pricing).sort()).toEqual([...expectedIds].sort());
    for (const id of expectedIds) {
      const p = getStatusPricing(id);
      expect(p, id).toBeDefined();
      expect(p!.base, id).toBeGreaterThan(0);
      expect(p!.tier_mult, id).toEqual([0, 1.0, 1.8, 3.2]);
    }
    expect(getStatusTierMult()).toEqual([0, 1.0, 1.8, 3.2]);
  });

  it("falls back to specials._default for unlisted riders", () => {
    const fallback = getSpecialPricing("some_future_rider");
    const fallbackDefault = getSpecialPricing("_default");
    expect(fallback).toEqual(fallbackDefault);
    expect(fallback.base).toBeGreaterThan(0);
  });

  it("exposes budget and section accessors", () => {
    expect(getBudget().ability_cap).toBe(100);
    expect(getBudget().pillar_subcap_fraction).toBe(0.6);
    expect(getBalanceValue("stress")).toBeTypeOf("object");
  });
});