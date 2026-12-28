import { describe, expect, it } from "vitest";

import {
  CAMP_BANDS,
  WATER_BIOME,
  campTileForLevel,
  createWorld,
  fieldStationForLevel,
  fieldStations,
  findCampTile,
  findFieldStationTile,
  getChunk,
  tileAt,
  worldBiomeAt,
} from "../src/index";

const SEEDS = ["willow-reach", "jade", "orion", "alpha", "neg-cache"] as const;

function stationAt(seed: string, level = 5) {
  const world = createWorld(seed);
  return fieldStationForLevel(world, level);
}

describe("landmarks", () => {
  it("places each field station deterministically from the world seed", () => {
    for (const seed of SEEDS) {
      const a = stationAt(seed);
      const b = stationAt(seed);
      expect(a).toEqual(b);
      expect(fieldStations(seed)).toEqual(fieldStations(seed));
    }
  });

  it("never places a camp or station on water", () => {
    for (const seed of SEEDS) {
      const world = createWorld(seed);
      const biomeAt = worldBiomeAt(world);
      for (let band = 0; band < CAMP_BANDS; band++) {
        const camp = findCampTile(band, biomeAt);
        const station = findFieldStationTile(seed, camp, biomeAt);
        expect(biomeAt(camp.x, camp.y)).not.toBe(WATER_BIOME);
        expect(biomeAt(station.x, station.y)).not.toBe(WATER_BIOME);
        expect(tileAt(world, station.x, station.y).primary).not.toBe(WATER_BIOME);
      }
    }
  });

  it("places stations for negative camp coordinates", () => {
    const world = createWorld("willow-reach");
    const biomeAt = worldBiomeAt(world);
    const camp = campTileForLevel(world, 5);
    expect(camp.x).toBeLessThan(0);
    const station = findFieldStationTile(world.seed, camp, biomeAt);
    expect(biomeAt(station.x, station.y)).not.toBe(WATER_BIOME);
    expect(Math.max(Math.abs(station.x - camp.x), Math.abs(station.y - camp.y))).toBeGreaterThanOrEqual(3);
    expect(Math.max(Math.abs(station.x - camp.x), Math.abs(station.y - camp.y))).toBeLessThanOrEqual(16);

    const southWest = { x: -40, y: -56 };
    const remote = findFieldStationTile("willow-reach", southWest, biomeAt);
    expect(biomeAt(remote.x, remote.y)).not.toBe(WATER_BIOME);
    expect(findFieldStationTile("willow-reach", southWest, biomeAt)).toEqual(remote);

    const high = fieldStationForLevel(world, 40);
    expect(high.camp.x).toBeLessThan(0);
    expect(high.camp.y).toBeLessThan(0);
    expect(biomeAt(high.station.x, high.station.y)).not.toBe(WATER_BIOME);
  });

  it("lets two seeds differ or produce different stations", () => {
    const tiles = SEEDS.map(seed => {
      const { station } = stationAt(seed);
      return `${station.x},${station.y}`;
    });
    expect(new Set(tiles).size).toBeGreaterThan(1);

    const sharedCamp = { x: -3, y: 3 };
    const bySeed = ["willow-reach", "jade", "orion"].map(seed => {
      const world = createWorld(seed);
      return findFieldStationTile(seed, sharedCamp, worldBiomeAt(world));
    });
    const keys = bySeed.map(tile => `${tile.x},${tile.y}`);
    expect(new Set(keys).size).toBeGreaterThan(1);
  });

  it("matches a cold cache after tiles were already sampled", () => {
    const seed = "willow-reach";
    const warm = createWorld(seed);
    getChunk(warm, -1, 0);
    tileAt(warm, 12, -8);
    const warmStation = fieldStationForLevel(warm, 5);
    expect(warm.memo.size).toBeGreaterThan(0);

    const cold = createWorld(seed);
    expect(cold.memo.size).toBe(0);
    expect(cold.chunks.size).toBe(0);
    expect(fieldStationForLevel(cold, 5)).toEqual(warmStation);
    expect(fieldStations(seed)[0]?.station).toEqual(warmStation.station);
  });
});
