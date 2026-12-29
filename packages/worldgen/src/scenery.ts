// Decorative trees and props use the same seeded placement the landscape
// already paints. Collision candidates are trunk bases only.

import { createWorld, hashSeed, tileAt, type World } from "./index";
import {
  WATER_BIOME,
  WORLD_TILE_PX,
  fieldStations,
  type TileCoord,
} from "./landmarks";
import { bridgeAt, trailDistance } from "./paths";

const DUNE = "prismatic_salt_flat";
const MAX_TRUNK_SCALE = 1.27;

/// World-pixel trunk radius at scale 1. Matches the illustrated bole, not
/// the canopy fade used while drawing.
export const TRUNK_RADIUS = 8;
/// Explorer stance used when asking whether a point is walkable.
export const WALKER_RADIUS = 4;
/// Chebyshev tiles around each cohort camp that stay free of trunk bases.
/// Adjacent-tile boles can still overlap a walker-4 origin, so the pad is 2.
export const CAMP_TRUNK_CLEARANCE = 2;
/// Live host sliding. Enabled after 100-seed camp, channel and resident
/// checks passed with `WALKER_RADIUS`. `EXPEDITION_TRUNK_COLLISION=0` still
/// forces the slide path off for a check.
export const TRUNK_COLLISION_LIVE = true;

export type SceneryKind =
  | "tree"
  | "fir"
  | "bush"
  | "fern"
  | "flowers"
  | "stone"
  | "crystal"
  | "caps"
  | "lily";

export type SceneryLeaves = "fern" | "jade" | "lime" | "pine" | "frost" | "ember" | "iris";

export type DecorativeProp = {
  kind: SceneryKind;
  leaves: SceneryLeaves;
  variant: number;
  /// Ground contact in world pixels (`WORLD_TILE_PX` per tile).
  x: number;
  y: number;
  scale: number;
};

export type TrunkBase = {
  kind: "tree" | "fir";
  x: number;
  y: number;
  radius: number;
  scale: number;
  tileX: number;
  tileY: number;
};

type BiomeScenery = {
  canopy: SceneryLeaves[];
  trees: number;
  firs: number;
  stone: number;
};

const meadow: BiomeScenery = { canopy: ["fern", "jade", "lime", "fern"], trees: .117, firs: .15, stone: .05 };
const biomes: Record<string, BiomeScenery> = {
  neutral_arena: meadow,
  ancient_rainforest: { canopy: ["jade", "fern", "pine"], trees: .171, firs: .06, stone: .035 },
  [DUNE]: { canopy: ["lime", "fern", "jade"], trees: .087, firs: .04, stone: .095 },
  [WATER_BIOME]: { canopy: ["jade"], trees: 0, firs: 0, stone: 0 },
  tundra_shelf: { canopy: ["frost", "pine"], trees: .108, firs: .96, stone: .096 },
  magma_chamber: { canopy: ["ember"], trees: .025, firs: .08, stone: .27 },
  volcanic_rift: { canopy: ["ember", "ember", "fern"], trees: .084, firs: .14, stone: .16 },
  crystalline_cavern: { canopy: ["iris", "pine"], trees: .067, firs: .62, stone: .21 },
  thunderhead_storm: { canopy: ["pine", "jade"], trees: .119, firs: .87, stone: .123 },
  near_vacuum_expanse: { canopy: ["iris"], trees: .04, firs: .5, stone: .18 },
};

export type SceneryMap = {
  seed: string;
  propAt: (tx: number, ty: number) => DecorativeProp | undefined;
  trunkAt: (tx: number, ty: number) => TrunkBase | undefined;
  trunksNear: (x: number, y: number, radius: number) => TrunkBase[];
  blocked: (x: number, y: number, walkerRadius?: number) => boolean;
};

const cache = new Map<string, SceneryMap>();

export function trunkRadius(scale: number): number {
  return TRUNK_RADIUS * scale;
}

