// Deterministic crossing decks for station trails. A bridge occupies deep
// water between two dry banks. Walkers on a deck stay dry.

import { assignBiome, createWorld, type World } from "./index";
import {
  WATER_BIOME,
  fieldStations,
  type TileCoord,
} from "./landmarks";

/// Longest water gap a single deck may span, in tiles.
export const MAX_BRIDGE_SPAN = 8;
const LOCAL_SHORE_RADIUS = 12;
const DIRS: ReadonlyArray<readonly [number, number]> = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
];

export type BridgeAxis = "ew" | "ns";

type Deck = { axis: BridgeAxis };
type BridgeMap = Map<string, Deck>;

const worlds = new Map<string, World>();
const decks = new Map<string, BridgeMap>();
const waterCache = new Map<string, Map<string, boolean>>();

function worldOf(seed: string): World {
  const hit = worlds.get(seed);
  if (hit) return hit;
  const world = createWorld(seed);
  if (worlds.size > 8) {
    worlds.clear();
    waterCache.clear();
  }
  worlds.set(seed, world);
  return world;
}

function tileKey(tile: TileCoord): string {
  return `${tile.x},${tile.y}`;
}

function cmpTile(a: TileCoord, b: TileCoord): number {
  return a.y - b.y || a.x - b.x;
}

function canonicalEnds(a: TileCoord, b: TileCoord): [TileCoord, TileCoord] {
  return cmpTile(a, b) <= 0 ? [a, b] : [b, a];
}

function chebyshev(a: TileCoord, b: TileCoord): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

function manhattan(a: TileCoord, b: TileCoord): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

