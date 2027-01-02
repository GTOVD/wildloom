import { randomInt } from "node:crypto";
import {
  appearanceVariant, creatureDisplayName, GENERATION_VERSION, habitats,
  LEGACY_GENERATION_VERSION, LEGACY_SPECIES_FOR_AFFINITY, migrateAffinity,
  RULESET_ID, WATER, type Companion, type Kind, type Point, type Sighting,
} from "@wildloom/protocol";
import { getAllSpecies, getSpecies } from "@wildloom/data";
import { rollAffinityEmphasis, rollMoveLoadout } from "@wildloom/species";
import { assembleDisplayName } from "@wildloom/combat";
import {
  campBand, createWorld, findCampTile, findFieldStationTile, hashSeed, isDaytime,
  pickResident, residentWeights, tileAt, tileCenter,
} from "@wildloom/worldgen";
import { buildTeam, ELEMENTS, STATUS_FAMILY, type Creature } from "./arcadeBattle.js";

export type Identity = {
  seed: number;
  element: Kind;
  generation?: number;
  speciesId?: string;
  stage?: 1 | 2 | 3;
  secondary?: Kind;
  composed?: import("@wildloom/types").MoveInstance[];
  /** Player-chosen passive ids (WP0-B). Absent = spawn-roll default;
   *  an explicit [] means "none equipped" (a respec). */
  passives?: string[];
  /** WP4: 3-pillar × 4-slot loadout for this companion. Absent = none
   *  equipped (E11 beginner loadout applies). */
  loadoutV3?: import("@wildloom/types").PillarLoadout;
};
export const clampLevel = (n: number) => Math.max(1, Math.min(100, n));
export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
export const freshSeed = () => randomInt(0x100000000);

const ALL_SPECIES = getAllSpecies();

/** Missing generation means the original algorithm, never the latest patch. */
export function recordedGeneration(identity: Identity): number {
  return identity.generation ?? LEGACY_GENERATION_VERSION;
}

function pickSpecies(seed: number) {
  return ALL_SPECIES[Math.abs(seed) % ALL_SPECIES.length]!;
}

function stageName(speciesId: string, stage: 1 | 2 | 3): string {
  return getSpecies(speciesId).stage_names[stage - 1]!;
}

function dominantAndSecondary(biomeId: string, seed: string): { element: Kind; secondary?: Kind } {
  const emphasis = rollAffinityEmphasis(biomeId, seed);
  const ranked = [...ELEMENTS].sort((a, b) => (emphasis[b] ?? 0) - (emphasis[a] ?? 0));
  const element = ranked[0] ?? "TH";
  const second = ranked[1];
  const secondary = second && (emphasis[second] ?? 0) > 0.2 ? second : undefined;
  return { element, secondary };
}

export function identityName(identity: Identity): string {
  if (identity.speciesId?.startsWith("cast:")) {
    return ORIGINAL_CAST.find(entry => entry.cast === identity.speciesId)?.name
      ?? identity.speciesId.slice(5);
  }
  const speciesId = identity.speciesId ?? LEGACY_SPECIES_FOR_AFFINITY[identity.element];
  const stage = identity.stage ?? 1;
  return creatureDisplayName(stageName(speciesId, stage), identity.element, identity.secondary);
}

export function generatedMoves(identity: Identity, biomeId = "neutral_arena") {
  const speciesId = identity.speciesId?.startsWith("cast:")
    ? LEGACY_SPECIES_FOR_AFFINITY[identity.element]
    : identity.speciesId ?? LEGACY_SPECIES_FOR_AFFINITY[identity.element];
  const stage = identity.stage ?? 1;
  const seed = String(identity.seed);
  const emphasis = rollAffinityEmphasis(biomeId, seed);
  const moves = rollMoveLoadout(
    { stage, biomeId, tier: "common", level: 5, emphasis },
    `${speciesId}:${identity.seed}`,
    seed,
  );
  return moves.map(move => ({
    title: assembleDisplayName(move),
    category: move.category,
    affinity: move.primary_affinity,
    kineticShare: move.kinetic_share,
    instance: move,
  }));
}

