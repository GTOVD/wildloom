import { describe, expect, it } from "vitest";

import {
  MAX_BRIDGE_SPAN,
  WATER_BIOME,
  bridgeAt,
  bridgeAxis,
  bridgeTiles,
  createWorld,
  drySurfaceAt,
  fieldStations,
  isDeepWater,
  pathPassable,
  routeTrail,
  tileAt,
  trailNetwork,
  type TileCoord,
} from "../src/index";

const SEEDS = ["willow-reach", "jade", "orion", "neg-cache"] as const;
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;

function banksOf(seed: string, tile: TileCoord): TileCoord[] {
  const axis = bridgeAxis(seed, tile.x, tile.y);
  const dirs = axis === "ns" ? [[0, 1], [0, -1]] as const : [[1, 0], [-1, 0]] as const;
  const banks: TileCoord[] = [];
  for (const [dx, dy] of dirs) {
    let x = tile.x, y = tile.y;
    for (let i = 0; i < MAX_BRIDGE_SPAN + 1; i++) {
      x += dx;
      y += dy;
      if (!bridgeAt(seed, x, y)) {
        if (!isDeepWater(seed, x, y)) banks.push({ x, y });
        break;
      }
    }
  }
  return banks;
}

describe("bridges", () => {
  it("places deterministic decks only on deep water with dry banks", () => {
    for (const seed of SEEDS) {
      const tiles = bridgeTiles(seed);
      expect(tiles.length).toBeGreaterThan(0);
      expect(bridgeTiles(seed)).toEqual(tiles);
      const world = createWorld(seed);
      for (const tile of tiles) {
        expect(tileAt(world, tile.x, tile.y).primary).toBe(WATER_BIOME);
        expect(bridgeAt(seed, tile.x, tile.y)).toBe(true);
        expect(drySurfaceAt(seed, tile.x, tile.y)).toBe(true);
        expect(pathPassable(seed, tile.x, tile.y)).toBe(true);
        const banks = banksOf(seed, tile);
        expect(banks.length).toBe(2);
        for (const bank of banks) {
          expect(isDeepWater(seed, bank.x, bank.y)).toBe(false);
          expect(bridgeAt(seed, bank.x, bank.y)).toBe(false);
        }
      }
      expect(bridgeAt(seed, tiles[0]!.x, tiles[0]!.y)).toBe(
        bridgeAt(seed, tiles[0]!.x, tiles[0]!.y),
      );
    }
    expect(bridgeTiles("willow-reach")).not.toEqual(bridgeTiles("jade"));
  });

  it("lets some station trails cross deep water on a deck", () => {
    const seed = "willow-reach";
    const stations = fieldStations(seed);
    const crossed = routeTrail(seed, stations[0]!.station, stations[1]!.station);
    expect(crossed.reached).toBe(true);
    const decks = crossed.tiles.filter(tile => bridgeAt(seed, tile.x, tile.y));
    expect(decks.length).toBeGreaterThan(0);
    for (const segment of trailNetwork(seed).segments) {
      for (const tile of segment.tiles) {
        if (isDeepWater(seed, tile.x, tile.y)) expect(bridgeAt(seed, tile.x, tile.y)).toBe(true);
      }
    }
  });

  it("samples negative coordinates, cold cache and two worlds", () => {
    const seed = "willow-reach";
    const tiles = bridgeTiles(seed);
    expect(tiles.some(tile => tile.x < 0 || tile.y < 0)).toBe(true);
    const warm = tiles.map(tile => `${tile.x},${tile.y}`);
    tileAt(createWorld(seed), -12, -8);
    expect(bridgeTiles(seed).map(tile => `${tile.x},${tile.y}`)).toEqual(warm);
    expect(bridgeTiles("jade")).not.toEqual(tiles);
    const deck = tiles.find(tile => tile.x < 0 || tile.y < 0)!;
    expect(bridgeAt(seed, deck.x, deck.y)).toBe(true);
    expect(drySurfaceAt(seed, deck.x, deck.y)).toBe(true);
  });

  it("keeps unbridged water wet and impassable for trails", () => {
    const seed = "willow-reach";
    const world = createWorld(seed);
    const camp = fieldStations(seed)[0]!.camp;
    let wet: TileCoord | undefined;
    for (let r = 1; r <= 12 && !wet; r++) {
      for (const [dx, dy] of DIRS) {
        const tile = { x: camp.x + dx * r, y: camp.y + dy * r };
        if (tileAt(world, tile.x, tile.y).primary === WATER_BIOME && !bridgeAt(seed, tile.x, tile.y)) {
          wet = tile;
          break;
        }
      }
    }
    expect(wet).toBeDefined();
    expect(drySurfaceAt(seed, wet!.x, wet!.y)).toBe(false);
    expect(pathPassable(seed, wet!.x, wet!.y)).toBe(false);
  });
});