export function createScenery(seed: string): SceneryMap {
  const hit = cache.get(seed);
  if (hit) return hit;
  const world = createWorld(seed);
  const salt = hashSeed(seed);
  const landmarks = fieldStations(seed);
  const stations = landmarks.map(entry => entry.station);
  const camps = landmarks.map(entry => entry.camp);
  const props = new Map<string, DecorativeProp | undefined>();

  const propAt = (tx: number, ty: number): DecorativeProp | undefined => {
    const key = `${tx}:${ty}`;
    if (props.has(key)) return props.get(key);
    const prop = placeProp(world, salt, stations, camps, tx, ty);
    if (props.size > 16384) props.clear();
    props.set(key, prop);
    return prop;
  };

  const trunkAt = (tx: number, ty: number): TrunkBase | undefined => {
    const prop = propAt(tx, ty);
    if (!prop || (prop.kind !== "tree" && prop.kind !== "fir")) return undefined;
    return {
      kind: prop.kind,
      x: prop.x,
      y: prop.y,
      radius: trunkRadius(prop.scale),
      scale: prop.scale,
      tileX: tx,
      tileY: ty,
    };
  };

  const trunksNear = (x: number, y: number, radius: number): TrunkBase[] => {
    const pad = radius + TRUNK_RADIUS * MAX_TRUNK_SCALE;
    const x0 = Math.floor((x - pad) / WORLD_TILE_PX);
    const y0 = Math.floor((y - pad) / WORLD_TILE_PX);
    const x1 = Math.floor((x + pad) / WORLD_TILE_PX);
    const y1 = Math.floor((y + pad) / WORLD_TILE_PX);
    const found: TrunkBase[] = [];
    for (let ty = y0; ty <= y1; ty++) {
      for (let tx = x0; tx <= x1; tx++) {
        const trunk = trunkAt(tx, ty);
        if (!trunk) continue;
        if (Math.hypot(x - trunk.x, y - trunk.y) <= radius + trunk.radius) found.push(trunk);
      }
    }
    return found;
  };

  const blocked = (x: number, y: number, walkerRadius = 0): boolean =>
    trunksNear(x, y, walkerRadius).some(trunk => Math.hypot(x - trunk.x, y - trunk.y) < trunk.radius + walkerRadius);

  const scenery: SceneryMap = { seed, propAt, trunkAt, trunksNear, blocked };
  if (cache.size > 32) cache.clear();
  cache.set(seed, scenery);
  return scenery;
}

export function decorativePropAt(seed: string, tx: number, ty: number): DecorativeProp | undefined {
  return createScenery(seed).propAt(tx, ty);
}

export type WalkPoint = { x: number; y: number };

const SLIDE_ITERS = 5;
const PUSH_ITERS = 4;
const EPS = 1e-6;

function pushOutOfTrunks(
  scenery: SceneryMap,
  x: number,
  y: number,
  walkerRadius: number,
): WalkPoint {
  let px = x, py = y;
  for (let i = 0; i < PUSH_ITERS; i++) {
    const hits = scenery.trunksNear(px, py, walkerRadius)
      .map(trunk => {
        const dx = px - trunk.x, dy = py - trunk.y;
        const dist = Math.hypot(dx, dy);
        const need = trunk.radius + walkerRadius;
        return { trunk, dx, dy, dist, need, overlap: need - dist };
      })
      .filter(hit => hit.overlap > EPS)
      .sort((a, b) => b.overlap - a.overlap);
    if (!hits.length) break;
    const hit = hits[0]!;
    if (hit.dist < EPS) {
      px = hit.trunk.x + hit.need;
      py = hit.trunk.y;
    } else {
      const scale = hit.need / hit.dist;
      px = hit.trunk.x + hit.dx * scale;
      py = hit.trunk.y + hit.dy * scale;
    }
  }
  return { x: px, y: py };
}

