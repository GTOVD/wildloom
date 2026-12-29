"use client";

import { createWorld, fieldStationForLevel, tileCenter } from "@wildloom/worldgen";
import type { HomesteadView, Intent } from "@wildloom/protocol";

type Send = (msg: Intent) => void;

const STATION_REACH = 48;

function nearFieldStation(seed: string, level: number, x: number, y: number): boolean {
  const tile = fieldStationForLevel(createWorld(seed), level).station;
  const station = tileCenter(tile.x, tile.y);
  return Math.hypot(x - station.x, y - station.y) <= STATION_REACH;
}

function soilLabel(garden: HomesteadView): string {
  if (garden.ripe) return "Ready to harvest";
  if (garden.dry) return "Soil is dry";
  if (garden.wet) return "Soil is waterlogged";
  return "Soil is moist enough to grow";
}

export function Homestead({ garden, send, seed, level, x, y }: {
  garden?: HomesteadView; send: Send; seed: string; level: number; x: number; y: number;
}) {
  if (!garden) return null;
  const near = nearFieldStation(seed, level, x, y);
  return <section className="homestead">
    <h3>Station garden</h3>
    <p>One private {garden.plant.toLowerCase()} at the field station. Keep the soil between dry and soaked. Growth uses host time and stops after a bounded absence. There is no paid speedup.</p>
    <p>{soilLabel(garden)} · moisture {Math.round(garden.moisture)} · growth {Math.round(garden.growth)}%{garden.dye ? ` · ${garden.dye} reed dye` : ""}</p>
    {!near && <p>Walk to the field station to water or harvest.</p>}
    <div className="row homestead-actions">
      <button type="button" disabled={!near} onClick={() => send({ t: "garden", action: "water" })}>Water</button>
      <button type="button" disabled={!near || !garden.ripe} onClick={() => send({ t: "garden", action: "harvest" })}>
        {garden.ripe ? "Harvest dye" : "Still growing"}
      </button>
    </div>
  </section>;
}