export function starters(): Identity[] {
  const usedSpecies = new Set<string>();
  const usedAffinity = new Set<Kind>();
  const picks: Identity[] = [];
  let guard = 0;
  while (picks.length < 3 && guard++ < 200) {
    const seed = freshSeed();
    const rolled = pickSpecies(seed);
    const biomeId = "ancient_rainforest";
    const aff = dominantAndSecondary(biomeId, String(seed));
    if (usedSpecies.has(rolled.id) && usedSpecies.size < ALL_SPECIES.length) continue;
    if (usedAffinity.has(aff.element) && usedAffinity.size < ELEMENTS.length) continue;
    usedSpecies.add(rolled.id);
    usedAffinity.add(aff.element);
    picks.push({
      seed,
      element: aff.element,
      secondary: aff.secondary,
      speciesId: rolled.id,
      stage: 1,
      generation: GENERATION_VERSION,
    });
  }
  while (picks.length < 3) {
    const seed = freshSeed();
    const rolled = pickSpecies(seed);
    const aff = dominantAndSecondary("ancient_rainforest", String(seed));
    picks.push({
      seed, element: aff.element, secondary: aff.secondary,
      speciesId: rolled.id, stage: 1, generation: GENERATION_VERSION,
    });
  }
  return picks;
}

function generateV1(identity: Identity, level: number): Creature {
  const { seed, element } = identity;
  const migrated = migrateAffinity(element) ?? "TH";
  const name = identity.speciesId?.startsWith("cast:")
    ? identityName({ ...identity, element: migrated })
    : identityName({ seed, element: migrated, speciesId: LEGACY_SPECIES_FOR_AFFINITY[migrated], stage: 1 });
  const unit = buildTeam(seed, "identity", level, [name], 1)[0]!;
  return { ...unit, name, element: migrated, statusFamily: STATUS_FAMILY[migrated], variant: appearanceVariant(seed) };
}

function generateV2(identity: Identity, level: number): Creature {
  const element = migrateAffinity(identity.element) ?? "TH";
  const name = identityName({ ...identity, element });
  const unit = buildTeam(identity.seed, "identity", level, [name], 1)[0]!;
  const speciesId = identity.speciesId ?? LEGACY_SPECIES_FOR_AFFINITY[element];
  return {
    ...unit, name, element, statusFamily: STATUS_FAMILY[element],
    variant: appearanceVariant(identity.seed),
    speciesId, stage: identity.stage ?? 1,
    ...(identity.secondary ? { secondary: identity.secondary } : {}),
  };
}

// Rebuild a clean combat instance from immutable identity at the trainer's
// level. Never persist HP, statuses or transient match boosts in the roster.
// Generation is pinned per identity so a later algorithm cannot reroll it.
export function materialize(identity: Identity, level: number): Creature {
  const generation = recordedGeneration(identity);
  if (identity.speciesId?.startsWith("cast:") || (!identity.speciesId && generation === 1)) return generateV1(identity, level);
  if (identity.speciesId || generation === 2) return generateV2(identity, level);
  if (generation === 1) return generateV1(identity, level);
  throw new Error(`Unsupported companion generation ${generation}`);
}

export function inspect(identity: Identity, level: number): Companion {
  const unit = materialize(identity, level);
  const catalogId = identity.speciesId && /^\d{3}$/.test(identity.speciesId) ? identity.speciesId : undefined;
  const castId = identity.speciesId?.startsWith("cast:") ? identity.speciesId : undefined;
  const speciesId = catalogId ?? (castId ? undefined : identity.speciesId) ?? LEGACY_SPECIES_FOR_AFFINITY[unit.element];
  const stage = identity.stage ?? 1;
  const { speciesId: _artId, stage: _artStage, ...body } = unit;
  return {
    ...body, active: false, boosts: 0, guardStreak: 0,
    channel: unit.atk >= unit.spAtk ? "physical" : "elemental",
    variant: appearanceVariant(identity.seed),
    speciesId: castId ?? speciesId,
    ...(castId ? {} : { stage }),
    ...(identity.secondary ? { secondary: identity.secondary } : {}),
    moves: (identity.composed?.length
      ? identity.composed.map(move => ({
        title: move.system_display_title || move.frame_id,
        category: move.category,
        affinity: move.primary_affinity,
        kineticShare: move.kinetic_share,
      }))
      : generatedMoves({ ...identity, element: unit.element, speciesId: speciesId ?? LEGACY_SPECIES_FOR_AFFINITY[unit.element], stage }).map(
        ({ title, category, affinity, kineticShare }) => ({ title, category, affinity, kineticShare }),
      )),
    ruleset: RULESET_ID,
    generation: recordedGeneration(identity),
    ...(identity.passives?.length ? { passives: identity.passives } : {}),
  };
}

