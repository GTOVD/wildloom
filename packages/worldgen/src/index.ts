// @wildloom/worldgen — procedural biome map + chunk streaming.
// See §31.4 of WILDLOOM-MASTER-V2.md.
//
// Minecraft-style generation: several continuous climate fields (elevation,
// moisture, temperature) plus a ridged-noise river mask, combined with an
// ordered rule cascade. Rivers cut through every biome, oceans sit at low
// elevation, mountain peaks sort by temperature (snow caps vs magma), and a
// coastal pass paints beach sand around water. Domain warping keeps biome
// borders interlocking instead of running straight. A 3-cell blend zone exposes
// the secondary biome so callers can mix spawn tables near boundaries.

import { createNoise2D } from "simplex-noise";

import { biomes as biomeCatalog } from "@wildloom/data";

export const CHUNK_SIZE = 16;

export interface BiomeBand {
  id: string;
  /// Inclusive lower bound on the elevation noise band.
  minElevation: number;
  /// Inclusive upper bound on the elevation noise band.
  maxElevation: number;
  /// Inclusive lower bound on the moisture noise band.
  minMoisture: number;
  /// Inclusive upper bound on the moisture noise band.
  maxMoisture: number;
}

/// Legacy band table (kept for compatibility / tests). The rule cascade below
/// supersedes it for actual tile assignment.
export const DEFAULT_BANDS: BiomeBand[] = [
  { id: "magma_chamber",     minElevation:  0.55, maxElevation:  1.01, minMoisture: -1.01, maxMoisture: -0.20 },
  { id: "crystalline_cavern", minElevation:  0.55, maxElevation:  1.01, minMoisture: -0.20, maxMoisture:  0.55 },
  { id: "thunderhead_storm",  minElevation:  0.55, maxElevation:  1.01, minMoisture:  0.55, maxMoisture:  1.01 },
  { id: "volcanic_rift",      minElevation:  0.10, maxElevation:  0.55, minMoisture: -1.01, maxMoisture: -0.30 },
  { id: "neutral_arena",      minElevation:  0.10, maxElevation:  0.55, minMoisture: -0.30, maxMoisture:  0.05 },
  { id: "ancient_rainforest", minElevation:  0.10, maxElevation:  0.55, minMoisture:  0.05, maxMoisture:  1.01 },
  { id: "tundra_shelf",       minElevation: -1.01, maxElevation:  0.10, minMoisture: -1.01, maxMoisture: -0.20 },
  { id: "prismatic_salt_flat", minElevation: -1.01, maxElevation:  0.10, minMoisture: -0.20, maxMoisture:  0.20 },
  { id: "deep_ocean_trench",  minElevation: -1.01, maxElevation: -0.40, minMoisture:  0.20, maxMoisture:  1.01 },
  { id: "near_vacuum_expanse", minElevation: -0.40, maxElevation:  0.10, minMoisture:  0.20, maxMoisture:  1.01 },
];

const BLEND_RADIUS = 3;

export interface NoiseSample {
  elevation: number;
  moisture: number;
  temperature: number;
  /// 0..1 ridged value; 1 on a river centerline.
  river: number;
}

export interface TileBiome {
  primary: string;
  /// Adjacent biome whose band edge is within BLEND_RADIUS of this tile.
  secondary?: string;
  /// 0 at primary core, 1 right at the band edge.
  blend: number;
}

export interface Chunk {
  cx: number;
  cy: number;
  size: number;
  /// Row-major: tiles[y][x].
  tiles: TileBiome[][];
}

