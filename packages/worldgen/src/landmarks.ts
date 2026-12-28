// Field stations sit on dry land near each cohort camp. Host and client
// both call these helpers so a seed always yields the same tile.

import { createWorld, hashSeed, tileAt, type World } from "./index";

/// Matches the expedition water biome (`deep_ocean_trench`).
export const WATER_BIOME = "deep_ocean_trench";
/// Host movement uses 16 world pixels per tile.
export const WORLD_TILE_PX = 16;
/// Levels 1–100 spawn in five-level cohorts, bands 0–19.
export const CAMP_BANDS = 20;

export type TileCoord = { x: number; y: number };
export type WorldCoord = { x: number; y: number };

const STATION_DIRS: ReadonlyArray<readonly [number, number]> = [
  [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1],
];

export function campBand(level: number): number {
  return Math.floor((level - 1) / 5);
}

export function tileCenter(x: number, y: number): WorldCoord {
  return { x: x * WORLD_TILE_PX + WORLD_TILE_PX / 2, y: y * WORLD_TILE_PX + WORLD_TILE_PX / 2 };
}

export function worldBiomeAt(world: World): (x: number, y: number) => string {
  return (x, y) => tileAt(world, x, y).primary;
}

function isWater(biome: string): boolean {
  return biome === WATER_BIOME;
}

function chebyshev(ax: number, ay: number, bx: number, by: number): number {
  return Math.max(Math.abs(ax - bx), Math.abs(ay - by));
}

/// Same spiral camp search the host already used: grass or forest near
/// water, otherwise the first dry tile. Works for negative origins.
export function findCampTile(
  band: number,
  biomeAt: (x: number, y: number) => string,
): TileCoord {
  const angle = band * 2.4;
  const ox = Math.round(band * 42 * Math.cos(angle));
  const oy = Math.round(band * 42 * Math.sin(angle));
  let dry: TileCoord | undefined;
  for (let r = 0; r <= 56; r++) {
    for (let i = -r; i <= r; i++) {
      for (const [dx, dy] of [[i, r], [r, -i], [-i, -r], [-r, i]] as const) {
        const x = ox + dx, y = oy + dy;
        const biome = biomeAt(x, y);
        if (isWater(biome)) continue;
        dry ??= { x, y };
        if (biome !== "neutral_arena" && biome !== "ancient_rainforest") continue;
        if (![biomeAt(x + 5, y), biomeAt(x - 5, y), biomeAt(x, y + 5), biomeAt(x, y - 5)].some(isWater)) continue;
        return { x, y };
      }
    }
  }
  if (!dry) throw new Error("No dry camp in this level band");
  return dry;
}

function firstDryNear(
  origin: TileCoord,
  camp: TileCoord,
  biomeAt: (x: number, y: number) => string,
  maxR: number,
  minCampGap: number,
): TileCoord | undefined {
  for (let r = 0; r <= maxR; r++) {
    for (let i = -r; i <= r; i++) {
      for (const [dx, dy] of [[i, r], [r, -i], [-i, -r], [-r, i]] as const) {
        const x = origin.x + dx, y = origin.y + dy;
        if (isWater(biomeAt(x, y))) continue;
        if (chebyshev(x, y, camp.x, camp.y) < minCampGap) continue;
        return { x, y };
      }
    }
  }
  return undefined;
}

/// Seed a dry field-station tile a short walk from `camp`. The preferred
/// bearing comes from the world seed and camp tile, including negatives.
export function findFieldStationTile(
  seed: string,
  camp: TileCoord,
  biomeAt: (x: number, y: number) => string,
): TileCoord {
  const hash = hashSeed(`${seed}::field-station::${camp.x},${camp.y}`);
  const dist = 4 + (hash % 3);
  const dir = STATION_DIRS[(hash >>> 4) % STATION_DIRS.length]!;
  const prefer = { x: camp.x + dir[0] * dist, y: camp.y + dir[1] * dist };
  return firstDryNear(prefer, camp, biomeAt, 8, 3)
    ?? firstDryNear(camp, camp, biomeAt, 16, 1)
    ?? (isWater(biomeAt(camp.x, camp.y)) ? prefer : { x: camp.x, y: camp.y });
}

export function campTileForLevel(world: World, level: number): TileCoord {
  return findCampTile(campBand(level), worldBiomeAt(world));
}

export function fieldStationForLevel(world: World, level: number): {
  camp: TileCoord;
  station: TileCoord;
} {
  const camp = campTileForLevel(world, level);
  return { camp, station: findFieldStationTile(world.seed, camp, worldBiomeAt(world)) };
}

/// One station per cohort camp, for drawing every landing a seed can use.
export function fieldStations(seed: string): Array<{
  band: number;
  camp: TileCoord;
  station: TileCoord;
}> {
  const world = createWorld(seed);
  const biomeAt = worldBiomeAt(world);
  const stations = [];
  for (let band = 0; band < CAMP_BANDS; band++) {
    const camp = findCampTile(band, biomeAt);
    stations.push({ band, camp, station: findFieldStationTile(seed, camp, biomeAt) });
  }
  return stations;
}
