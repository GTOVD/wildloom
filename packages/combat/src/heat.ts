// D06 isolated heat-capacity lab. Not wired into Layer 3, Expedition combat,
// the D05 wetness lab, or live hunts.
//
// Controlled example: deposit the same energy Q into two samples and compare
// the temperature rises. Heat capacity, not the deposited energy alone, sets
// the outcome.
//
//   C  = m c
//   ΔT = Q / C
//   T1 = T0 + ΔT
//
// Lab SI units, used only inside this isolated example:
//   m   kg
//   c   J/(kg·K)
//   C   J/K
//   Q   J
//   T   K
//
// Unit identity: Q = C ΔT = m c ΔT.
// Fantasy HP is not joules. Strike damage and HP stay game scores.

export const FANTASY_HP_IS_NOT_JOULES =
  "Fantasy HP is not joules. Strike damage and HP are game scores, not this lab energy.";

/** Stated SI units for the isolated heat lab. */
export const HEAT_LAB_UNITS = {
  mass: "kg",
  specificHeat: "J/(kg*K)",
  heatCapacity: "J/K",
  energy: "J",
  temperature: "K",
} as const;

export type HeatLabUnits = {
  mass: string;
  specificHeat: string;
  heatCapacity: string;
  energy: string;
  temperature: string;
};

/** Textbook liquid-water specific heat used by the stated fixture. */
export const WATER_SPECIFIC_HEAT = 4184;

/** Textbook iron specific heat used by the stated fixture. */
export const IRON_SPECIFIC_HEAT = 449;

/** Stated equal-energy fixture mass, kilograms. */
export const LAB_MASS_KG = 1;

/** Stated equal-energy fixture deposit, joules. 1 kg water then rises 1 K. */
export const LAB_ENERGY_J = 4184;

/** Stated fixture start temperature, kelvin (20 °C). */
export const LAB_TEMP_K = 293.15;

export interface HeatSample {
  massKg: number;
  specificHeat: number;
  initialTempK: number;
}

export interface HeatDeposit {
  heatCapacity: number;
  deltaTempK: number;
  finalTempK: number;
  energyJ: number;
}

export interface EqualEnergyComparison {
  energyJ: number;
  a: HeatDeposit;
  b: HeatDeposit;
}

export class HeatLabError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HeatLabError";
  }
}

const fail = (message: string): never => {
  throw new HeatLabError(message);
};

const requireFinite = (name: string, value: number): number => {
  if (!Number.isFinite(value)) fail(`${name} must be a finite number`);
  return value;
};

const requirePositive = (name: string, value: number): number => {
  requireFinite(name, value);
  if (value <= 0) fail(`${name} must be positive`);
  return value;
};

const requireNonNegative = (name: string, value: number): number => {
  requireFinite(name, value);
  if (value < 0) fail(`${name} must be nonnegative`);
  return value;
};

const HP_UNIT = /^(hp|hit.?points?)$/i;

/** Reject mixed or fantasy units. HP is never accepted as lab energy. */
export function assertHeatUnits(units: HeatLabUnits): void {
  if (HP_UNIT.test(units.energy.trim()) || units.energy.trim().toLowerCase() === "hp") {
    fail(FANTASY_HP_IS_NOT_JOULES);
  }
  const expected = HEAT_LAB_UNITS;
  (Object.keys(expected) as Array<keyof typeof expected>).forEach((key) => {
    if (units[key] !== expected[key]) {
      fail(`heat lab ${key} unit must be ${expected[key]}`);
    }
  });
}

/** Heat capacity C = m c, in J/K for the stated SI inputs. */
export function heatCapacity(massKg: number, specificHeat: number): number {
  return requirePositive("mass", massKg) * requirePositive("specific heat", specificHeat);
}

/**
 * Deposit energy Q into one sample.
 * ΔT = Q / (m c). Zero energy leaves temperature unchanged.
 */
export function depositHeat(
  sample: HeatSample,
  energyJ: number,
  units: HeatLabUnits = HEAT_LAB_UNITS,
): HeatDeposit {
  assertHeatUnits(units);
  const capacity = heatCapacity(sample.massKg, sample.specificHeat);
  const deposited = requireNonNegative("deposited energy", energyJ);
  const start = requirePositive("initial temperature", sample.initialTempK);
  const deltaTempK = deposited / capacity;
  return {
    heatCapacity: capacity,
    deltaTempK,
    finalTempK: start + deltaTempK,
    energyJ: deposited,
  };
}

/** Recover Q from C ΔT. Used by the unit-consistency check. */
export function recoveredEnergy(result: HeatDeposit): number {
  return result.heatCapacity * result.deltaTempK;
}

/**
 * True when C = m c, ΔT = Q / C, Q = C ΔT, and T1 = T0 + ΔT.
 * This is the lab unit identity, not a combat conversion.
 */
export function unitsConsistent(sample: HeatSample, result: HeatDeposit): boolean {
  try {
    const capacity = heatCapacity(sample.massKg, sample.specificHeat);
    const start = requirePositive("initial temperature", sample.initialTempK);
    const deposited = requireNonNegative("deposited energy", result.energyJ);
    const eps = 1e-9 * Math.max(1, Math.abs(deposited), Math.abs(capacity));
    return (
      Math.abs(result.heatCapacity - capacity) <= eps
      && Math.abs(result.deltaTempK - deposited / capacity) <= eps
      && Math.abs(recoveredEnergy(result) - deposited) <= eps
      && Math.abs(result.finalTempK - (start + result.deltaTempK)) <= eps
    );
  } catch {
    return false;
  }
}

/**
 * Deposit the same energy Q into two samples.
 * Equal Q and unequal C produce unequal ΔT. Equal C produces equal ΔT.
 */
export function compareEqualEnergy(
  a: HeatSample,
  b: HeatSample,
  energyJ: number,
  units: HeatLabUnits = HEAT_LAB_UNITS,
): EqualEnergyComparison {
  assertHeatUnits(units);
  return {
    energyJ: requireNonNegative("deposited energy", energyJ),
    a: depositHeat(a, energyJ, units),
    b: depositHeat(b, energyJ, units),
  };
}

/** Stated fixture: 1 kg water vs 1 kg iron, same 4184 J deposit. */
export function statedEqualEnergyExample(): EqualEnergyComparison {
  return compareEqualEnergy(
    { massKg: LAB_MASS_KG, specificHeat: WATER_SPECIFIC_HEAT, initialTempK: LAB_TEMP_K },
    { massKg: LAB_MASS_KG, specificHeat: IRON_SPECIFIC_HEAT, initialTempK: LAB_TEMP_K },
    LAB_ENERGY_J,
  );
}
