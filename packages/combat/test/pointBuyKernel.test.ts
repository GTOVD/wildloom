// WP3 §Step 2 — PointBuyInput.kernel: validated + carried, pricing unchanged.
import { describe, it, expect } from "vitest";
import { priceAbilityBuild, type PointBuyInput, type PointBuyKernel } from "../src/composer/pointBuy";

const legal: PointBuyInput = {
  stress_per_turn: 40,
  curve: "decay",
  kinetic_share: 0.5,
  omega: { concussive: 1 / 3, piercing: 1 / 3, slashing: 1 / 3 },
  pierce: 0.2,
};

const fullKernel: PointBuyKernel = {
  amplitude: 40,
  gamma: 0.4,
  omega: 2.5,
  alphaMod: 0.5,
  phase: 0.75,
  t0: 0.5,
  delta: 0.1,
  duration: 2,
};

describe("PointBuyInput.kernel (WP3)", () => {
  it("accepts a fully-specified valid kernel and prices identically to kernel-less", () => {
    const without = priceAbilityBuild(legal);
    const withKernel = priceAbilityBuild({ ...legal, kernel: fullKernel });
    expect(withKernel.ok).toBe(true);
    expect(withKernel.errors).toEqual([]);
    // Kernel params are carried, not re-priced (D19-consistent): identical
    // breakdown fields — the kernel must not move any cost line.
    expect(withKernel.total).toBe(without.total);
    expect(withKernel.stress_cost).toBe(without.stress_cost);
    expect(withKernel.status_cost).toBe(without.status_cost);
    expect(withKernel.special_cost).toBe(without.special_cost);
  });

  it("rejects non-positive or non-numeric amplitude", () => {
    for (const amplitude of [0, -5, Number.NaN]) {
      const b = priceAbilityBuild({ ...legal, kernel: { ...fullKernel, amplitude } });
      expect(b.ok).toBe(false);
      expect(b.errors).toContain("Kernel amplitude must be a number > 0.");
    }
  });

  it("rejects out-of-range gamma / omega / alphaMod / t0 / delta / duration", () => {
    const cases: Array<[Partial<PointBuyKernel>, string]> = [
      [{ gamma: -0.1 }, "Kernel gamma must be >= 0."],
      [{ omega: -1 }, "Kernel omega must be >= 0."],
      [{ alphaMod: 0.95 }, "Kernel alphaMod must be in [0, 0.95)."],
      [{ alphaMod: -0.01 }, "Kernel alphaMod must be in [0, 0.95)."],
      [{ t0: 1.5 }, "Kernel t0 must be in [0, 1]."],
      [{ t0: -0.2 }, "Kernel t0 must be in [0, 1]."],
      [{ delta: 0 }, "Kernel delta must be > 0."],
      [{ duration: 0 }, "Kernel duration must be > 0."],
      [{ duration: -1 }, "Kernel duration must be > 0."],
    ];
    for (const [patch, message] of cases) {
      const b = priceAbilityBuild({ ...legal, kernel: { ...fullKernel, ...patch } });
      expect(b.ok, `${JSON.stringify(patch)} should fail`).toBe(false);
      expect(b.errors).toContain(message);
    }
  });

  it("boundary values inside the ranges pass", () => {
    const edge: PointBuyKernel = {
      amplitude: 0.1,
      gamma: 0,
      omega: 0,
      alphaMod: 0.9499,
      phase: 0,
      t0: 0,
      delta: 0.001,
      duration: 0.5,
    };
    const b = priceAbilityBuild({ ...legal, kernel: edge });
    expect(b.ok).toBe(true);
    expect(b.errors).toEqual([]);
  });

  it("kernel errors compose with existing build errors", () => {
    const b = priceAbilityBuild({
      ...legal,
      stress_per_turn: 0,
      kernel: { ...fullKernel, gamma: -1 },
    });
    expect(b.ok).toBe(false);
    expect(b.errors).toContain("Ability must deliver some stress per turn.");
    expect(b.errors).toContain("Kernel gamma must be >= 0.");
  });
});