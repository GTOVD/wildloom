// D06 — independent checks of the isolated heat-capacity lab.
// Equal deposited energy, two samples, unit identities. Fantasy HP is not
// treated as energy. Live combat is not imported.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  FANTASY_HP_IS_NOT_JOULES,
  HEAT_LAB_UNITS,
  IRON_SPECIFIC_HEAT,
  LAB_ENERGY_J,
  LAB_MASS_KG,
  LAB_TEMP_K,
  WATER_SPECIFIC_HEAT,
  assertHeatUnits,
  compareEqualEnergy,
  depositHeat,
  heatCapacity,
  recoveredEnergy,
  unitsConsistent,
  type HeatSample,
} from "../src/heat";

const WATER_C = 4184;
const IRON_C = 449;
const MASS = 1;
const Q = 4184;
const T0 = 293.15;

const water = (massKg = MASS, initialTempK = T0): HeatSample => ({
  massKg,
  specificHeat: WATER_C,
  initialTempK,
});

const iron = (massKg = MASS, initialTempK = T0): HeatSample => ({
  massKg,
  specificHeat: IRON_C,
  initialTempK,
});

describe("D06 heat lab — stated constants", () => {
  it("states textbook water and iron specific heats and the equal-energy fixture", () => {
    expect(WATER_SPECIFIC_HEAT).toBe(WATER_C);
    expect(IRON_SPECIFIC_HEAT).toBe(IRON_C);
    expect(LAB_MASS_KG).toBe(MASS);
    expect(LAB_ENERGY_J).toBe(Q);
    expect(LAB_TEMP_K).toBe(T0);
  });

  it("states SI lab units and that fantasy HP is not joules", () => {
    expect(HEAT_LAB_UNITS).toEqual({
      mass: "kg",
      specificHeat: "J/(kg*K)",
      heatCapacity: "J/K",
      energy: "J",
      temperature: "K",
    });
    expect(FANTASY_HP_IS_NOT_JOULES).toMatch(/Fantasy HP is not joules/);
    const source = readFileSync(new URL("../src/heat.ts", import.meta.url), "utf8");
    expect(source).toMatch(/Fantasy HP is not joules/);
    expect(source).not.toMatch(/hpToJoules|HP_TO_JOULE|hp\s*\*\s*.*joule/i);
  });
});

describe("D06 heat lab — heat capacity and temperature rise", () => {
  it("computes C = m c independently of the deposit helper", () => {
    expect(heatCapacity(MASS, WATER_C)).toBeCloseTo(MASS * WATER_C, 12);
    expect(heatCapacity(2, IRON_C)).toBeCloseTo(2 * IRON_C, 12);
  });

  it("raises 1 kg of water by 1 K when 4184 J is deposited", () => {
    const result = depositHeat(water(), Q);
    expect(result.heatCapacity).toBeCloseTo(4184, 12);
    expect(result.deltaTempK).toBeCloseTo(1, 12);
    expect(result.finalTempK).toBeCloseTo(T0 + 1, 12);
    expect(result.energyJ).toBe(Q);
  });

  it("raises 1 kg of iron more than 1 kg of water for the same energy", () => {
    const heatedWater = depositHeat(water(), Q);
    const heatedIron = depositHeat(iron(), Q);
    const expectedIronRise = Q / (MASS * IRON_C);

    expect(heatedIron.deltaTempK).toBeCloseTo(expectedIronRise, 12);
    expect(heatedIron.deltaTempK).toBeGreaterThan(heatedWater.deltaTempK);
    expect(heatedIron.deltaTempK / heatedWater.deltaTempK).toBeCloseTo(WATER_C / IRON_C, 12);
  });

  it("halves the water temperature rise when the mass doubles at the same energy", () => {
    const one = depositHeat(water(1), Q);
    const two = depositHeat(water(2), Q);
    expect(two.heatCapacity / one.heatCapacity).toBeCloseTo(2, 12);
    expect(two.deltaTempK / one.deltaTempK).toBeCloseTo(0.5, 12);
  });
});

