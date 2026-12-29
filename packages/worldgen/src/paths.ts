// Station trails meet at a shared region-edge tile so adjoining regions
// can be generated in either order. Deep water is impassable unless a
// bridge occupies that tile. Missing bridges still stop the trail at
// the shore.

import { createWorld, hashSeed, tileAt, type World } from "./index";
import { bridgeAt, drySurfaceAt } from "./bridges";
import {
  WATER_BIOME,
  fieldStations,
  type TileCoord,
} from "./landmarks";

export { bridgeAt };

/// Path regions match streamed chunks so a region edge is a chunk edge.
/// Literal 16 avoids a cycle with index.ts re-exporting this module.
export const PATH_REGION_TILES = 16;

export type PathRegion = { rx: number; ry: number };

export type SharedEdge = {
  a: PathRegion;
  b: PathRegion;
  /// Dry (or bridged) crossing tile on the canonical edge, if one exists.
  point: TileCoord | undefined;
};

export type TrailSegment = {
  from: TileCoord;
  to: TileCoord;
  tiles: TileCoord[];
  /// False when deep water blocked the route and the trail stopped at shore.
  reached: boolean;
};

export type RegionTrails = {
  rx: number;
  ry: number;
  edges: SharedEdge[];
  tiles: TileCoord[];
};

export type TrailNetwork = {
  seed: string;
  segments: TrailSegment[];
  tiles: TileCoord[];
};

const DIRS: ReadonlyArray<readonly [number, number]> = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
];

const worlds = new Map<string, World>();
const networks = new Map<string, TrailNetwork>();
const trailKeys = new Map<string, Set<string>>();

function worldOf(seed: string): World {
  const hit = worlds.get(seed);
  if (hit) return hit;
  const world = createWorld(seed);
  if (worlds.size > 8) {
    worlds.clear();
    passableCache.clear();
  }
  worlds.set(seed, world);
  return world;
}

function tileKey(tile: TileCoord): string {
  return `${tile.x},${tile.y}`;
}

function wrap(n: number, span: number): number {
  return ((n % span) + span) % span;
}

function cmpRegion(a: PathRegion, b: PathRegion): number {
  return a.rx - b.rx || a.ry - b.ry;
}

function cmpTile(a: TileCoord, b: TileCoord): number {
  return a.y - b.y || a.x - b.x;
}

function sameRegion(a: PathRegion, b: PathRegion): boolean {
  return a.rx === b.rx && a.ry === b.ry;
}

function canonicalRegions(a: PathRegion, b: PathRegion): [PathRegion, PathRegion] {
  return cmpRegion(a, b) <= 0 ? [a, b] : [b, a];
}

function adjoining(a: PathRegion, b: PathRegion): boolean {
  return Math.abs(a.rx - b.rx) + Math.abs(a.ry - b.ry) === 1;
}

function manhattan(a: TileCoord, b: TileCoord): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

function chebyshev(a: TileCoord, b: TileCoord): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

/// Convert a world tile to its path region. Works west and north of zero.
export function pathRegionOf(tx: number, ty: number): PathRegion {
  return {
    rx: Math.floor(tx / PATH_REGION_TILES),
    ry: Math.floor(ty / PATH_REGION_TILES),
  };
}

export function isDeepWater(seed: string, tx: number, ty: number): boolean {
  const world = worldOf(seed);
  if (world.memo.size > 24_000) world.memo.clear();
  return tileAt(world, tx, ty).primary === WATER_BIOME;
}

const passableCache = new Map<string, Map<string, boolean>>();

