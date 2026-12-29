/** C14 private station garden. One plant, soil moisture, watering, and
 * bounded elapsed-time growth. Cosmetic dye only. No paid speedups.
 * Independent of C13 gathering: watering does not spend a gathered resource. */

export const HOMESTEAD_PLANT = "Station reed";
export const HOMESTEAD_DYE = "reed dye";
export const MOISTURE_MAX = 100;
export const MOISTURE_DRY = 30;
export const MOISTURE_WET = 80;
export const START_MOISTURE = 50;
export const WATER_AMOUNT = 28;
export const DECAY_PER_MINUTE = 5;
export const GROWTH_PER_MINUTE = 8;
export const GROWTH_MAX = 100;
export const MINUTE_MS = 60_000;
/** Offline and idle simulation never applies more than this much host time. */
export const OFFLINE_CAP_MS = 20 * MINUTE_MS;
export const STATION_REACH = 48;
export const MAX_DYE = 999;
/** Paid or instant growth skips are not part of this prototype. */
export const HOMESTEAD_PAID_SPEEDUPS = false;

export type Homestead = {
  planted: boolean;
  moisture: number;
  growth: number;
  updatedAt: number;
  dye: number;
};

export type HomesteadView = {
  plant: string;
  moisture: number;
  growth: number;
  ripe: boolean;
  dry: boolean;
  wet: boolean;
  dye: number;
};

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function emptyHomestead(now = 0): Homestead {
  return {
    planted: true,
    moisture: START_MOISTURE,
    growth: 0,
    updatedAt: now,
    dye: 0,
  };
}

export function cloneHomestead(state: Homestead | undefined): Homestead {
  const src = state ?? emptyHomestead();
  return {
    planted: src.planted !== false,
    moisture: src.moisture,
    growth: src.growth,
    updatedAt: src.updatedAt,
    dye: src.dye,
  };
}

function finiteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** Missing or malformed gardens become a fresh seedling. Extra fields are dropped. */
export function readHomestead(raw: unknown): Homestead {
  if (!raw || typeof raw !== "object") return emptyHomestead();
  const src = raw as Record<string, unknown>;
  const moisture = finiteNumber(src.moisture) ? clamp(src.moisture, 0, MOISTURE_MAX) : START_MOISTURE;
  const growth = finiteNumber(src.growth) ? clamp(src.growth, 0, GROWTH_MAX) : 0;
  const updatedAt = finiteNumber(src.updatedAt) && src.updatedAt >= 0 ? src.updatedAt : 0;
  const dye = finiteNumber(src.dye) ? clamp(Math.trunc(src.dye), 0, MAX_DYE) : 0;
  return {
    planted: src.planted !== false,
    moisture,
    growth,
    updatedAt,
    dye,
  };
}

export function moistureBand(moisture: number): "dry" | "wet" | "healthy" {
  if (moisture < MOISTURE_DRY) return "dry";
  if (moisture > MOISTURE_WET) return "wet";
  return "healthy";
}

/** Milliseconds inside `elapsed` where moisture stays in the healthy band. */
export function healthyMs(moisture: number, elapsed: number): number {
  if (!(elapsed > 0) || moisture < MOISTURE_DRY) return 0;
  const decayPerMs = DECAY_PER_MINUTE / MINUTE_MS;
  const enter = moisture > MOISTURE_WET ? (moisture - MOISTURE_WET) / decayPerMs : 0;
  const leave = (moisture - MOISTURE_DRY) / decayPerMs;
  const start = Math.min(elapsed, Math.max(0, enter));
  const end = Math.min(elapsed, Math.max(0, leave));
  return Math.max(0, end - start);
}

/** Advance moisture and growth by host time. Elapsed time is capped. */
export function advanceHomestead(state: Homestead, now: number): Homestead {
  const next = cloneHomestead(state);
  if (!Number.isFinite(now)) return next;
  if (next.updatedAt <= 0 || now <= next.updatedAt) {
    next.updatedAt = now;
    return next;
  }
  const elapsed = Math.min(now - next.updatedAt, OFFLINE_CAP_MS);
  const decay = (DECAY_PER_MINUTE / MINUTE_MS) * elapsed;
  const grown = next.planted && next.growth < GROWTH_MAX
    ? healthyMs(next.moisture, elapsed) * (GROWTH_PER_MINUTE / MINUTE_MS)
    : 0;
  next.moisture = clamp(next.moisture - decay, 0, MOISTURE_MAX);
  next.growth = clamp(next.growth + grown, 0, GROWTH_MAX);
  next.updatedAt = now;
  return next;
}

export function waterHomestead(state: Homestead, now: number): Homestead {
  const next = advanceHomestead(state, now);
  next.moisture = clamp(next.moisture + WATER_AMOUNT, 0, MOISTURE_MAX);
  next.updatedAt = now;
  return next;
}

export function harvestHomestead(state: Homestead, now: number): { homestead: Homestead; gained: boolean } {
  const next = advanceHomestead(state, now);
  if (next.growth < GROWTH_MAX) return { homestead: next, gained: false };
  next.dye = Math.min(MAX_DYE, next.dye + 1);
  next.growth = 0;
  next.moisture = START_MOISTURE;
  next.planted = true;
  next.updatedAt = now;
  return { homestead: next, gained: true };
}

export function viewHomestead(state: Homestead, now: number): HomesteadView {
  const live = advanceHomestead(state, now);
  const band = moistureBand(live.moisture);
  return {
    plant: HOMESTEAD_PLANT,
    moisture: live.moisture,
    growth: live.growth,
    ripe: live.growth >= GROWTH_MAX,
    dry: band === "dry",
    wet: band === "wet",
    dye: live.dye,
  };
}

export function nearStation(player: { x: number; y: number }, station: { x: number; y: number }): boolean {
  return Math.hypot(player.x - station.x, player.y - station.y) <= STATION_REACH;
}