describe("D06 heat lab — equal energy into two masses", () => {
  it("deposits the same energy into water and iron and reports different rises", () => {
    const compared = compareEqualEnergy(water(), iron(), Q);
    expect(compared.energyJ).toBe(Q);
    expect(compared.a.energyJ).toBe(compared.b.energyJ);
    expect(compared.a.energyJ).toBe(Q);
    expect(compared.a.deltaTempK).toBeCloseTo(1, 12);
    expect(compared.b.deltaTempK).toBeCloseTo(Q / IRON_C, 12);
    expect(compared.a.deltaTempK).not.toBeCloseTo(compared.b.deltaTempK, 6);
    expect(compared.a.deltaTempK / compared.b.deltaTempK).toBeCloseTo(
      compared.b.heatCapacity / compared.a.heatCapacity,
      12,
    );
  });

  it("gives equal rises when two samples share the same heat capacity", () => {
    const compared = compareEqualEnergy(water(1), water(1), Q);
    expect(compared.a.heatCapacity).toBeCloseTo(compared.b.heatCapacity, 12);
    expect(compared.a.deltaTempK).toBeCloseTo(compared.b.deltaTempK, 12);
  });
});

describe("D06 heat lab — unit consistency", () => {
  it("recovers the deposited energy as C times ΔT for both samples", () => {
    const compared = compareEqualEnergy(water(), iron(), Q);
    expect(recoveredEnergy(compared.a)).toBeCloseTo(Q, 10);
    expect(recoveredEnergy(compared.b)).toBeCloseTo(Q, 10);
    expect(unitsConsistent(water(), compared.a)).toBe(true);
    expect(unitsConsistent(iron(), compared.b)).toBe(true);
  });

  it("keeps Q = C ΔT when energy and heat capacity scale together", () => {
    const base = depositHeat(water(), Q);
    const scaled = depositHeat(water(), 2 * Q);
    expect(scaled.deltaTempK / base.deltaTempK).toBeCloseTo(2, 12);
    expect(recoveredEnergy(scaled)).toBeCloseTo(2 * Q, 10);
  });

  it("accepts the stated SI lab units and rejects HP as an energy unit", () => {
    expect(() => assertHeatUnits(HEAT_LAB_UNITS)).not.toThrow();
    expect(() => assertHeatUnits({ ...HEAT_LAB_UNITS, energy: "HP" })).toThrow(/Fantasy HP is not joules/);
    expect(() => assertHeatUnits({ ...HEAT_LAB_UNITS, energy: "hp" })).toThrow(/Fantasy HP is not joules/);
    expect(() => assertHeatUnits({ ...HEAT_LAB_UNITS, mass: "lb" })).toThrow(/unit/i);
    expect(() => compareEqualEnergy(water(), iron(), Q, { ...HEAT_LAB_UNITS, energy: "HP" }))
      .toThrow(/Fantasy HP is not joules/);
  });

  it("rejects non-physical or non-finite lab inputs", () => {
    expect(() => heatCapacity(0, WATER_C)).toThrow();
    expect(() => heatCapacity(-1, WATER_C)).toThrow();
    expect(() => heatCapacity(MASS, 0)).toThrow();
    expect(() => heatCapacity(Number.NaN, WATER_C)).toThrow();
    expect(() => depositHeat(water(), -1)).toThrow();
    expect(() => depositHeat(water(), Number.POSITIVE_INFINITY)).toThrow();
    expect(() => depositHeat({ ...water(), initialTempK: 0 }, Q)).toThrow();
    expect(() => depositHeat({ ...water(), initialTempK: Number.NaN }, Q)).toThrow();
  });

  it("leaves temperature unchanged when zero energy is deposited", () => {
    const result = depositHeat(water(), 0);
    expect(result.deltaTempK).toBe(0);
    expect(result.finalTempK).toBe(T0);
    expect(recoveredEnergy(result)).toBe(0);
  });
});

describe("D06 heat lab — isolation from live combat and D05", () => {
  it("does not import wetness, Layer 3, or the arcade resolver", () => {
    const source = readFileSync(new URL("../src/heat.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/from ["']\.\/wetness["']/);
    expect(source).not.toMatch(/from ["']\.\/layer3_accumulators["']/);
    expect(source).not.toMatch(/from ["']\.\/resolver["']/);
    expect(source).not.toMatch(/arcadeBattle|wetnessLab|resolveTurn/);
  });
});