function isWater(seed: string, tx: number, ty: number): boolean {
  let cache = waterCache.get(seed);
  if (!cache) {
    cache = new Map();
    waterCache.set(seed, cache);
  }
  const key = `${tx},${ty}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const world = worldOf(seed);
  if (world.memo.size > 24_000) world.memo.clear();
  const wet = assignBiome(world.noise(tx, ty)) === WATER_BIOME;
  if (cache.size > 40_000) cache.clear();
  cache.set(key, wet);
  return wet;
}

/// 4-connected tiles along the straight line from `a` to `b`, inclusive.
function lineTiles(a: TileCoord, b: TileCoord): TileCoord[] {
  const tiles: TileCoord[] = [{ x: a.x, y: a.y }];
  let x = a.x, y = a.y;
  const dx = Math.abs(b.x - a.x), dy = Math.abs(b.y - a.y);
  const sx = a.x < b.x ? 1 : -1, sy = a.y < b.y ? 1 : -1;
  let err = dx - dy;
  while (x !== b.x || y !== b.y) {
    const e2 = 2 * err;
    if (e2 > -dy) {
      err -= dy;
      x += sx;
    }
    if (e2 < dx) {
      err += dx;
      y += sy;
    }
    const last = tiles[tiles.length - 1]!;
    if (last.x !== x || last.y !== y) tiles.push({ x, y });
    if (last.x !== x && last.y !== y) {
      // Keep the walk 4-connected so a diagonal step still names a shore.
      tiles.splice(tiles.length - 1, 0, { x, y: last.y });
    }
  }
  return tiles;
}

function spanFrom(
  seed: string,
  shore: TileCoord,
  dx: number,
  dy: number,
): { tiles: TileCoord[]; land: TileCoord; axis: BridgeAxis } | undefined {
  if (isWater(seed, shore.x, shore.y)) return undefined;
  const tiles: TileCoord[] = [];
  for (let i = 1; i <= MAX_BRIDGE_SPAN; i++) {
    const next = { x: shore.x + dx * i, y: shore.y + dy * i };
    if (!isWater(seed, next.x, next.y)) {
      if (!tiles.length) return undefined;
      return { tiles, land: next, axis: dx !== 0 ? "ew" : "ns" };
    }
    tiles.push(next);
  }
  return undefined;
}

type Candidate = {
  tiles: TileCoord[];
  land: TileCoord;
  shore: TileCoord;
  axis: BridgeAxis;
  goalDist: number;
};

function better(a: Candidate, b: Candidate): boolean {
  if (a.tiles.length !== b.tiles.length) return a.tiles.length < b.tiles.length;
  if (a.goalDist !== b.goalDist) return a.goalDist < b.goalDist;
  const shore = cmpTile(a.shore, b.shore);
  if (shore !== 0) return shore < 0;
  return cmpTile(a.land, b.land) < 0;
}

function considerShore(
  seed: string,
  shore: TileCoord,
  to: TileCoord,
  best: Candidate | undefined,
): Candidate | undefined {
  if (isWater(seed, shore.x, shore.y)) return best;
  for (const [dx, dy] of DIRS) {
    const span = spanFrom(seed, shore, dx, dy);
    if (!span) continue;
    const candidate: Candidate = {
      tiles: span.tiles,
      land: span.land,
      shore,
      axis: span.axis,
      goalDist: manhattan(span.land, to),
    };
    if (!best || better(candidate, best)) best = candidate;
  }
  return best;
}

function localCrossing(seed: string, around: TileCoord, to: TileCoord): Candidate | undefined {
  let best: Candidate | undefined;
  for (let dy = -LOCAL_SHORE_RADIUS; dy <= LOCAL_SHORE_RADIUS; dy++) {
    for (let dx = -LOCAL_SHORE_RADIUS; dx <= LOCAL_SHORE_RADIUS; dx++) {
      best = considerShore(seed, { x: around.x + dx, y: around.y + dy }, to, best);
    }
  }
  return best;
}

function place(placed: BridgeMap, candidate: Candidate): void {
  for (const tile of candidate.tiles) {
    const key = tileKey(tile);
    if (!placed.has(key)) placed.set(key, { axis: candidate.axis });
  }
}

function connectPair(seed: string, from: TileCoord, to: TileCoord, placed: BridgeMap): void {
  let shore: TileCoord | undefined;
  let gapOpen = false;
  for (const tile of lineTiles(from, to)) {
    if (!isWater(seed, tile.x, tile.y)) {
      if (gapOpen && shore) {
        const best = considerShore(seed, shore, to, undefined)
          ?? localCrossing(seed, shore, to);
        if (best) place(placed, best);
      }
      shore = tile;
      gapOpen = false;
      continue;
    }
    gapOpen = true;
    if (shore) {
      const best = considerShore(seed, shore, to, undefined);
      if (best) {
        place(placed, best);
        gapOpen = false;
      }
    }
  }
  if (gapOpen && shore) {
    const best = considerShore(seed, shore, to, undefined) ?? localCrossing(seed, shore, to);
    if (best) place(placed, best);
  }
}

/// Same nearest-neighbour order the station trail network uses, so a
/// blocked MST or camp-station hop is the pair that receives a deck.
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

function trailPairs(seed: string): Array<[TileCoord, TileCoord]> {
  const stations = fieldStations(seed);
  const pairs: Array<[TileCoord, TileCoord]> = [];
  for (const entry of stations) pairs.push(canonicalEnds(entry.camp, entry.station));
  pairs.push(...stationMst(stations.map(entry => entry.station)));
  return pairs;
}

function buildDecks(seed: string): BridgeMap {
  const placed: BridgeMap = new Map();
  for (const [from, to] of trailPairs(seed)) connectPair(seed, from, to, placed);
  return placed;
}

function deckMap(seed: string): BridgeMap {
  const hit = decks.get(seed);
  if (hit) return hit;
  const built = buildDecks(seed);
  if (decks.size > 8) decks.clear();
  decks.set(seed, built);
  return built;
}

/// True when this deep-water tile carries a dry crossing deck.
export function bridgeAt(seed: string, tx: number, ty: number): boolean {
  return deckMap(seed).has(`${tx},${ty}`);
}

export function bridgeAxis(seed: string, tx: number, ty: number): BridgeAxis | undefined {
  return deckMap(seed).get(`${tx},${ty}`)?.axis;
}

export function bridgeTiles(seed: string): TileCoord[] {
  return [...deckMap(seed).keys()]
    .map(key => {
      const comma = key.indexOf(",");
      return { x: Number(key.slice(0, comma)), y: Number(key.slice(comma + 1)) };
    })
    .sort(cmpTile);
}

/// Dry land, or deep water with a bridge. Unbridged water is wet.
export function drySurfaceAt(seed: string, tx: number, ty: number): boolean {
  return !isWater(seed, tx, ty) || bridgeAt(seed, tx, ty);
}