/// Slide a walker by `(dx, dy)` around trunk bases. Canopies are ignored.
/// Host movement is the authority; clients may reuse this for the same seed.
export function slideAlongTrunks(
  scenery: SceneryMap,
  from: WalkPoint,
  dx: number,
  dy: number,
  walkerRadius = WALKER_RADIUS,
): WalkPoint {
  if (dx === 0 && dy === 0) {
    return scenery.blocked(from.x, from.y, walkerRadius)
      ? pushOutOfTrunks(scenery, from.x, from.y, walkerRadius)
      : { x: from.x, y: from.y };
  }

  let x = from.x, y = from.y;
  if (scenery.blocked(x, y, walkerRadius)) {
    const pushed = pushOutOfTrunks(scenery, x, y, walkerRadius);
    x = pushed.x;
    y = pushed.y;
  }

  let rx = dx, ry = dy;
  for (let iter = 0; iter < SLIDE_ITERS; iter++) {
    const destX = x + rx, destY = y + ry;
    if (!scenery.blocked(destX, destY, walkerRadius)) return { x: destX, y: destY };

    const reach = walkerRadius + Math.hypot(rx, ry);
    const hits = scenery.trunksNear(destX, destY, reach)
      .filter(trunk => Math.hypot(destX - trunk.x, destY - trunk.y) < trunk.radius + walkerRadius)
      .sort((a, b) => Math.hypot(destX - a.x, destY - a.y) - Math.hypot(destX - b.x, destY - b.y));
    if (!hits.length) {
      const pushed = pushOutOfTrunks(scenery, destX, destY, walkerRadius);
      return scenery.blocked(pushed.x, pushed.y, walkerRadius) ? { x, y } : pushed;
    }

    const trunk = hits[0]!;
    const need = trunk.radius + walkerRadius;
    let nx = destX - trunk.x, ny = destY - trunk.y;
    let dist = Math.hypot(nx, ny);
    if (dist < EPS) {
      nx = -(rx || 1);
      ny = -ry;
      dist = Math.hypot(nx, ny) || 1;
    }
    nx /= dist;
    ny /= dist;
    x = trunk.x + nx * need;
    y = trunk.y + ny * need;
    const into = rx * nx + ry * ny;
    if (into < 0) {
      rx -= into * nx;
      ry -= into * ny;
    } else {
      rx = 0;
      ry = 0;
    }
    if (Math.hypot(rx, ry) < 1e-3) break;
  }

  if (!scenery.blocked(x, y, walkerRadius)) return { x, y };

  const xOnly = { x: from.x + dx, y: from.y };
  const yOnly = { x: from.x, y: from.y + dy };
  const xOk = !scenery.blocked(xOnly.x, xOnly.y, walkerRadius);
  const yOk = !scenery.blocked(yOnly.x, yOnly.y, walkerRadius);
  if (xOk && yOk) return Math.abs(dx) >= Math.abs(dy) ? xOnly : yOnly;
  if (xOk) return xOnly;
  if (yOk) return yOnly;
  return scenery.blocked(from.x, from.y, walkerRadius)
    ? pushOutOfTrunks(scenery, from.x, from.y, walkerRadius)
    : { x: from.x, y: from.y };
}

export function walkablePointNear(
  scenery: SceneryMap,
  origin: WalkPoint,
  dry: (point: WalkPoint) => boolean,
  walkerRadius = WALKER_RADIUS,
  maxRadius = 48,
): WalkPoint | undefined {
  if (dry(origin) && !scenery.blocked(origin.x, origin.y, walkerRadius)) {
    return { x: origin.x, y: origin.y };
  }
  for (let r = 1; r <= maxRadius; r++) {
    for (let a = 0; a < 36; a++) {
      const point = {
        x: origin.x + Math.round(Math.cos(a * Math.PI / 18) * r),
        y: origin.y + Math.round(Math.sin(a * Math.PI / 18) * r),
      };
      if (dry(point) && !scenery.blocked(point.x, point.y, walkerRadius)) return point;
    }
  }
  return undefined;
}

export type CampWalkReport = {
  seed: string;
  camp: TileCoord;
  origin: WalkPoint;
  start?: WalkPoint;
  leftCamp: boolean;
  reachedShore: boolean;
  land: WalkPoint[];
  water: WalkPoint[];
};