export interface World {
  seed: string;
  noise: (x: number, y: number) => NoiseSample;
  bands: BiomeBand[];
  /// Cached chunks keyed by `${cx},${cy}`.
  chunks: Map<string, Chunk>;
  /// Memoized noise samples keyed by `${x},${y}` — the coastal/blend probes
  /// re-read neighbouring tiles constantly, so caching makes chunk generation
  /// roughly one new noise evaluation per tile instead of ~60.
  memo: Map<string, NoiseSample>;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/// Build a deterministic world from a string seed. Cheap — actual chunk data
/// is generated lazily via `getChunk`.
export function createWorld(seed: string, bands: BiomeBand[] = DEFAULT_BANDS): World {
  const elevationNoise = createNoise2D(mulberry32(hashSeed(seed + "::elevation")));
  const moistureNoise = createNoise2D(mulberry32(hashSeed(seed + "::moisture")));
  const tempNoise = createNoise2D(mulberry32(hashSeed(seed + "::temperature")));
  const riverNoise = createNoise2D(mulberry32(hashSeed(seed + "::river")));
  const warpAX = createNoise2D(mulberry32(hashSeed(seed + "::warpX")));
  const warpAY = createNoise2D(mulberry32(hashSeed(seed + "::warpY")));

  const memo = new Map<string, NoiseSample>();
  const noise = (x: number, y: number): NoiseSample => {
    const key = `${x},${y}`;
    const hit = memo.get(key);
    if (hit) return hit;
    // Domain warp: offset the sample point with low-frequency noise so biome
    // boundaries curve and interlock organically instead of running straight.
    const wx = x + 40 * octaveNoise2(warpAX, x, y, 1 / 220, 2, 0.5);
    const wy = y + 40 * octaveNoise2(warpAY, x, y, 1 / 220, 2, 0.5);
    const e = octaveNoise2(elevationNoise, wx, wy, 1 / 170, 3, 0.5);
    const m = octaveNoise2(moistureNoise, wx, wy, 1 / 140, 2, 0.5);
    const t = octaveNoise2(tempNoise, wx, wy, 1 / 260, 2, 0.5);
    const rn = octaveNoise2(riverNoise, wx, wy, 1 / 130, 2, 0.5);
    const sample: NoiseSample = {
      elevation: clamp(e, -1, 1),
      moisture: clamp(m, -1, 1),
      temperature: clamp(t, -1, 1),
      river: clamp(1 - Math.abs(rn) * 4, 0, 1),
    };
    memo.set(key, sample);
    return sample;
  };

  return { seed, noise, bands, chunks: new Map(), memo };
}

export function getChunk(world: World, cx: number, cy: number): Chunk {
  const key = `${cx},${cy}`;
  const cached = world.chunks.get(key);
  if (cached) return cached;

  const tiles: TileBiome[][] = [];
  for (let ty = 0; ty < CHUNK_SIZE; ty++) {
    const row: TileBiome[] = [];
    for (let tx = 0; tx < CHUNK_SIZE; tx++) {
      const wx = cx * CHUNK_SIZE + tx;
      const wy = cy * CHUNK_SIZE + ty;
      row.push(tileAt(world, wx, wy));
    }
    tiles.push(row);
  }
  const chunk: Chunk = { cx, cy, size: CHUNK_SIZE, tiles };
  world.chunks.set(key, chunk);
  return chunk;
}

/// Resolve the biome for a single world-space tile, with blend metadata.
export function tileAt(world: World, wx: number, wy: number): TileBiome {
  const sample = world.noise(wx, wy);
  let primary = assignBiome(sample);

  // Coastal pass: land hugging water becomes beach sand, like Minecraft's
  // beaches ringing oceans and rivers.
  if (primary !== "deep_ocean_trench") {
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        if (dx === 0 && dy === 0) continue;
        if (Math.abs(dx) + Math.abs(dy) > 2) continue;
        if (assignBiome(world.noise(wx + dx, wy + dy)) === "deep_ocean_trench") {
          primary = "prismatic_salt_flat";
          dy = 3;
          break;
        }
      }
    }
  }

  // Probe nearby tiles (radius 2, memoized so neighbours are shared) to
  // detect a different dominant band — this reveals the blend zone radius.
  let secondary: string | undefined;
  let blend = 0;
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      if (dx === 0 && dy === 0) continue;
      const cand = assignBiome(world.noise(wx + dx, wy + dy));
      if (cand !== primary) {
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        const candBlend = (BLEND_RADIUS - dist) / (BLEND_RADIUS + 1);
        if (candBlend > blend) {
          blend = candBlend;
          secondary = cand;
        }
      }
    }
  }
  return { primary, secondary, blend };
}

/// Tile colour helper — looks up biome catalog and returns hex.
export function biomeColor(biomeId: string): string {
  const b = (biomeCatalog.biomes as Record<string, { tile_color_hex?: string }>)[biomeId];
  return b?.tile_color_hex ?? "#888888";
}

