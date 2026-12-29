// Cosmetic regional weather. Host and client share this so a seed plus a
// host time index always yields the same rain, wind and sun. The client
// must not invent the index from its own clock.

import { createWorld, hashSeed, tileAt, type World } from "./index";

/// Weather cells are this many tiles on a side. Samples blend across the
/// cell so walking a boundary does not pop.
export const WEATHER_REGION_TILES = 32;
/// One host time index lasts this many milliseconds of host time.
export const WEATHER_INDEX_MS = 120_000;

export type RegionalWeather = {
  /// 0 dry, 1 soaked.
  rain: number;
  /// 0 still, 1 gale. Direction is `windX`/`windY`.
  wind: number;
  /// 0 night-dark cloud, 1 open sun.
  sun: number;
  /// Unit-ish wind vector in tile space, already scaled by `wind`.
  windX: number;
  windY: number;
};

type Climate = { rain: number; wind: number; sun: number };

const meadow: Climate = { rain: .22, wind: .34, sun: .72 };
const climates: Record<string, Climate> = {
  neutral_arena: meadow,
  ancient_rainforest: { rain: .7, wind: .26, sun: .4 },
  deep_ocean_trench: { rain: .38, wind: .58, sun: .52 },
  prismatic_salt_flat: { rain: .08, wind: .42, sun: .88 },
  tundra_shelf: { rain: .28, wind: .64, sun: .46 },
  magma_chamber: { rain: .04, wind: .32, sun: .84 },
  volcanic_rift: { rain: .12, wind: .48, sun: .62 },
  crystalline_cavern: { rain: .18, wind: .3, sun: .58 },
  thunderhead_storm: { rain: .5, wind: .86, sun: .28 },
  near_vacuum_expanse: { rain: .1, wind: .78, sun: .7 },
};

const worlds = new Map<string, World>();

function worldOf(seed: string): World {
  const hit = worlds.get(seed);
  if (hit) return hit;
  const world = createWorld(seed);
  if (worlds.size > 32) worlds.clear();
  worlds.set(seed, world);
  return world;
}

function unit(seed: string, salt: string, rx: number, ry: number, timeIndex: number): number {
  return hashSeed(`${seed}::weather::${salt}::${rx},${ry}::${timeIndex}`) / 4294967296;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

function mixWeather(a: RegionalWeather, b: RegionalWeather, t: number): RegionalWeather {
  return {
    rain: mix(a.rain, b.rain, t),
    wind: mix(a.wind, b.wind, t),
    sun: mix(a.sun, b.sun, t),
    windX: mix(a.windX, b.windX, t),
    windY: mix(a.windY, b.windY, t),
  };
}

/// Convert host milliseconds to the shared weather index. Callers must pass
/// host time, never a client `Date.now()` or animation clock.
export function weatherTimeIndex(hostTimeMs: number): number {
  return Math.floor(hostTimeMs / WEATHER_INDEX_MS);
}

function cellWeather(seed: string, rx: number, ry: number, timeIndex: number): RegionalWeather {
  const world = worldOf(seed);
  const cx = rx * WEATHER_REGION_TILES + (WEATHER_REGION_TILES >> 1);
  const cy = ry * WEATHER_REGION_TILES + (WEATHER_REGION_TILES >> 1);
  const climate = climates[tileAt(world, cx, cy).primary] ?? meadow;
  const rain = clamp(climate.rain * (.42 + .78 * unit(seed, "rain", rx, ry, timeIndex))
    + (unit(seed, "rain2", rx, ry, timeIndex) - .5) * .22, 0, 1);
  const wind = clamp(climate.wind * (.4 + .8 * unit(seed, "wind", rx, ry, timeIndex))
    + (unit(seed, "wind2", rx, ry, timeIndex) - .5) * .18, 0, 1);
  const sun = clamp(climate.sun * (.48 + .7 * unit(seed, "sun", rx, ry, timeIndex))
    * (1 - rain * .58), 0, 1);
  const angle = unit(seed, "dir", rx, ry, timeIndex) * Math.PI * 2;
  return {
    rain,
    wind,
    sun,
    windX: Math.cos(angle) * wind,
    windY: Math.sin(angle) * wind,
  };
}

function sampleIndex(seed: string, tileX: number, tileY: number, timeIndex: number): RegionalWeather {
  const gx = tileX / WEATHER_REGION_TILES;
  const gy = tileY / WEATHER_REGION_TILES;
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const tx = smooth(gx - x0);
  const ty = smooth(gy - y0);
  const n00 = cellWeather(seed, x0, y0, timeIndex);
  const n10 = cellWeather(seed, x0 + 1, y0, timeIndex);
  const n01 = cellWeather(seed, x0, y0 + 1, timeIndex);
  const n11 = cellWeather(seed, x0 + 1, y0 + 1, timeIndex);
  return mixWeather(mixWeather(n00, n10, tx), mixWeather(n01, n11, tx), ty);
}

/// Regional rain, wind and sun at a tile. `tileX`/`tileY` may be fractional
/// or negative. `timeIndex` is the host index from `weatherTimeIndex`.
/// `timeFrac` in 0..1 blends toward the next index; omit it to hold the
/// current index.
export function weatherAt(
  seed: string,
  tileX: number,
  tileY: number,
  timeIndex: number,
  timeFrac = 0,
): RegionalWeather {
  const index = Math.trunc(timeIndex);
  const here = sampleIndex(seed, tileX, tileY, index);
  const frac = clamp(timeFrac, 0, 1);
  if (frac <= 0) return here;
  return mixWeather(here, sampleIndex(seed, tileX, tileY, index + 1), smooth(frac));
}
