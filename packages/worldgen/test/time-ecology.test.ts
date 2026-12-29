import { describe, expect, it } from "vitest";

import {
  DAYTIME_COMMON_WEIGHT,
  LIGHT_CYCLE,
  MIN_RESIDENT_WEIGHT,
  isDaytime,
  pickResident,
  residentWeightKey,
  residentWeights,
  skyLight,
} from "../src/index";

const SEEDS = ["willow-reach", "jade", "orion"] as const;
const MEADOW = ["Bloom", "Zephyr", "Volt", "Lux"] as const;
const DAY_INDICES = [0, 1, 2, 3, 9, 10, 11, 12] as const;
const NIGHT_INDEX = 6;

describe("time ecology weights", () => {
  it("maps the host light cycle without using a client clock", () => {
    expect(skyLight(0)).toBeCloseTo(1, 10);
    expect(skyLight(LIGHT_CYCLE)).toBeCloseTo(1, 10);
    expect(skyLight(NIGHT_INDEX)).toBeCloseTo(0, 10);
    expect(isDaytime(0)).toBe(true);
    expect(isDaytime(NIGHT_INDEX)).toBe(false);
    for (const index of DAY_INDICES) expect(isDaytime(index)).toBe(true);
  });

  it("is deterministic for a seed and host time index", () => {
    for (const seed of SEEDS) {
      const a = residentWeights(seed, 12, -8, 3, MEADOW);
      const b = residentWeights(seed, 12, -8, 3, MEADOW);
      expect(a).toEqual(b);
      expect(residentWeightKey(seed, 12, -8, 3, MEADOW)).toBe(
        residentWeightKey(seed, 12, -8, 3, MEADOW),
      );
      expect(pickResident(MEADOW, a, 0x9e3779b1)).toBe(pickResident(MEADOW, b, 0x9e3779b1));
      const otherTime = residentWeights(seed, 12, -8, 4, MEADOW);
      expect(otherTime).toEqual(residentWeights(seed, 12, -8, 4, MEADOW));
    }
  });

  it("keeps every habitat kind above the real-time floor", () => {
    for (const seed of SEEDS) {
      for (const timeIndex of [0, NIGHT_INDEX, 4, 18]) {
        const weights = residentWeights(seed, -40, 56, timeIndex, MEADOW);
        expect(weights).toHaveLength(MEADOW.length);
        for (const weight of weights) {
          expect(weight).toBeGreaterThanOrEqual(MIN_RESIDENT_WEIGHT);
        }
      }
    }
  });

  it("keeps the common meadow species available in daytime", () => {
    for (const seed of SEEDS) {
      for (const timeIndex of DAY_INDICES) {
        const weights = residentWeights(seed, -3, 3, timeIndex, MEADOW);
        expect(weights[0]).toBeGreaterThanOrEqual(DAYTIME_COMMON_WEIGHT);
        const picks = new Set<string>();
        for (let roll = 0; roll < 400; roll++) {
          picks.add(pickResident(MEADOW, weights, roll * 2654435761));
        }
        expect(picks.has("Bloom")).toBe(true);
      }
    }
  });

  it("shifts specialist weights between noon and midnight", () => {
    const seed = "willow-reach";
    const day = residentWeights(seed, 8, 4, 0, MEADOW);
    const night = residentWeights(seed, 8, 4, NIGHT_INDEX, MEADOW);
    const lux = MEADOW.indexOf("Lux");
    expect(day[lux]).toBeGreaterThan(night[lux]!);
    const dusk = residentWeights(seed, 8, 4, 4, MEADOW);
    expect(day).not.toEqual(dusk);
  });
});
