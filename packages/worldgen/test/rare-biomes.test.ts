import { describe, expect, it } from "vitest";

import { createWorld, getChunk, tileAt } from "../src/index";

/// C09: one pinned tile per rare biome, plus negative coordinates and chunk
/// edges. Same seed must agree across a cold cache and two independent worlds.
export const RARE_BIOMES = [
  "tundra_shelf",
  "thunderhead_storm",
  "volcanic_rift",
  "crystalline_cavern",
  "magma_chamber",
  "near_vacuum_expanse",
] as const;

export const RARE_BIOME_FIXTURES = [
  { biome: "tundra_shelf", seed: "willow-reach", x: 7, y: -8 },
  { biome: "tundra_shelf", seed: "willow-reach", x: -192, y: -197 },
  { biome: "thunderhead_storm", seed: "willow-reach", x: 73, y: 34 },
  { biome: "thunderhead_storm", seed: "willow-reach", x: -145, y: 47 },
  { biome: "thunderhead_storm", seed: "willow-reach", x: 176, y: -189 },
  { biome: "volcanic_rift", seed: "willow-reach", x: 90, y: 35 },
  { biome: "volcanic_rift", seed: "willow-reach", x: -5, y: -164 },
  { biome: "volcanic_rift", seed: "willow-reach", x: 112, y: 9 },
  { biome: "crystalline_cavern", seed: "willow-reach", x: 165, y: 157 },
  { biome: "crystalline_cavern", seed: "willow-reach", x: 178, y: -190 },
  { biome: "crystalline_cavern", seed: "willow-reach", x: 176, y: -200 },
  { biome: "magma_chamber", seed: "willow-reach", x: 117, y: 35 },
  { biome: "magma_chamber", seed: "willow-reach", x: -294, y: 247 },
  { biome: "magma_chamber", seed: "willow-reach", x: 117, y: 32 },
  { biome: "near_vacuum_expanse", seed: "willow-reach", x: 110, y: 25 },
  { biome: "near_vacuum_expanse", seed: "willow-reach", x: -219, y: 134 },
  { biome: "near_vacuum_expanse", seed: "willow-reach", x: 112, y: 22 },
] as const;

describe("rare biomes", () => {
  it("pins a fixture tile for every rare biome", () => {
    const covered = new Set(RARE_BIOME_FIXTURES.map(fixture => fixture.biome));
    expect([...covered].sort()).toEqual([...RARE_BIOMES].sort());
    const world = createWorld("willow-reach");
    for (const fixture of RARE_BIOME_FIXTURES) {
      expect(tileAt(world, fixture.x, fixture.y).primary, `${fixture.biome} @ ${fixture.x},${fixture.y}`).toBe(fixture.biome);
    }
  });

  it("keeps rare biome fixtures on negative coordinates", () => {
    const world = createWorld("willow-reach");
    const negative = RARE_BIOME_FIXTURES.filter(fixture => fixture.x < 0 || fixture.y < 0);
    expect(negative.length).toBeGreaterThanOrEqual(RARE_BIOMES.length);
    for (const biome of RARE_BIOMES) {
      expect(negative.some(fixture => fixture.biome === biome), biome).toBe(true);
    }
    for (const fixture of negative) {
      expect(tileAt(world, fixture.x, fixture.y).primary).toBe(fixture.biome);
    }
  });

  it("reads rare biomes on chunk boundaries", () => {
    const world = createWorld("willow-reach");
    const edges = RARE_BIOME_FIXTURES.filter(fixture => fixture.x % 16 === 0 || fixture.y % 16 === 0);
    expect(edges.length).toBeGreaterThanOrEqual(RARE_BIOMES.length);
    for (const fixture of edges) {
      const tile = tileAt(world, fixture.x, fixture.y);
      expect(tile.primary).toBe(fixture.biome);
      const cx = Math.floor(fixture.x / 16);
      const cy = Math.floor(fixture.y / 16);
      const chunk = getChunk(world, cx, cy);
      const localX = fixture.x - cx * 16;
      const localY = fixture.y - cy * 16;
      expect(chunk.tiles[localY]![localX]!.primary).toBe(fixture.biome);
    }
  });

  it("matches a cold cache after other tiles were sampled", () => {
    const warm = createWorld("willow-reach");
    getChunk(warm, -1, 0);
    tileAt(warm, 12, -8);
    tileAt(warm, -40, 56);
    expect(warm.memo.size).toBeGreaterThan(0);

    const cold = createWorld("willow-reach");
    expect(cold.memo.size).toBe(0);
    expect(cold.chunks.size).toBe(0);
    for (const fixture of RARE_BIOME_FIXTURES) {
      expect(tileAt(cold, fixture.x, fixture.y).primary).toBe(tileAt(warm, fixture.x, fixture.y).primary);
      expect(tileAt(cold, fixture.x, fixture.y).primary).toBe(fixture.biome);
    }
  });

  it("lets two independent worlds agree on every rare fixture", () => {
    const a = createWorld("willow-reach");
    const b = createWorld("willow-reach");
    expect(a).not.toBe(b);
    for (const fixture of RARE_BIOME_FIXTURES) {
      expect(tileAt(a, fixture.x, fixture.y)).toEqual(tileAt(b, fixture.x, fixture.y));
      expect(tileAt(a, fixture.x, fixture.y).primary).toBe(fixture.biome);
    }
    const other = createWorld("jade");
    const same = RARE_BIOME_FIXTURES.every(
      fixture => tileAt(other, fixture.x, fixture.y).primary === fixture.biome,
    );
    expect(same).toBe(false);
  });
});
