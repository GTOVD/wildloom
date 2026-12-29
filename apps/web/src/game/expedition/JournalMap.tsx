"use client";

import { useMemo } from "react";
import { WATER } from "@wildloom/protocol";
import {
  WORLD_TILE_PX,
  createWorld,
  fieldStations,
  bridgeAt,
  isTrailTile,
  pathPassable,
  tileAt,
  type TileCoord,
} from "@wildloom/worldgen";

/** Shared host/client tile: floor(world px / 16), including west and north of zero. */
export function worldToTile(x: number, y: number): TileCoord {
  return { x: Math.floor(x / WORLD_TILE_PX), y: Math.floor(y / WORLD_TILE_PX) };
}

export function tileKey(tile: TileCoord): string {
  return `${tile.x},${tile.y}`;
}

const WINDOW = 6;
const MAX_SPAN = 15;
const NEAR_STATION = WINDOW + 4;
const NEAR_TRAIL = WINDOW + 2;

type Cell = {
  x: number;
  y: number;
  water: boolean;
  bridge: boolean;
  explored: boolean;
  here: boolean;
  station: boolean;
  stationEdge: boolean;
  trail: boolean;
};

function chebyshev(a: TileCoord, b: TileCoord): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

function nearestStation(seed: string, here: TileCoord): TileCoord {
  const stations = fieldStations(seed);
  let best = stations[0]?.station ?? here;
  let bestD = Infinity;
  for (const entry of stations) {
    const d = Math.hypot(entry.station.x - here.x, entry.station.y - here.y);
    if (d < bestD) {
      bestD = d;
      best = entry.station;
    }
  }
  return best;
}

function parseTile(key: string): TileCoord | undefined {
  const comma = key.indexOf(",");
  if (comma < 1) return;
  const x = Number(key.slice(0, comma));
  const y = Number(key.slice(comma + 1));
  if (!Number.isInteger(x) || !Number.isInteger(y)) return;
  return { x, y };
}

function clampSpan(here: TileCoord, min: number, max: number): [number, number] {
  if (max - min + 1 <= MAX_SPAN) return [min, max];
  const half = Math.floor((MAX_SPAN - 1) / 2);
  return [here.x - half, here.x + half];
}

function buildView(seed: string, here: TileCoord, explored: ReadonlySet<string>) {
  const world = createWorld(seed);
  const station = nearestStation(seed, here);
  let minX = here.x - WINDOW, maxX = here.x + WINDOW;
  let minY = here.y - WINDOW, maxY = here.y + WINDOW;
  const include = (tile: TileCoord) => {
    minX = Math.min(minX, tile.x);
    maxX = Math.max(maxX, tile.x);
    minY = Math.min(minY, tile.y);
    maxY = Math.max(maxY, tile.y);
  };
  for (const key of explored) {
    const tile = parseTile(key);
    if (tile && chebyshev(tile, here) <= NEAR_TRAIL) include(tile);
  }
  if (chebyshev(station, here) <= NEAR_STATION) include(station);
  [minX, maxX] = clampSpan(here, minX, maxX);
  const yHalf = Math.floor((MAX_SPAN - 1) / 2);
  if (maxY - minY + 1 > MAX_SPAN) {
    minY = here.y - yHalf;
    maxY = here.y + yHalf;
  }
  const stationInView = station.x >= minX && station.x <= maxX && station.y >= minY && station.y <= maxY;
  const edge = {
    x: Math.min(maxX, Math.max(minX, station.x)),
    y: Math.min(maxY, Math.max(minY, station.y)),
  };
  const cells: Cell[] = [];
  // North is smaller world y, matching ArrowUp / W, so the first row is north.
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const water = tileAt(world, x, y).primary === WATER;
      const bridge = water && bridgeAt(seed, x, y);
      cells.push({
        x, y, water, bridge,
        explored: explored.has(tileKey({ x, y })),
        here: x === here.x && y === here.y,
        station: stationInView && x === station.x && y === station.y,
        stationEdge: !stationInView && x === edge.x && y === edge.y,
        trail: isTrailTile(seed, x, y) && pathPassable(seed, x, y),
      });
    }
  }
  return {
    minX, maxX, minY, maxY,
    cols: maxX - minX + 1,
    rows: maxY - minY + 1,
    cells, station, stationInView,
    distance: Math.hypot(station.x - here.x, station.y - here.y),
  };
}

export function JournalMap({ seed, x, y, explored }: {
  seed: string;
  x: number;
  y: number;
  explored: ReadonlySet<string>;
}) {
  const here = worldToTile(x, y);
  const view = useMemo(
    () => buildView(seed, here, explored),
    [seed, here.x, here.y, explored],
  );
  const stationHint = view.stationInView
    ? `Nearest field station at tile (${view.station.x}, ${view.station.y}).`
    : `Nearest field station is ${view.distance.toFixed(1)} tiles away at (${view.station.x}, ${view.station.y}); the gold edge mark points toward it.`;
  return <section className="journal-map" aria-label="Local journal map">
    <h3>Local map</h3>
    <p className="compass" aria-hidden>N</p>
    <div
      className="grid"
      role="img"
      aria-label={`North-up map around tile (${here.x}, ${here.y}). ${stationHint}`}
      style={{
        gridTemplateColumns: `repeat(${view.cols}, minmax(0, 1fr))`,
        gridTemplateRows: `repeat(${view.rows}, minmax(0, 1fr))`,
        aspectRatio: `${view.cols} / ${view.rows}`,
      }}
    >
      {view.cells.map(cell => {
        const kind = [
          "cell",
          cell.bridge ? "bridge" : cell.water ? "water" : "land",
          cell.explored ? "explored" : "",
          cell.here ? "here" : "",
          cell.station ? "station" : "",
          cell.stationEdge ? "station-edge" : "",
          cell.trail ? "trail" : "",
        ].filter(Boolean).join(" ");
        const label = [
          `tile ${cell.x}, ${cell.y}`,
          cell.bridge ? "bridge" : cell.water ? "water" : "land",
          cell.explored ? "explored" : "unexplored",
          cell.here ? "you" : "",
          cell.station ? "field station" : "",
          cell.stationEdge ? "toward field station" : "",
          cell.trail ? "trail" : "",
        ].filter(Boolean).join(", ");
        return <span key={`${cell.x},${cell.y}`} className={kind} title={label}>
          {cell.here && <i className="you"/>}
          {(cell.station || cell.stationEdge) && <i className="mark"/>}
        </span>;
      })}
    </div>
    <p className="coords">
      You ({here.x}, {here.y})
      {" · "}
      Station ({view.station.x}, {view.station.y})
      {" · "}
      {view.distance < 0.05 ? "at the station" : `${view.distance.toFixed(1)} tiles`}
    </p>
    <p className="legend">
      <span><i className="swatch land"/> Land</span>
      <span><i className="swatch water"/> Water</span>
      <span><i className="swatch explored"/> Explored</span>
      <span><i className="swatch you"/> You</span>
      <span><i className="swatch station"/> Station</span>
      <span><i className="swatch trail"/> Trail</span>
      <span><i className="swatch bridge"/> Bridge</span>
    </p>
    <small>Tiles are floor(world px / 16), including negatives. Only this local window and nearby walked cells are drawn.</small>
  </section>;
}
