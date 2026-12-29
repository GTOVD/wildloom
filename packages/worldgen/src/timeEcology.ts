// Resident weights from host time, light and weather. The client must not
// invent the time index. Combat stats never read these weights.

import { weatherAt, type RegionalWeather } from "./weather";

/// One light cycle is this many host weather indices. Index 0 is noon.
export const LIGHT_CYCLE = 12;
/// Every habitat kind keeps at least this weight, so nothing is exclusive
/// to a real-time window.
export const MIN_RESIDENT_WEIGHT = 0.25;
/// Daytime floor for the habitat's common (first) species.
export const DAYTIME_COMMON_WEIGHT = 1.15;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function cycleIndex(timeIndex: number): number {
  const i = Math.trunc(timeIndex) % LIGHT_CYCLE;
  return i < 0 ? i + LIGHT_CYCLE : i;
}

/// Sky light from the host time index: 1 at noon, 0 at midnight.
export function skyLight(timeIndex: number): number {
  return 0.5 + 0.5 * Math.cos((Math.PI * 2 * cycleIndex(timeIndex)) / LIGHT_CYCLE);
}

/// Daytime is the bright half of the host light cycle, including dawn and dusk.
/// Cycle indices are used so the 0.5 boundary is not lost to cosine rounding.
export function isDaytime(timeIndex: number): boolean {
  const i = cycleIndex(timeIndex);
  return i <= 3 || i >= 9;
}

/// Local light mixes the sky cycle with regional sun. Callers pass host
/// `timeIndex`, never a client clock.
export function localLight(
  seed: string,
  tileX: number,
  tileY: number,
  timeIndex: number,
): number {
  const weather = weatherAt(seed, tileX, tileY, timeIndex);
  return clamp(skyLight(timeIndex) * (0.35 + 0.65 * weather.sun), 0, 1);
}

function affinity(kind: string, weather: RegionalWeather, light: number): number {
  switch (kind) {
    case "Ember": return 0.55 + 0.7 * light + 0.35 * (1 - weather.rain);
    case "Tide": return 0.7 + 0.85 * weather.rain;
    case "Bloom": return 0.8 + 0.45 * light + 0.3 * weather.rain;
    case "Volt": return 0.5 + 0.9 * weather.wind + 0.25 * weather.rain;
    case "Frost": return 0.5 + 0.75 * (1 - light) + 0.2 * weather.wind;
    case "Stone": return 0.7 + 0.35 * light + 0.3 * (1 - weather.rain);
    case "Zephyr": return 0.5 + 0.9 * weather.wind;
    case "Umbra": return 0.4 + 1.05 * (1 - light);
    case "Lux": return 0.4 + 1.05 * light;
    case "Ferro": return 0.7 + 0.25 * (1 - weather.rain) + 0.15 * light;
    default: return 1;
  }
}

/// Weights aligned with `kinds`. `kinds[0]` is the habitat common species.
/// Same seed, tile and host time index always yield the same weights.
export function residentWeights(
  seed: string,
  tileX: number,
  tileY: number,
  timeIndex: number,
  kinds: readonly string[],
): number[] {
  const index = Math.trunc(timeIndex);
  const weather = weatherAt(seed, tileX, tileY, index);
  const light = localLight(seed, tileX, tileY, index);
  const daytime = isDaytime(index);
  return kinds.map((kind, i) => {
    let weight = Math.max(MIN_RESIDENT_WEIGHT, affinity(kind, weather, light));
    if (daytime && i === 0) weight = Math.max(weight, DAYTIME_COMMON_WEIGHT);
    return weight;
  });
}

/// Deterministic weighted pick. `roll` is the resident identity hash.
export function pickResident(
  kinds: readonly string[],
  weights: readonly number[],
  roll: number,
): string {
  if (!kinds.length) throw new Error("empty resident pool");
  let total = 0;
  for (let i = 0; i < kinds.length; i++) total += Math.max(0, weights[i] ?? 0);
  if (!(total > 0)) return kinds[0]!;
  const unit = ((roll >>> 12) & 0xfffff) / 0x100000;
  let cursor = unit * total;
  for (let i = 0; i < kinds.length; i++) {
    cursor -= Math.max(0, weights[i] ?? 0);
    if (cursor < 0) return kinds[i]!;
  }
  return kinds[kinds.length - 1]!;
}

/// Stable fingerprint of local weights, used to detect a rotation.
export function residentWeightKey(
  seed: string,
  tileX: number,
  tileY: number,
  timeIndex: number,
  kinds: readonly string[],
): string {
  const weights = residentWeights(seed, tileX, tileY, timeIndex, kinds);
  return `${Math.trunc(timeIndex)}:${kinds.map((kind, i) => `${kind}=${weights[i]!.toFixed(4)}`).join(",")}`;
}

/// Mix a survey into a comparable lineup string.
export function residentLineup(entries: readonly { id: string; element: string }[]): string {
  return entries.map(entry => `${entry.id}:${entry.element}`).sort().join("|");
}
