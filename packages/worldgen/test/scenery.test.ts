import { describe, expect, it } from "vitest";

import {
  CAMP_BANDS,
  CAMP_TRUNK_CLEARANCE,
  TRUNK_RADIUS,
  WALKER_RADIUS,
  WORLD_TILE_PX,
  auditCampWalk,
  campTileForLevel,
  createScenery,
  createWorld,
  decorativePropAt,
  findCampTile,
  slideAlongTrunks,
  tileCenter,
  trailTiles,
  trunkRadius,
  worldBiomeAt,
} from "../src/index";

const SEEDS = ["willow-reach", "jade", "orion", "alpha", "neg-cache"] as const;

function keyOf(prop: { kind: string; x: number; y: number; scale: number } | undefined) {
  return prop ? `${prop.kind}:${prop.x}:${prop.y}:${prop.scale}` : "none";
}

function walkableNearCamp(seed: string, camp: { x: number; y: number }) {
  const scenery = createScenery(seed);
  const origin = tileCenter(camp.x, camp.y);
  for (let r = 0; r <= 3 * WORLD_TILE_PX; r += 1) {
    for (let a = 0; a < 36; a++) {
      const x = origin.x + Math.round(Math.cos(a * Math.PI / 18) * r);
      const y = origin.y + Math.round(Math.sin(a * Math.PI / 18) * r);
      if (!scenery.blocked(x, y)) return { scenery, origin, start: { x, y } };
    }
  }
  return { scenery, origin, start: undefined };
}