/// Trails may occupy dry land, or deep water only when a bridge is present.
export function pathPassable(seed: string, tx: number, ty: number): boolean {
  let cache = passableCache.get(seed);
  if (!cache) {
    cache = new Map();
    passableCache.set(seed, cache);
  }
  const key = `${tx},${ty}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const ok = drySurfaceAt(seed, tx, ty);
  cache.set(key, ok);
  return ok;
}

function edgeCandidates(lo: PathRegion, hi: PathRegion): TileCoord[] {
  const tiles: TileCoord[] = [];
  if (hi.rx === lo.rx + 1 && hi.ry === lo.ry) {
    const x = (lo.rx + 1) * PATH_REGION_TILES - 1;
    const y0 = lo.ry * PATH_REGION_TILES;
    for (let i = 0; i < PATH_REGION_TILES; i++) tiles.push({ x, y: y0 + i });
    return tiles;
  }
  const y = (lo.ry + 1) * PATH_REGION_TILES - 1;
  const x0 = lo.rx * PATH_REGION_TILES;
  for (let i = 0; i < PATH_REGION_TILES; i++) tiles.push({ x: x0 + i, y });
  return tiles;
}

/// Shared crossing for two adjoining regions. The pair is ordered before
/// hashing, so `sharedEdgePoint(seed, A, B)` equals `sharedEdgePoint(seed, B, A)`.
/// The tile sits on the lower region's far edge. Scan starts at `hash % R`
/// and walks forward, wrapping, to the first passable tile.
export function sharedEdgePoint(
  seed: string,
  a: PathRegion,
  b: PathRegion,
): TileCoord | undefined {
  if (!adjoining(a, b)) return undefined;
  const [lo, hi] = canonicalRegions(a, b);
  const tiles = edgeCandidates(lo, hi);
  const hash = hashSeed(`${seed}::path-edge::${lo.rx},${lo.ry}::${hi.rx},${hi.ry}`);
  const start = hash % PATH_REGION_TILES;
  for (let i = 0; i < tiles.length; i++) {
    const tile = tiles[wrap(start + i, tiles.length)]!;
    if (pathPassable(seed, tile.x, tile.y)) return tile;
  }
  return undefined;
}

function neighborsOf(region: PathRegion): PathRegion[] {
  return [
    { rx: region.rx + 1, ry: region.ry },
    { rx: region.rx - 1, ry: region.ry },
    { rx: region.rx, ry: region.ry + 1 },
    { rx: region.rx, ry: region.ry - 1 },
  ];
}

type SearchBox = { minX: number; maxX: number; minY: number; maxY: number };

function boxAround(a: TileCoord, b: TileCoord, pad: number): SearchBox {
  return {
    minX: Math.min(a.x, b.x) - pad,
    maxX: Math.max(a.x, b.x) + pad,
    minY: Math.min(a.y, b.y) - pad,
    maxY: Math.max(a.y, b.y) + pad,
  };
}

function inBox(tile: TileCoord, box: SearchBox): boolean {
  return tile.x >= box.minX && tile.x <= box.maxX && tile.y >= box.minY && tile.y <= box.maxY;
}

/// 4-connected BFS on passable tiles. Uniform step cost makes this a shortest
/// dry route. If the goal is unreachable, the same search stops at the
/// reachable tile closest to the goal.
function bfsHop(
  seed: string,
  start: TileCoord,
  goal: TileCoord,
  box: SearchBox,
): { tiles: TileCoord[]; reached: boolean } {
  if (!pathPassable(seed, start.x, start.y)) return { tiles: [], reached: false };
  if (start.x === goal.x && start.y === goal.y) {
    return { tiles: [{ x: start.x, y: start.y }], reached: true };
  }

  const w = box.maxX - box.minX + 1;
  const h = box.maxY - box.minY + 1;
  const seen = new Uint8Array(w * h);
  const came = new Int32Array(w * h);
  came.fill(-1);
  const pass = new Int8Array(w * h);
  const indexOf = (x: number, y: number) => (y - box.minY) * w + (x - box.minX);
  const passableAt = (x: number, y: number) => {
    if (x < box.minX || x > box.maxX || y < box.minY || y > box.maxY) return false;
    const i = indexOf(x, y);
    if (pass[i] === 0) pass[i] = pathPassable(seed, x, y) ? 1 : -1;
    return pass[i] === 1;
  };
  if (!inBox(start, box) || !passableAt(start.x, start.y)) return { tiles: [], reached: false };

  const qx = new Int32Array(w * h);
  const qy = new Int32Array(w * h);
  let head = 0, tail = 0;
  qx[tail] = start.x;
  qy[tail] = start.y;
  tail++;
  seen[indexOf(start.x, start.y)] = 1;
  let best = { x: start.x, y: start.y };
  let bestDist = manhattan(start, goal);
  let found = false;
  while (head < tail) {
    const x = qx[head]!, y = qy[head]!;
    head++;
    if (x === goal.x && y === goal.y) {
      found = true;
      best = { x, y };
      break;
    }
    const dist = manhattan({ x, y }, goal);
    if (
      dist < bestDist
      || (dist === bestDist && (x < best.x || (x === best.x && y < best.y)))
    ) {
      best = { x, y };
      bestDist = dist;
    }
    for (const [dx, dy] of DIRS) {
      const nx = x + dx, ny = y + dy;
      if (!passableAt(nx, ny)) continue;
      const i = indexOf(nx, ny);
      if (seen[i]) continue;
      seen[i] = 1;
      came[i] = indexOf(x, y);
      qx[tail] = nx;
      qy[tail] = ny;
      tail++;
    }
  }
  const end = found ? goal : best;
  const tiles: TileCoord[] = [{ x: end.x, y: end.y }];
  let i = indexOf(end.x, end.y);
  const startIndex = indexOf(start.x, start.y);
  while (i !== startIndex) {
    const prev = came[i]!;
    if (prev < 0) break;
    const px = box.minX + (prev % w);
    const py = box.minY + Math.floor(prev / w);
    tiles.push({ x: px, y: py });
    i = prev;
  }
  tiles.reverse();
  return { tiles, reached: found };
}

function routeHop(seed: string, start: TileCoord, goal: TileCoord): { tiles: TileCoord[]; reached: boolean } {
  const pads = [PATH_REGION_TILES * 4];
  let last = { tiles: [] as TileCoord[], reached: false };
  for (const pad of pads) {
    last = bfsHop(seed, start, goal, boxAround(start, goal, pad));
    if (last.reached) return last;
  }
  return last;
}

function regionChain(from: PathRegion, to: PathRegion): PathRegion[] {
  const chain = [{ rx: from.rx, ry: from.ry }];
  let cur = { rx: from.rx, ry: from.ry };
  while (!sameRegion(cur, to)) {
    if (cur.rx !== to.rx) cur = { rx: cur.rx + Math.sign(to.rx - cur.rx), ry: cur.ry };
    else cur = { rx: cur.rx, ry: cur.ry + Math.sign(to.ry - cur.ry) };
    chain.push(cur);
  }
  return chain;
}

function canonicalEnds(a: TileCoord, b: TileCoord): [TileCoord, TileCoord] {
  return cmpTile(a, b) <= 0 ? [a, b] : [b, a];
}

/// Dry trail from `from` to `to`. Region crossings use the shared edge
/// point. If water blocks a hop, the returned tiles stop at the shore.
export function routeTrail(seed: string, from: TileCoord, to: TileCoord): TrailSegment {
  const [start, goal] = canonicalEnds(from, to);
  const tiles: TileCoord[] = [];
  const pushTiles = (hop: TileCoord[]) => {
    for (const tile of hop) {
      const last = tiles[tiles.length - 1];
      if (last && last.x === tile.x && last.y === tile.y) continue;
      tiles.push(tile);
    }
  };

  const startRegion = pathRegionOf(start.x, start.y);
  const goalRegion = pathRegionOf(goal.x, goal.y);
  if (sameRegion(startRegion, goalRegion)) {
    const hop = routeHop(seed, start, goal);
    return { from: start, to: goal, tiles: hop.tiles, reached: hop.reached };
  }

  const chain = regionChain(startRegion, goalRegion);
  let cursor = start;
  pushTiles([start]);
  for (let i = 0; i < chain.length - 1; i++) {
    const edge = sharedEdgePoint(seed, chain[i]!, chain[i + 1]!);
    if (!edge) {
      const shore = routeHop(seed, cursor, goal);
      pushTiles(shore.tiles);
      return { from: start, to: goal, tiles, reached: false };
    }
    const hop = routeHop(seed, cursor, edge);
    pushTiles(hop.tiles);
    if (!hop.reached) return { from: start, to: goal, tiles, reached: false };
    cursor = edge;
  }
  const last = routeHop(seed, cursor, goal);
  pushTiles(last.tiles);
  return { from: start, to: goal, tiles, reached: last.reached };
}

function stationMst(stations: TileCoord[]): Array<[TileCoord, TileCoord]> {
  if (stations.length < 2) return [];
  const used = new Set<number>([0]);
  const edges: Array<[TileCoord, TileCoord]> = [];
  while (used.size < stations.length) {
    let best: { i: number; j: number; d: number } | undefined;
    for (const i of used) {
      for (let j = 0; j < stations.length; j++) {
        if (used.has(j)) continue;
        const d = chebyshev(stations[i]!, stations[j]!);
        if (
          !best
          || d < best.d
          || (d === best.d && (i < best.i || (i === best.i && j < best.j)))
        ) {
          best = { i, j, d };
        }
      }
    }
    if (!best) break;
    used.add(best.j);
    edges.push(canonicalEnds(stations[best.i]!, stations[best.j]!));
  }
  return edges;
}

function buildNetwork(seed: string): TrailNetwork {
  const stations = fieldStations(seed);
  const segments: TrailSegment[] = [];
  for (const entry of stations) {
    segments.push(routeTrail(seed, entry.camp, entry.station));
  }
  const points = stations.map(entry => entry.station);
  for (const [a, b] of stationMst(points)) {
    segments.push(routeTrail(seed, a, b));
  }
  const seen = new Set<string>();
  const tiles: TileCoord[] = [];
  for (const segment of segments) {
    for (const tile of segment.tiles) {
      const key = tileKey(tile);
      if (seen.has(key)) continue;
      seen.add(key);
      tiles.push(tile);
    }
  }
  tiles.sort(cmpTile);
  return { seed, segments, tiles };
}

export function trailNetwork(seed: string): TrailNetwork {
  const hit = networks.get(seed);
  if (hit) return hit;
  const network = buildNetwork(seed);
  if (networks.size > 8) {
    networks.clear();
    trailKeys.clear();
    passableCache.clear();
  }
  networks.set(seed, network);
  return network;
}

function trailSet(seed: string): Set<string> {
  const hit = trailKeys.get(seed);
  if (hit) return hit;
  const set = new Set<string>();
  for (const tile of trailNetwork(seed).tiles) set.add(tileKey(tile));
  trailKeys.set(seed, set);
  return set;
}

export function trailTiles(seed: string): TileCoord[] {
  return trailNetwork(seed).tiles;
}

export function isTrailTile(seed: string, tx: number, ty: number): boolean {
  return trailSet(seed).has(`${tx},${ty}`);
}

/// Tile-space distance to the nearest C05 trail centre. Trail tiles already
/// stay off deep water unless a bridge occupies that tile.
export function trailDistance(seed: string, x: number, y: number): number {
  const tiles = trailSet(seed);
  if (tiles.size === 0) return 4;
  const ix = Math.floor(x), iy = Math.floor(y);
  let best = 4;
  for (let ty = iy - 3; ty <= iy + 3; ty++) {
    for (let tx = ix - 3; tx <= ix + 3; tx++) {
      if (!tiles.has(`${tx},${ty}`)) continue;
      const d = Math.hypot(x - (tx + 0.5), y - (ty + 0.5));
      if (d < best) best = d;
    }
  }
  return best;
}

/// Trails clipped to one region, plus the shared edge points of its four
/// neighbours. The result does not depend on which neighbour was generated
/// first.
export function trailsForRegion(seed: string, rx: number, ry: number): RegionTrails {
  const region = { rx, ry };
  const edges = neighborsOf(region)
    .sort(cmpRegion)
    .map(neighbor => ({
      a: canonicalRegions(region, neighbor)[0],
      b: canonicalRegions(region, neighbor)[1],
      point: sharedEdgePoint(seed, region, neighbor),
    }));
  const tiles = trailNetwork(seed).tiles.filter(tile => {
    const at = pathRegionOf(tile.x, tile.y);
    return at.rx === rx && at.ry === ry;
  });
  return { rx, ry, edges, tiles };
}
