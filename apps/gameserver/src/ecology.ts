import { randomInt } from "node:crypto";
import { habitats, species, WATER, type Companion, type Kind, type Point, type Sighting } from "@wildloom/protocol";
import { createWorld, hashSeed, tileAt } from "@wildloom/worldgen";
import { buildTeam, ELEMENTS, STATUS_FAMILY, type Creature } from "./arcadeBattle.js";

export type Identity = { seed: number; element: Kind };
export const clampLevel = (n: number) => Math.max(1, Math.min(100, n));
export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
export const freshSeed = () => randomInt(0x100000000);

export function starters(): Identity[] {
  const pool = [...ELEMENTS];
  return Array.from({ length: 3 }, () => ({
    seed: freshSeed(), element: pool.splice(randomInt(pool.length), 1)[0]!,
  }));
}

// Rebuild a clean combat instance from immutable identity at the trainer's
// level. Never persist HP, statuses or transient match boosts in the roster.
export function materialize({ seed, element }: Identity, level: number): Creature {
  const unit = buildTeam(seed, "identity", level, [species[element]], 1)[0]!;
  return { ...unit, element, statusFamily: STATUS_FAMILY[element] };
}

export function inspect(identity: Identity, level: number): Companion {
  const unit = materialize(identity, level);
  return { ...unit, active: false, boosts: 0, guardStreak: 0, channel: unit.atk >= unit.spAtk ? "physical" : "elemental" };
}

const center = (x: number, y: number) => ({ x: x * 16 + 8, y: y * 16 + 8 });
const tile = (v: number) => Math.floor(v / 16);
export type Wild = Sighting & { seed: number };

export function ecology(seed: string) {
  const world = createWorld(seed);
  const camps = new Map<number, Point>();
  const cache = new Map<string, string>();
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
    const band = Math.floor((level - 1) / 5);
    const cached = camps.get(band);
    if (cached) return cached;
    const angle = band * 2.4;
    const ox = Math.round(band * 42 * Math.cos(angle));
    const oy = Math.round(band * 42 * Math.sin(angle));
    let dry: Point | undefined;
    for (let r = 0; r <= 56; r++) {
      for (let i = -r; i <= r; i++) {
        for (const [dx, dy] of [[i, r], [r, -i], [-i, -r], [-r, i]] as const) {
          const x = ox + dx, y = oy + dy;
          const biome = terrain(x, y);
          if (biome === WATER) continue;
          dry ??= center(x, y);
          if (biome !== "neutral_arena" && biome !== "ancient_rainforest") continue;
          if (![terrain(x + 5, y), terrain(x - 5, y), terrain(x, y + 5), terrain(x, y - 5)].includes(WATER)) continue;
          const point = center(x, y);
          camps.set(band, point);
          return point;
        }
      }
    }
    if (!dry) throw new Error("No dry camp in this level band");
    camps.set(band, dry);
    return dry;
  }

  // Some 5×5 territories are empty to leave quiet stretches. A mixed
  // territory can also have a river resident. Every visitor sees the
  // same locations and identities, with level scaled to their progress.
  function survey(p: Point, level: number): Wild[] {
    const cx = Math.floor(p.x / 80), cy = Math.floor(p.y / 80);
    const result: Wild[] = [];
    for (let y = cy - 3; y <= cy + 3; y++) {
      for (let x = cx - 4; x <= cx + 4; x++) {
        const base = hashSeed(`${seed}/resident/${x}:${y}`);
        if (base % 4 === 0) continue;
        const land = center(x * 5 + 1 + base % 3, y * 5 + 1 + (base >>> 8) % 3);
        const add = (at: Point, roll: number) => {
          const pool = habitats[biomeAt(at)]!.kinds;
          const element = pool[(roll >>> 12) % pool.length]!;
          result.push({ ...at, id: `${at.x}:${at.y}`, seed: roll, element,
            name: species[element], level: clampLevel(level + (roll >>> 20) % 3 - 1) });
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
  return { seed, biomeAt, camp, survey };
}
