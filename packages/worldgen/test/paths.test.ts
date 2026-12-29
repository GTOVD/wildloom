import { describe, expect, it } from "vitest";

import {
  CHUNK_SIZE,
  PATH_REGION_TILES,
  WATER_BIOME,
  bridgeAt,
  createWorld,
  fieldStations,
  isTrailTile,
  pathPassable,
  pathRegionOf,
  routeTrail,
  sharedEdgePoint,
  tileAt,
  trailDistance,
  trailNetwork,
  trailTiles,
  trailsForRegion,
  type PathRegion,
  type TileCoord,
} from "../src/index";

const SEEDS = ["willow-reach", "jade", "orion", "alpha", "neg-cache"] as const;

function keyOf(tile: TileCoord): string {
  return `${tile.x},${tile.y}`;
}

function regionKey(region: PathRegion): string {
  return `${region.rx},${region.ry}`;
}

function sortTiles(tiles: TileCoord[]): TileCoord[] {
  return [...tiles].sort((a, b) => a.y - b.y || a.x - b.x);
}

function generateRegions(seed: string, regions: PathRegion[]) {
  const tiles = new Map<string, TileCoord>();
  const edges = new Map<string, string>();
  for (const region of regions) {
    const generated = trailsForRegion(seed, region.rx, region.ry);
    for (const tile of generated.tiles) tiles.set(keyOf(tile), tile);
    for (const edge of generated.edges) {
      const id = `${regionKey(edge.a)}|${regionKey(edge.b)}`;
      edges.set(id, edge.point ? keyOf(edge.point) : "none");
    }
  }
  return {
    tiles: sortTiles([...tiles.values()]).map(keyOf),
    edges: [...edges.entries()].sort((a, b) => a[0].localeCompare(b[0])),
  };
}

function dryReachable(seed: string, from: TileCoord, to: TileCoord, pad: number): boolean {
  const world = createWorld(seed);
  const minX = Math.min(from.x, to.x) - pad;
  const maxX = Math.max(from.x, to.x) + pad;
  const minY = Math.min(from.y, to.y) - pad;
  const maxY = Math.max(from.y, to.y) + pad;
  const queue = [from];
  const seen = new Set([keyOf(from)]);
  let head = 0;
  while (head < queue.length) {
    const node = queue[head++]!;
    if (node.x === to.x && node.y === to.y) return true;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const next = { x: node.x + dx, y: node.y + dy };
      const key = keyOf(next);
      if (seen.has(key)) continue;
      if (next.x < minX || next.x > maxX || next.y < minY || next.y > maxY) continue;
      seen.add(key);
      if (tileAt(world, next.x, next.y).primary === WATER_BIOME && !bridgeAt(seed, next.x, next.y)) continue;
      queue.push(next);
    }
  }
  return false;
}

