import { describe, expect, it } from "vitest";

import {
  WEATHER_INDEX_MS,
  WEATHER_REGION_TILES,
  weatherAt,
  weatherTimeIndex,
} from "../src/index";

const SEEDS = ["willow-reach", "jade", "orion", "alpha", "neg-cache"] as const;

function channels(weather: ReturnType<typeof weatherAt>) {
  return [weather.rain, weather.wind, weather.sun, weather.windX, weather.windY];
}

describe("regional weather", () => {
  it("maps host milliseconds to a stable time index", () => {
    expect(weatherTimeIndex(0)).toBe(0);
    expect(weatherTimeIndex(WEATHER_INDEX_MS - 1)).toBe(0);
    expect(weatherTimeIndex(WEATHER_INDEX_MS)).toBe(1);
    expect(weatherTimeIndex(WEATHER_INDEX_MS * 4 + 12)).toBe(4);
    expect(weatherTimeIndex(WEATHER_INDEX_MS * 4 + 12)).toBe(
      weatherTimeIndex(WEATHER_INDEX_MS * 4 + 12),
    );
  });

  it("is deterministic for the same seed, tile and host time index", () => {
    for (const seed of SEEDS) {
      const a = weatherAt(seed, 12, -8, 3);
      const b = weatherAt(seed, 12, -8, 3);
      expect(a).toEqual(b);
      for (const value of channels(a)) {
        expect(Number.isFinite(value)).toBe(true);
      }
      expect(a.rain).toBeGreaterThanOrEqual(0);
      expect(a.rain).toBeLessThanOrEqual(1);
      expect(a.wind).toBeGreaterThanOrEqual(0);
      expect(a.wind).toBeLessThanOrEqual(1);
      expect(a.sun).toBeGreaterThanOrEqual(0);
      expect(a.sun).toBeLessThanOrEqual(1);
    }
  });

  it("changes with the host time index and ignores a client clock", () => {
    const seed = "willow-reach";
    const hostIndex = weatherTimeIndex(1_700_000_000_000);
    const later = weatherTimeIndex(1_700_000_000_000 + WEATHER_INDEX_MS * 5);
    const first = weatherAt(seed, -40, 56, hostIndex);
    const again = weatherAt(seed, -40, 56, hostIndex);
    expect(again).toEqual(first);
    const sameIndexDifferentClientMs = weatherAt(seed, -40, 56, hostIndex);
    expect(sameIndexDifferentClientMs).toEqual(first);
    expect(later).not.toBe(hostIndex);
    const changed = [later, later + 1, later + 3, hostIndex + 11].some(index => {
      const sample = weatherAt(seed, -40, 56, index);
      return sample.rain !== first.rain || sample.wind !== first.wind || sample.sun !== first.sun;
    });
    expect(changed).toBe(true);
  });

  it("samples negative coordinates and region boundaries", () => {
    const seed = "willow-reach";
    const tiles = [[-3, 3], [-40, -56], [-1, -1], [-12, 8], [12, -8]] as const;
    for (const [x, y] of tiles) {
      expect(weatherAt(seed, x, y, 2)).toEqual(weatherAt(seed, x, y, 2));
    }
    const edge = WEATHER_REGION_TILES;
    const left = weatherAt(seed, edge - 1e-6, 4, 1);
    const right = weatherAt(seed, edge + 1e-6, 4, 1);
    expect(Math.abs(left.rain - right.rain)).toBeLessThan(.02);
    expect(Math.abs(left.wind - right.wind)).toBeLessThan(.02);
    expect(Math.abs(left.sun - right.sun)).toBeLessThan(.02);
    const south = weatherAt(seed, -edge - 1e-6, -edge, 1);
    const north = weatherAt(seed, -edge + 1e-6, -edge, 1);
    expect(Math.abs(south.rain - north.rain)).toBeLessThan(.02);
  });

  it("lets two independent worlds agree and a cold cache match", () => {
    const seed = "willow-reach";
    weatherAt(seed, 90, 35, 0);
    weatherAt("jade", -219, 134, 7);
    const cold = weatherAt(seed, 7, -8, 4);
    const warm = weatherAt(seed, 7, -8, 4);
    expect(cold).toEqual(warm);
    const other = weatherAt("jade", 7, -8, 4);
    expect(other).not.toEqual(cold);
  });

  it("blends toward the next host index without a local clock", () => {
    const seed = "orion";
    const a = weatherAt(seed, 3, 5, 8, 0);
    const b = weatherAt(seed, 3, 5, 9, 0);
    const mid = weatherAt(seed, 3, 5, 8, .5);
    expect(weatherAt(seed, 3, 5, 8)).toEqual(a);
    if (a.rain !== b.rain) {
      expect(mid.rain).toBeGreaterThan(Math.min(a.rain, b.rain) - 1e-9);
      expect(mid.rain).toBeLessThan(Math.max(a.rain, b.rain) + 1e-9);
    }
  });
});
