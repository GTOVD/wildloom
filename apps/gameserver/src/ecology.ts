import { randomInt } from "node:crypto";
import {
  appearanceVariant, GENERATION_VERSION, habitats, LEGACY_GENERATION_VERSION, RULESET_ID,
  species, WATER, type Companion, type Kind, type Point, type Sighting,
} from "@wildloom/protocol";
import {
  campBand, createWorld, findCampTile, findFieldStationTile, hashSeed, pickResident,
  residentWeights, tileAt, tileCenter,
} from "@wildloom/worldgen";
import { buildTeam, ELEMENTS, STATUS_FAMILY, type Creature } from "./arcadeBattle.js";

export type Identity = { seed: number; element: Kind; generation?: number };
export const clampLevel = (n: number) => Math.max(1, Math.min(100, n));
export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
export const freshSeed = () => randomInt(0x100000000);

/** Missing generation means the original algorithm, never the latest patch. */
export function recordedGeneration(identity: Identity): number {
  return identity.generation ?? LEGACY_GENERATION_VERSION;
}

export function starters(): Identity[] {
  const pool = [...ELEMENTS];
  return Array.from({ length: 3 }, () => ({
    seed: freshSeed(), element: pool.splice(randomInt(pool.length), 1)[0]!,
    generation: GENERATION_VERSION,
  }));
}

function generateV1({ seed, element }: Identity, level: number): Creature {
  const unit = buildTeam(seed, "identity", level, [species[element]], 1)[0]!;
  return { ...unit, element, statusFamily: STATUS_FAMILY[element], variant: appearanceVariant(seed) };
}

// Rebuild a clean combat instance from immutable identity at the trainer's
// level. Never persist HP, statuses or transient match boosts in the roster.
// Generation is pinned per identity so a later algorithm cannot reroll it.
export function materialize(identity: Identity, level: number): Creature {
  const generation = recordedGeneration(identity);
  if (generation === 1) return generateV1(identity, level);
  throw new Error(`Unsupported companion generation ${generation}`);
}

export function inspect(identity: Identity, level: number): Companion {
  const unit = materialize(identity, level);
  return {
    ...unit, active: false, boosts: 0, guardStreak: 0,
    channel: unit.atk >= unit.spAtk ? "physical" : "elemental",
    variant: appearanceVariant(identity.seed),
    ruleset: RULESET_ID,
    generation: recordedGeneration(identity),
  };
}

const center = (x: number, y: number) => ({ x: x * 16 + 8, y: y * 16 + 8 });
const tile = (v: number) => Math.floor(v / 16);
export type Wild = Sighting & { seed: number };

// Identity stays at the home tile encoded in `id`. Patrol is a tiny
// closed path from that home, hashed from the id so every host tick
// and every visitor agrees. Time is host milliseconds, never a frame RNG.
const homeOf = (id: string): Point => {
  const split = id.lastIndexOf(":");
  return { x: Number(id.slice(0, split)), y: Number(id.slice(split + 1)) };
};

export function patrolAt(
  home: Point, id: string, now: number, biomeAt: (p: Point) => string,
): Point {
  const hash = hashSeed(id);
  const phase = (hash / 0x1_0000_0000) * Math.PI * 2;
  const radius = 4 + (hash % 3);
  const omega = 0.42 + ((hash >>> 9) % 16) * 0.02;
  const t = now / 1000;
  const angle = t * omega + phase;
  const dest = {
    x: home.x + Math.cos(angle) * radius,
    y: home.y + Math.sin(angle) * radius * 0.62,
  };
  const wet = biomeAt(home) === WATER;
  if ((biomeAt(dest) === WATER) === wet) return dest;
  for (const scale of [0.75, 0.5, 0.25]) {
    const at = {
      x: home.x + (dest.x - home.x) * scale,
      y: home.y + (dest.y - home.y) * scale,
    };
    if ((biomeAt(at) === WATER) === wet) return at;
  }
  return { x: home.x, y: home.y };
}

export function ecology(seed: string) {
  const world = createWorld(seed);
  const camps = new Map<number, Point>();
  const cache = new Map<string, string>();
  const weightCache = new Map<string, number[]>();
  function terrain(x: number, y: number) {
    const key = `${x}:${y}`;
    const hit = cache.get(key);
    if (hit) return hit;
    if (cache.size > 16000) cache.clear();
    if (world.memo.size > 32000) world.memo.clear();
    const biome = tileAt(world, x, y).primary;
    cache.set(key, biome);
    return biome;
  }
  const biomeAt = (p: Point) => terrain(tile(p.x), tile(p.y));

  // Five-level cohorts share a landing near a river, not a different map
  // for each visitor. A dry inland fallback accommodates unusual seeds.
  function camp(level: number) {
    const band = campBand(level);
    const cached = camps.get(band);
    if (cached) return cached;
    const campTile = findCampTile(band, terrain);
    const point = tileCenter(campTile.x, campTile.y);
    camps.set(band, point);
    return point;
  }

  // Decorative field station near this cohort's camp. Same seed math as
  // the client landscape; never a water tile.
  function station(level: number) {
    const landing = camp(level);
    const campTile = { x: tile(landing.x), y: tile(landing.y) };
    const at = findFieldStationTile(seed, campTile, terrain);
    return tileCenter(at.x, at.y);
  }

  // Some 5×5 territories are empty to leave quiet stretches. A mixed
  // territory can also have a river resident. Every visitor sees the
  // same locations and identities, with level scaled to their progress.
  function survey(p: Point, level: number, timeIndex = 0): Wild[] {
    const cx = Math.floor(p.x / 80), cy = Math.floor(p.y / 80);
    const result: Wild[] = [];
    const index = Math.trunc(timeIndex);
    for (let y = cy - 3; y <= cy + 3; y++) {
      for (let x = cx - 4; x <= cx + 4; x++) {
        const base = hashSeed(`${seed}/resident/${x}:${y}`);
        if (base % 4 === 0) continue;
        const land = center(x * 5 + 1 + base % 3, y * 5 + 1 + (base >>> 8) % 3);
        const add = (at: Point, roll: number) => {
          const pool = habitats[biomeAt(at)]!.kinds;
          const tileX = tile(at.x), tileY = tile(at.y);
          const weightKey = `${tileX}:${tileY}:${index}:${pool.join(",")}`;
          let weights = weightCache.get(weightKey);
          if (!weights) {
            weights = residentWeights(seed, tileX, tileY, index, pool);
            if (weightCache.size > 8000) weightCache.clear();
            weightCache.set(weightKey, weights);
          }
          const element = pickResident(pool, weights, roll) as Kind;
          result.push({ ...at, id: `${at.x}:${at.y}`, seed: roll, element,
            name: species[element], level: clampLevel(level + (roll >>> 20) % 3 - 1),
            variant: appearanceVariant(roll) });
        };
        add(land, base);
        if (biomeAt(land) === WATER || base % 2 === 0) continue;
        for (const [dx, dy] of [[0, 0], [4, 4], [4, 0], [0, 4]] as const) {
          const edge = center(x * 5 + dx, y * 5 + dy);
          if (biomeAt(edge) === WATER && distance(land, edge) >= 32) {
            add(edge, hashSeed(`${seed}/river/${x}:${y}`));
            break;
          }
        }
      }
    }
    return result;
  }

  // Live coordinates for Meet and frames. `id`, seed and home stay fixed.
  function locate(wild: Wild, now: number): Wild {
    return { ...wild, ...patrolAt(homeOf(wild.id), wild.id, now, biomeAt) };
  }
  return { seed, biomeAt, camp, station, survey, locate };
}