describe("path coherence", () => {
  it("picks a shared edge point that ignores region argument order", () => {
    for (const seed of SEEDS) {
      const pairs: Array<[PathRegion, PathRegion]> = [
        [{ rx: 0, ry: 0 }, { rx: 1, ry: 0 }],
        [{ rx: -1, ry: 0 }, { rx: 0, ry: 0 }],
        [{ rx: -2, ry: -3 }, { rx: -2, ry: -2 }],
        [{ rx: 3, ry: -1 }, { rx: 3, ry: 0 }],
      ];
      for (const [a, b] of pairs) {
        const ab = sharedEdgePoint(seed, a, b);
        const ba = sharedEdgePoint(seed, b, a);
        expect(ba).toEqual(ab);
        if (!ab) continue;
        expect(pathPassable(seed, ab.x, ab.y)).toBe(true);
        const west = Math.min(a.rx, b.rx);
        const south = Math.min(a.ry, b.ry);
        if (a.rx !== b.rx) {
          expect(ab.x).toBe((west + 1) * PATH_REGION_TILES - 1);
          expect(ab.y).toBeGreaterThanOrEqual(a.ry * PATH_REGION_TILES);
          expect(ab.y).toBeLessThan((a.ry + 1) * PATH_REGION_TILES);
        } else {
          expect(ab.y).toBe((south + 1) * PATH_REGION_TILES - 1);
          expect(ab.x).toBeGreaterThanOrEqual(a.rx * PATH_REGION_TILES);
          expect(ab.x).toBeLessThan((a.rx + 1) * PATH_REGION_TILES);
        }
      }
    }
  });

  it("matches adjoining regions generated in either order", () => {
    for (const seed of SEEDS) {
      const stations = fieldStations(seed);
      const origin = pathRegionOf(stations[0]!.station.x, stations[0]!.station.y);
      const east = { rx: origin.rx + 1, ry: origin.ry };
      const north = { rx: origin.rx, ry: origin.ry - 1 };
      const forward = generateRegions(seed, [origin, east, north]);
      const reverse = generateRegions(seed, [north, east, origin]);
      expect(reverse).toEqual(forward);

      const left = trailsForRegion(seed, origin.rx, origin.ry);
      const right = trailsForRegion(seed, east.rx, east.ry);
      const shared = sharedEdgePoint(seed, origin, east);
      const leftEdge = left.edges.find(edge => edge.b.rx === Math.max(origin.rx, east.rx) && edge.a.ry === origin.ry);
      const rightEdge = right.edges.find(edge => edge.b.rx === Math.max(origin.rx, east.rx) && edge.a.ry === origin.ry);
      expect(leftEdge?.point).toEqual(shared);
      expect(rightEdge?.point).toEqual(shared);
    }
  });

  it("never places a trail tile on deep water without a bridge", () => {
    for (const seed of SEEDS) {
      const world = createWorld(seed);
      const tiles = trailTiles(seed);
      expect(tiles.length).toBeGreaterThan(0);
      for (const tile of tiles) {
        const water = tileAt(world, tile.x, tile.y).primary === WATER_BIOME;
        if (water) expect(bridgeAt(seed, tile.x, tile.y)).toBe(true);
        else expect(pathPassable(seed, tile.x, tile.y)).toBe(true);
      }
      for (const segment of trailNetwork(seed).segments) {
        for (const tile of segment.tiles) {
          expect(pathPassable(seed, tile.x, tile.y)).toBe(true);
        }
      }
    }
  });

  it("connects stations on dry land and otherwise stops at shore", () => {
    const seed = "jade";
    const stations = fieldStations(seed);
    const a = stations[0]!.station;
    const b = stations[1]!.station;
    expect(dryReachable(seed, a, b, 80)).toBe(true);
    const joined = routeTrail(seed, a, b);
    expect(joined.reached).toBe(true);
    expect(joined.tiles[0]).toEqual(joined.from);
    expect(joined.tiles[joined.tiles.length - 1]).toEqual(joined.to);
    expect(isTrailTile(seed, a.x, a.y)).toBe(true);
    expect(isTrailTile(seed, b.x, b.y)).toBe(true);

    const bridgedSeed = "willow-reach";
    const bridged = fieldStations(bridgedSeed);
    const from = bridged[0]!.station;
    const to = bridged[1]!.station;
    expect(dryReachable(bridgedSeed, from, to, 80)).toBe(true);
    const crossed = routeTrail(bridgedSeed, from, to);
    expect(crossed.reached).toBe(true);
    expect(crossed.tiles.some(tile => bridgeAt(bridgedSeed, tile.x, tile.y))).toBe(true);
    expect(crossed.tiles[0]).toEqual(crossed.from);
    expect(crossed.tiles[crossed.tiles.length - 1]).toEqual(crossed.to);
  });

  it("routes a crossing trail through the shared region-edge point", () => {
    const seed = "jade";
    const stations = fieldStations(seed);
    const segment = routeTrail(seed, stations[0]!.station, stations[1]!.station);
    expect(segment.reached).toBe(true);
    const crossings: TileCoord[] = [];
    for (let i = 1; i < segment.tiles.length; i++) {
      const prev = segment.tiles[i - 1]!;
      const tile = segment.tiles[i]!;
      const a = pathRegionOf(prev.x, prev.y);
      const b = pathRegionOf(tile.x, tile.y);
      if (a.rx === b.rx && a.ry === b.ry) continue;
      const point = sharedEdgePoint(seed, a, b);
      expect(point).toBeDefined();
      const hit = segment.tiles.some(step => step.x === point!.x && step.y === point!.y);
      expect(hit).toBe(true);
      crossings.push(point!);
    }
    expect(crossings.length).toBeGreaterThan(0);
  });

  it("samples negative coordinates, tile boundaries, cold cache and two worlds", () => {
    const seed = "willow-reach";
    expect(PATH_REGION_TILES).toBe(CHUNK_SIZE);
    expect(pathRegionOf(-1, -1)).toEqual({ rx: -1, ry: -1 });
    expect(pathRegionOf(-16, -16)).toEqual({ rx: -1, ry: -1 });
    expect(pathRegionOf(-17, 0)).toEqual({ rx: -2, ry: 0 });
    expect(pathRegionOf(0, 0)).toEqual({ rx: 0, ry: 0 });
    expect(pathRegionOf(PATH_REGION_TILES - 1, 0).rx).toBe(0);
    expect(pathRegionOf(PATH_REGION_TILES, 0).rx).toBe(1);

    const stations = fieldStations(seed);
    expect(stations.some(entry => entry.station.x < 0 || entry.station.y < 0)).toBe(true);

    const warm = trailTiles(seed);
    tileAt(createWorld(seed), 12, -8);
    trailsForRegion(seed, -1, 0);
    const cold = trailTiles(seed);
    expect(cold).toEqual(warm);

    const other = trailTiles("jade");
    expect(other).not.toEqual(warm);
    expect(sharedEdgePoint(seed, { rx: -1, ry: 0 }, { rx: 0, ry: 0 })).toEqual(
      sharedEdgePoint(seed, { rx: 0, ry: 0 }, { rx: -1, ry: 0 }),
    );
  });

  it("measures a short distance on trail centres and stays off deep water", () => {
    for (const seed of SEEDS) {
      const tiles = trailTiles(seed);
      expect(tiles.length).toBeGreaterThan(0);
      const tile = tiles[0]!;
      expect(isTrailTile(seed, tile.x, tile.y)).toBe(true);
      expect(trailDistance(seed, tile.x + 0.5, tile.y + 0.5)).toBeLessThan(0.01);
      expect(pathPassable(seed, tile.x, tile.y)).toBe(true);
      let offTrail = false;
      for (let dy = -12; dy <= 12 && !offTrail; dy++) {
        for (let dx = -12; dx <= 12; dx++) {
          const x = tile.x + dx, y = tile.y + dy;
          if (isTrailTile(seed, x, y)) continue;
          if (trailDistance(seed, x + 0.5, y + 0.5) > 0.84) {
            offTrail = true;
            break;
          }
        }
      }
      expect(offTrail).toBe(true);
    }
  });
});