function pathOffCamp(seed: string, camp: { x: number; y: number }) {
  const { scenery, origin, start } = walkableNearCamp(seed, camp);
  if (!start) return { open: false, path: false };
  const step = 2;
  const span = 12 * WORLD_TILE_PX;
  const seen = new Set<string>([`${start.x},${start.y}`]);
  const queue = [start];
  const dirs = [[step, 0], [-step, 0], [0, step], [0, -step]] as const;
  while (queue.length) {
    const point = queue.shift()!;
    if (Math.max(Math.abs(point.x - origin.x), Math.abs(point.y - origin.y)) >= 4 * WORLD_TILE_PX) {
      return { open: true, path: true };
    }
    for (const [dx, dy] of dirs) {
      const x = point.x + dx, y = point.y + dy;
      if (Math.abs(x - origin.x) > span || Math.abs(y - origin.y) > span) continue;
      const key = `${x},${y}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (scenery.blocked(x, y)) continue;
      queue.push({ x, y });
    }
  }
  return { open: true, path: false };
}

describe("decorative scenery", () => {
  it("places props deterministically from the world seed", () => {
    for (const seed of SEEDS) {
      const a = createScenery(seed);
      const b = createScenery(seed);
      for (const [tx, ty] of [[0, 0], [12, -8], [3, 7], [8, 8]] as const) {
        expect(a.propAt(tx, ty)).toEqual(b.propAt(tx, ty));
        expect(decorativePropAt(seed, tx, ty)).toEqual(a.propAt(tx, ty));
      }
    }
    expect(keyOf(decorativePropAt("willow-reach", 12, -8))).toBe(
      "tree:195.65827810421584:-114.8879935452342:0.8180693964380771",
    );
  });

  it("keeps trees and land props off C05 station trails", () => {
    for (const seed of SEEDS) {
      const scenery = createScenery(seed);
      const tiles = trailTiles(seed);
      expect(tiles.length).toBeGreaterThan(0);
      for (const tile of tiles) {
        const prop = scenery.propAt(tile.x, tile.y);
        expect(prop, `${seed} trail ${tile.x},${tile.y}`).toBeUndefined();
        expect(scenery.trunkAt(tile.x, tile.y)).toBeUndefined();
      }
    }
  });

  it("places props on negative tile coordinates", () => {
    const seed = "willow-reach";
    const scenery = createScenery(seed);
    const tiles = [[-3, 3], [-40, -56], [-1, -1], [-12, 8], [12, -8]] as const;
    const placed = tiles.map(([tx, ty]) => scenery.propAt(tx, ty));
    expect(placed.some(prop => prop !== undefined)).toBe(true);
    for (const [tx, ty] of tiles) {
      expect(scenery.propAt(tx, ty)).toEqual(createScenery(seed).propAt(tx, ty));
      const prop = scenery.propAt(tx, ty);
      if (!prop) continue;
      expect(Math.floor(prop.x / WORLD_TILE_PX)).toBe(tx);
      expect(Math.floor(prop.y / WORLD_TILE_PX)).toBe(ty);
    }
    const trunks = scenery.trunksNear(-40, 56, 96);
    expect(trunks.every(trunk => trunk.radius === trunkRadius(trunk.scale))).toBe(true);
    expect(scenery.trunksNear(-640, -896, 80)).toEqual(createScenery(seed).trunksNear(-640, -896, 80));
  });

  it("uses trunk bases rather than canopy rectangles", () => {
    const scenery = createScenery("willow-reach");
    const trunk = scenery.trunkAt(12, -8);
    expect(trunk).toBeDefined();
    expect(trunk!.kind === "tree" || trunk!.kind === "fir").toBe(true);
    expect(trunk!.radius).toBe(trunkRadius(trunk!.scale));
    expect(trunk!.radius).toBe(TRUNK_RADIUS * trunk!.scale);
    expect(trunk!.radius).toBeLessThan(12);
    const canopy = 64 * trunk!.scale * (WORLD_TILE_PX / 54);
    expect(canopy).toBeGreaterThan(trunk!.radius + WALKER_RADIUS + 4);
    const underCanopy = { x: trunk!.x + trunk!.radius + WALKER_RADIUS + 1, y: trunk!.y };
    expect(Math.hypot(underCanopy.x - trunk!.x, underCanopy.y - trunk!.y)).toBeLessThan(canopy);
    expect(scenery.blocked(underCanopy.x, underCanopy.y)).toBe(false);
    expect(scenery.blocked(trunk!.x, trunk!.y)).toBe(true);
  });

  it("clears trunk bases around cohort camps", () => {
    for (const seed of SEEDS) {
      const world = createWorld(seed);
      const biomeAt = worldBiomeAt(world);
      const scenery = createScenery(seed);
      for (let band = 0; band < CAMP_BANDS; band++) {
        const camp = findCampTile(band, biomeAt);
        const origin = tileCenter(camp.x, camp.y);
        expect(scenery.blocked(origin.x, origin.y, WALKER_RADIUS), `${seed} band ${band} origin`).toBe(false);
        for (let dy = -CAMP_TRUNK_CLEARANCE; dy <= CAMP_TRUNK_CLEARANCE; dy++) {
          for (let dx = -CAMP_TRUNK_CLEARANCE; dx <= CAMP_TRUNK_CLEARANCE; dx++) {
            expect(
              scenery.trunkAt(camp.x + dx, camp.y + dy),
              `${seed} band ${band} trunk ${camp.x + dx},${camp.y + dy}`,
            ).toBeUndefined();
          }
        }
      }
    }
  });

  it("lets the previously trapped C04 camps leave and reach shore", () => {
    const trapped = [
      ["c04-2", 11],
      ["c04-21", 12],
      ["c04-24", 10],
      ["c04-41", 19],
      ["c04-51", 1],
      ["c04-56", 19],
      ["c04-91", 2],
    ] as const;
    for (const [seed, band] of trapped) {
      const world = createWorld(seed);
      const biomeAt = worldBiomeAt(world);
      const camp = findCampTile(band, biomeAt);
      const report = auditCampWalk(seed, camp, biomeAt, WALKER_RADIUS, 16, true);
      expect(report.start, `${seed} band ${band} start`).toBeDefined();
      expect(report.leftCamp, `${seed} band ${band} left`).toBe(true);
      expect(report.reachedShore, `${seed} band ${band} shore`).toBe(true);
    }
  });

  it("keeps willow-reach camp exits open", () => {
    const world = createWorld("willow-reach");
    const biomeAt = worldBiomeAt(world);
    for (let band = 0; band < CAMP_BANDS; band++) {
      const camp = findCampTile(band, biomeAt);
      const result = pathOffCamp("willow-reach", camp);
      expect(result.open, `band ${band} camp ${camp.x},${camp.y} fully blocked`).toBe(true);
      expect(result.path, `band ${band} camp ${camp.x},${camp.y} has no path off camp`).toBe(true);
    }
    const level5 = campTileForLevel(world, 5);
    expect(pathOffCamp("willow-reach", level5).path).toBe(true);
  });

  it("keeps camps and a path off camp across 100 seeds", () => {
    const failures: string[] = [];
    for (let i = 0; i < 100; i++) {
      const seed = i === 0 ? "willow-reach" : `c04-${i}`;
      const world = createWorld(seed);
      const biomeAt = worldBiomeAt(world);
      for (let band = 0; band < CAMP_BANDS; band++) {
        const camp = findCampTile(band, biomeAt);
        const result = pathOffCamp(seed, camp);
        if (!result.open || !result.path) {
          failures.push(`${seed} band ${band} @ ${camp.x},${camp.y} open=${result.open} path=${result.path}`);
        }
      }
    }
    expect(failures).toEqual([]);
  }, 1_200_000);

  it("slides along a trunk base and still walks under the canopy", () => {
    const scenery = createScenery("willow-reach");
    const trunk = scenery.trunkAt(12, -8);
    expect(trunk).toBeDefined();
    const start = { x: trunk!.x - trunk!.radius - WALKER_RADIUS - 6, y: trunk!.y };
    expect(scenery.blocked(start.x, start.y, WALKER_RADIUS)).toBe(false);
    const into = slideAlongTrunks(scenery, start, 12, 0, WALKER_RADIUS);
    expect(scenery.blocked(into.x, into.y, WALKER_RADIUS)).toBe(false);
    expect(Math.hypot(into.x - trunk!.x, into.y - trunk!.y)).toBeGreaterThanOrEqual(trunk!.radius + WALKER_RADIUS - 1e-6);
    expect(into.x).toBeLessThan(trunk!.x);

    const graze = { x: trunk!.x - trunk!.radius - WALKER_RADIUS - 1, y: trunk!.y - 2 };
    const slid = slideAlongTrunks(scenery, graze, 8, 6, WALKER_RADIUS);
    expect(scenery.blocked(slid.x, slid.y, WALKER_RADIUS)).toBe(false);
    expect(slid.x !== graze.x || slid.y !== graze.y).toBe(true);

    const underCanopy = { x: trunk!.x + trunk!.radius + WALKER_RADIUS + 1, y: trunk!.y };
    const canopyStep = slideAlongTrunks(scenery, underCanopy, 4, 0, WALKER_RADIUS);
    expect(canopyStep).toEqual({ x: underCanopy.x + 4, y: underCanopy.y });
    expect(scenery.blocked(trunk!.x, trunk!.y, WALKER_RADIUS)).toBe(true);
    const bush = [...Array(40)].flatMap((_, i) => {
      const prop = scenery.propAt(i, 3);
      return prop && prop.kind !== "tree" && prop.kind !== "fir" ? [prop] : [];
    })[0];
    if (bush) expect(scenery.blocked(bush.x, bush.y, WALKER_RADIUS)).toBe(false);
  });

  it("audits walker-radius camp exits and shores across 100 seeds", () => {
    const failures: string[] = [];
    for (let i = 0; i < 100; i++) {
      const seed = i === 0 ? "willow-reach" : `c04-${i}`;
      const world = createWorld(seed);
      const biomeAt = worldBiomeAt(world);
      for (let band = 0; band < CAMP_BANDS; band++) {
        const camp = findCampTile(band, biomeAt);
        const report = auditCampWalk(seed, camp, biomeAt, WALKER_RADIUS, 16, true);
        if (!report.start || !report.leftCamp || !report.reachedShore) {
          failures.push(
            `${seed} band ${band} @ ${camp.x},${camp.y} start=${!!report.start} left=${report.leftCamp} shore=${report.reachedShore}`,
          );
        }
      }
    }
    expect(failures).toEqual([]);
  }, 1_200_000);
});