function floodWalk(
  scenery: SceneryMap,
  start: WalkPoint,
  passable: (point: WalkPoint) => boolean,
  step: number,
  limit: number,
  origin: WalkPoint,
  stop?: (point: WalkPoint) => boolean,
): WalkPoint[] {
  const seen = new Set<string>([`${start.x},${start.y}`]);
  const qx = [start.x], qy = [start.y];
  const found: WalkPoint[] = [{ x: start.x, y: start.y }];
  if (stop?.(start)) return found;
  let qi = 0;
  const dirs = [[step, 0], [-step, 0], [0, step], [0, -step]] as const;
  while (qi < qx.length) {
    const px = qx[qi]!, py = qy[qi]!;
    qi++;
    for (const [dx, dy] of dirs) {
      const point = { x: px + dx, y: py + dy };
      if (Math.abs(point.x - origin.x) > limit || Math.abs(point.y - origin.y) > limit) continue;
      const key = `${point.x},${point.y}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (!passable(point)) continue;
      qx.push(point.x);
      qy.push(point.y);
      found.push(point);
      if (stop?.(point)) return found;
    }
  }
  return found;
}

/// Flood from a camp across land and swimmable water. Trunk bases stay solid
/// in both media. A coarse step is retried at 2 px when the camp looks sealed.
/// Pass `untilOpen` when the caller only needs camp-exit and shore flags.
export function auditCampWalk(
  seed: string,
  camp: TileCoord,
  biomeAt: (tx: number, ty: number) => string,
  walkerRadius = WALKER_RADIUS,
  spanTiles = 16,
  untilOpen = false,
): CampWalkReport {
  const scenery = createScenery(seed);
  const origin = {
    x: camp.x * WORLD_TILE_PX + WORLD_TILE_PX / 2,
    y: camp.y * WORLD_TILE_PX + WORLD_TILE_PX / 2,
  };
  const dry = (point: WalkPoint) =>
    biomeAt(Math.floor(point.x / WORLD_TILE_PX), Math.floor(point.y / WORLD_TILE_PX)) !== WATER_BIOME;
  const start = walkablePointNear(scenery, origin, dry, walkerRadius);
  if (!start) {
    return { seed, camp, origin, leftCamp: false, reachedShore: false, land: [], water: [] };
  }

  const tryStep = (step: number) => {
    const limit = spanTiles * WORLD_TILE_PX;
    let leftCamp = false;
    let reachedShore = false;
    const mark = (point: WalkPoint) => {
      if (!dry(point)) reachedShore = true;
      if (Math.max(Math.abs(point.x - origin.x), Math.abs(point.y - origin.y)) >= 4 * WORLD_TILE_PX) {
        leftCamp = true;
      }
      return untilOpen && leftCamp && reachedShore;
    };
    const all = floodWalk(
      scenery,
      start,
      point => !scenery.blocked(point.x, point.y, walkerRadius),
      step,
      limit,
      origin,
      untilOpen ? mark : undefined,
    );
    const land = all.filter(dry);
    const water = all.filter(point => !dry(point));
    if (!untilOpen) {
      reachedShore = water.length > 0;
      leftCamp = all.some(point =>
        Math.max(Math.abs(point.x - origin.x), Math.abs(point.y - origin.y)) >= 4 * WORLD_TILE_PX,
      );
    } else {
      mark(start);
      for (const point of all) mark(point);
    }
    return { land, water, leftCamp, reachedShore };
  };

  let result = tryStep(4);
  if (!result.leftCamp || !result.reachedShore) result = tryStep(2);
  return { seed, camp, origin, start, ...result };
}

export function canMeetFromCamp(
  report: CampWalkReport,
  target: WalkPoint,
  swimming: boolean,
  reach = 39,
): boolean {
  const pool = swimming ? report.water : report.land;
  return pool.some(point => Math.hypot(point.x - target.x, point.y - target.y) <= reach);
}

function hash(x: number, y: number, seed: number) {
  let n = Math.imul(x, 0x1f1f1f1f) ^ Math.imul(y, 0x739a2d97) ^ seed;
  n = Math.imul(n ^ n >>> 16, 0x7feb352d);
  n = Math.imul(n ^ n >>> 15, 0x846ca68b);
  return (n ^ n >>> 16) >>> 0;
}

function random(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (a: number) => a * a * (3 - 2 * a);

function noise(x: number, y: number, seed: number) {
  const i = Math.floor(x), j = Math.floor(y);
  const tx = smooth(x - i), ty = smooth(y - j);
  return mix(
    mix(hash(i, j, seed), hash(i + 1, j, seed), tx),
    mix(hash(i, j + 1, seed), hash(i + 1, j + 1, seed), tx),
    ty,
  ) / 0x80000000 - 1;
}

function nearStation(stations: TileCoord[], tx: number, ty: number) {
  return stations.some(station => Math.abs(station.x - tx) <= 1 && Math.abs(station.y - ty) <= 1);
}

function nearCamp(camps: TileCoord[], tx: number, ty: number) {
  return camps.some(camp =>
    Math.abs(camp.x - tx) <= CAMP_TRUNK_CLEARANCE && Math.abs(camp.y - ty) <= CAMP_TRUNK_CLEARANCE,
  );
}

/// The landscape consumes a tile RNG for grass and waves before it places a
/// prop. Skipping those draws keeps host collision on the painted trunks.
function skipGroundMarks(rng: () => number, seed: string, tx: number, ty: number, biomeId: string) {
  const sea = biomeId === WATER_BIOME && !bridgeAt(seed, tx, ty);
  for (let s = 0; s < (sea ? 9 : 17); s++) {
    const u = rng(), v = rng();
    rng();
    rng();
    if (sea) {
      if (s === 0 && rng() < .7) rng();
    } else if (trailDistance(seed, tx + u, ty + v) < .61 || (biomeId === DUNE && rng() < .55)) {
      rng();
    } else if (s >= 4) {
      rng();
      rng();
    }
  }
}

function placeProp(
  world: World,
  salt: number,
  stations: TileCoord[],
  camps: TileCoord[],
  tx: number,
  ty: number,
): DecorativeProp | undefined {
  const rng = random(hash(tx, ty, salt));
  const id = tileAt(world, tx, ty).primary;
  const biome = biomes[id] ?? meadow;
  skipGroundMarks(rng, world.seed, tx, ty, id);
  if (nearStation(stations, tx, ty)) return undefined;
  const u = tx + .12 + rng() * .76, v = ty + .12 + rng() * .76;
  const distance = trailDistance(world.seed, u, v);
  const grove = noise(u * .23, v * .23, salt + 4);
  const chance = rng();
  let kind: SceneryKind | undefined;
  if (id === WATER_BIOME) {
    if (distance > .76 && chance < .082 && grove > 0) kind = "lily";
  } else if (distance > .76) {
    if (chance < biome.trees * (1 + grove * 1.3)) {
      kind = rng() < biome.firs ? "fir" : "tree";
    } else if (rng() < biome.stone) {
      kind = id === "crystalline_cavern" || id === "near_vacuum_expanse" ? "crystal" : "stone";
    } else if (rng() < .15 + grove * .12) {
      kind = rng() > .52 ? "bush" : "fern";
    } else if (rng() < .14) {
      kind = rng() < .13 ? "caps" : "flowers";
    }
  }
  if (!kind) return undefined;
  if ((kind === "tree" || kind === "fir") && nearCamp(camps, tx, ty)) return undefined;
  const big = kind === "tree" || kind === "fir";
  const leaves = big || kind === "bush" || kind === "fern"
    ? biome.canopy[Math.floor(rng() * biome.canopy.length)]! : "fern";
  const variant = Math.floor(rng() * (kind === "flowers" ? 4 : 3));
  const scale = (big ? .75 : .6) + rng() * .52;
  return { kind, leaves, variant, x: u * WORLD_TILE_PX, y: v * WORLD_TILE_PX, scale };
}