const center = (x: number, y: number) => ({ x: x * 16 + 8, y: y * 16 + 8 });
const tile = (v: number) => Math.floor(v / 16);
export type Wild = Sighting & { seed: number; speciesId?: string; stage?: 1 | 2 | 3 };

const ORIGINAL_CAST: { name: string; element: Kind; cast: string }[] = [
  { name: "Ember", element: "TH", cast: "cast:ember" },
  { name: "Frost", element: "CY", cast: "cast:frost" },
  { name: "Tide", element: "AQ", cast: "cast:tide" },
  { name: "Volt", element: "GA", cast: "cast:volt" },
  { name: "Stone", element: "MI", cast: "cast:stone" },
  { name: "Bloom", element: "FL", cast: "cast:bloom" },
  { name: "Zephyr", element: "AE", cast: "cast:zephyr" },
  { name: "Lux", element: "LU", cast: "cast:lux" },
  { name: "Umbra", element: "VO", cast: "cast:umbra" },
  { name: "Ferro", element: "MI", cast: "cast:ferro" },
];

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
          const biomeId = biomeAt(at);
          const pool = habitats[biomeId]!.kinds;
          const tileX = tile(at.x), tileY = tile(at.y);
          const weightKey = `${tileX}:${tileY}:${index}:${pool.join(",")}`;
          let weights = weightCache.get(weightKey);
          if (!weights) {
            weights = residentWeights(seed, tileX, tileY, index, pool);
            if (weightCache.size > 8000) weightCache.clear();
            weightCache.set(weightKey, weights);
          }
          const rolled = pickSpecies(roll);
          const aff = dominantAndSecondary(biomeId, String(roll));
          const weighted = pickResident(pool, weights, roll) as Kind;
          let element = biomeId === WATER ? "AQ" : (pool.includes(aff.element) ? aff.element : weighted);
          if (biomeId !== WATER && element === "AQ") {
            element = (pool.find(kind => kind !== "AQ") ?? weighted) as Kind;
          }
          const stage = 1 as const;
          const landCast = ORIGINAL_CAST.filter(entry => entry.element !== "AQ" && pool.includes(entry.element));
          const cast = landCast[roll % Math.max(1, landCast.length)] ?? ORIGINAL_CAST[0]!;
          if (roll % 3 === 0 && (biomeId === WATER || landCast.length > 0)) {
            const original = biomeId === WATER ? ORIGINAL_CAST[2]! : cast;
            result.push({
              ...at, id: `${at.x}:${at.y}`, seed: roll, element: original.element,
              name: original.name,
              level: clampLevel(level + (roll >>> 20) % 3 - 1),
              variant: appearanceVariant(roll),
              speciesId: original.cast,
            });
            return;
          }
          result.push({
            ...at, id: `${at.x}:${at.y}`, seed: roll, element,
            name: creatureDisplayName(stageName(rolled.id, stage), element, aff.secondary),
            level: clampLevel(level + (roll >>> 20) % 3 - 1),
            variant: appearanceVariant(roll),
            speciesId: rolled.id, stage, secondary: aff.secondary,
          });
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
    // Daytime commons contract: every daytime survey shows at least one
    // Flora resident on any seed, even where rainforest patches sit far
    // from camp. Deterministic: the first non-cast sighting inside a biome
    // whose pool carries FL (rainforest or the neutral arena) is re-derived
    // as an FL resident; its rolled species, level, position and variant
    // stay. Pure in (seed, position, index), so replays and caches hold.
    if (isDaytime(index) && !result.some(w => w.element === "FL")) {
      const anchor = result.find(w =>
        !w.speciesId?.startsWith("cast:") && habitats[biomeAt(w)]!.kinds.includes("FL"),
      );
      if (anchor) {
        anchor.element = "FL";
        if (anchor.speciesId) {
          anchor.name = creatureDisplayName(
            stageName(anchor.speciesId, anchor.stage ?? 1), "FL", anchor.secondary,
          );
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