/// Sample a wild encounter on a tile. Returns null when no encounter triggers.
export function rollWildEncounter(
  world: World,
  wx: number,
  wy: number,
): { biomeId: string; encounter: boolean } {
  const tile = tileAt(world, wx, wy);
  // Encounter rate per biome is read from biomes.json (encounter_rate field).
  const cfg = (biomeCatalog.biomes as Record<string, { encounter_rate?: number }>)[tile.primary];
  const rate = cfg?.encounter_rate ?? 0.08;
  // Deterministic dice from world seed + tile coordinate.
  const r = hash01(`${world.seed}::enc::${wx},${wy}`);
  return { biomeId: tile.primary, encounter: r < rate };
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

/// Ordered rule cascade — the "map generation logic". Highest-priority rules
/// first. Rivers and oceans win; mountains sort by temperature and moisture;
/// lowlands sort by temperature/moisture into desert, tundra, rainforest or
/// grassland.
export function assignBiome(s: NoiseSample): string {
  const e = s.elevation;
  const m = s.moisture;
  const t = s.temperature;

  // Rivers cut through every biome.
  if (s.river > 0.55) return "deep_ocean_trench";

  // Ocean basins and continental shelves.
  if (e < -0.38) return "deep_ocean_trench";
  if (e < -0.24) return "prismatic_salt_flat"; // coast / salt flat shoreline

  // Sky peaks — rare, true summits only.
  if (e > 0.74) return "near_vacuum_expanse";

  // Mountains: snow caps when cold, magma when hot+dry, crystal when wet.
  if (e > 0.5) {
    if (t < -0.2) return "tundra_shelf";
    if (m > 0.45) return "crystalline_cavern";
    if (t > 0.3 && m < -0.1) return "magma_chamber";
    if (t > 0.15 && m < 0) return "volcanic_rift";
    return "thunderhead_storm";
  }

  // Highlands.
  if (e > 0.25) {
    if (t > 0.25 && m < -0.25) return "volcanic_rift";
    return "neutral_arena";
  }

  // Lowlands — cold plains are rare; snow mostly lives on mountain caps.
  if (t < -0.45) return "tundra_shelf";
  if (m < -0.4 && t > 0.05) return "prismatic_salt_flat"; // desert
  if (m > 0.35) return "ancient_rainforest"; // wet jungles
  return "neutral_arena"; // temperate grassland
}

function octaveNoise2(
  noise: (x: number, y: number) => number,
  x: number,
  y: number,
  scale: number,
  octaves: number,
  persistence: number,
): number {
  let total = 0;
  let frequency = scale;
  let amplitude = 1;
  let max = 0;
  for (let i = 0; i < octaves; i++) {
    total += noise(x * frequency, y * frequency) * amplitude;
    max += amplitude;
    amplitude *= persistence;
    frequency *= 2;
  }
  return total / max;
}

export function hashSeed(s: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash01(s: string): number {
  return mulberry32(hashSeed(s))();
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export const WORLDGEN_PACKAGE_VERSION = "0.2.0";

export {
  CAMP_BANDS,
  WATER_BIOME,
  WORLD_TILE_PX,
  campBand,
  campTileForLevel,
  fieldStationForLevel,
  fieldStations,
  findCampTile,
  findFieldStationTile,
  tileCenter,
  worldBiomeAt,
  type TileCoord,
  type WorldCoord,
} from "./landmarks";

export {
  CAMP_TRUNK_CLEARANCE,
  TRUNK_COLLISION_LIVE,
  TRUNK_RADIUS,
  WALKER_RADIUS,
  auditCampWalk,
  canMeetFromCamp,
  createScenery,
  decorativePropAt,
  slideAlongTrunks,
  trunkRadius,
  walkablePointNear,
  type CampWalkReport,
  type DecorativeProp,
  type SceneryKind,
  type SceneryLeaves,
  type SceneryMap,
  type TrunkBase,
  type WalkPoint,
} from "./scenery";

export {
  WEATHER_INDEX_MS,
  WEATHER_REGION_TILES,
  weatherAt,
  weatherTimeIndex,
  type RegionalWeather,
} from "./weather";

export {
  DAYTIME_COMMON_WEIGHT,
  LIGHT_CYCLE,
  MIN_RESIDENT_WEIGHT,
  isDaytime,
  localLight,
  pickResident,
  residentLineup,
  residentWeightKey,
  residentWeights,
  skyLight,
} from "./timeEcology";

export {
  PATH_REGION_TILES,
  bridgeAt,
  isDeepWater,
  isTrailTile,
  pathPassable,
  pathRegionOf,
  routeTrail,
  sharedEdgePoint,
  trailDistance,
  trailNetwork,
  trailTiles,
  trailsForRegion,
  type PathRegion,
  type RegionTrails,
  type SharedEdge,
  type TrailNetwork,
  type TrailSegment,
} from "./paths";

export {
  MAX_BRIDGE_SPAN,
  bridgeAxis,
  bridgeTiles,
  drySurfaceAt,
  type BridgeAxis,
} from "./bridges";
