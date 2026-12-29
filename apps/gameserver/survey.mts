// C09: habitat audit. From apps/gameserver: node --import tsx survey.mts
// Walks every cohort camp, reports steps to first water, unique families and
// habitats that sampled routes never reach. Live spawn tables are unchanged.
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { habitats, species, WATER, type Kind } from "@wildloom/protocol";
import {
  CAMP_BANDS,
  createWorld,
  findCampTile,
  tileCenter,
  worldBiomeAt,
  type TileCoord,
} from "@wildloom/worldgen";
import { ecology } from "./src/ecology.js";

export const DEFAULT_SEED = "willow-reach";
/// Eight-way walks of this many tiles, plus a swim-enabled flood of the same
/// radius. One camp spacing is 42 tiles, so 48 is a short outing from landing.
export const ROUTE_STEPS = 32;
export const LOCAL_RADIUS = 48;
export const SCAN_RADIUS = 96;

/// Climate-gated biomes that are uncommon next to the default grassland camps.
export const RARE_BIOMES = [
  "tundra_shelf",
  "thunderhead_storm",
  "volcanic_rift",
  "crystalline_cavern",
  "magma_chamber",
  "near_vacuum_expanse",
] as const;
export type RareBiome = (typeof RARE_BIOMES)[number];

export type RareBiomeFixture = {
  biome: RareBiome;
  seed: string;
  tile: TileCoord;
  note: string;
};

/// Pinned willow-reach tiles. Worldgen tests re-read the same coordinates.
export const RARE_BIOME_FIXTURES: readonly RareBiomeFixture[] = [
  { biome: "tundra_shelf", seed: DEFAULT_SEED, tile: { x: 7, y: -8 }, note: "cold shelf near origin" },
  { biome: "tundra_shelf", seed: DEFAULT_SEED, tile: { x: -192, y: -197 }, note: "chunk edge, negative" },
  { biome: "thunderhead_storm", seed: DEFAULT_SEED, tile: { x: 73, y: 34 }, note: "storm ridge" },
  { biome: "thunderhead_storm", seed: DEFAULT_SEED, tile: { x: -145, y: 47 }, note: "negative x" },
  { biome: "thunderhead_storm", seed: DEFAULT_SEED, tile: { x: 176, y: -189 }, note: "chunk edge" },
  { biome: "volcanic_rift", seed: DEFAULT_SEED, tile: { x: 90, y: 35 }, note: "cinder rift" },
  { biome: "volcanic_rift", seed: DEFAULT_SEED, tile: { x: -5, y: -164 }, note: "negative" },
  { biome: "volcanic_rift", seed: DEFAULT_SEED, tile: { x: 112, y: 9 }, note: "chunk edge" },
  { biome: "crystalline_cavern", seed: DEFAULT_SEED, tile: { x: 165, y: 157 }, note: "glass hollow" },
  { biome: "crystalline_cavern", seed: DEFAULT_SEED, tile: { x: 178, y: -190 }, note: "negative y" },
  { biome: "crystalline_cavern", seed: DEFAULT_SEED, tile: { x: 176, y: -200 }, note: "chunk edge, negative" },
  { biome: "magma_chamber", seed: DEFAULT_SEED, tile: { x: 117, y: 35 }, note: "ember basin" },
  { biome: "magma_chamber", seed: DEFAULT_SEED, tile: { x: -294, y: 247 }, note: "negative x" },
  { biome: "magma_chamber", seed: DEFAULT_SEED, tile: { x: 117, y: 32 }, note: "chunk edge" },
  { biome: "near_vacuum_expanse", seed: DEFAULT_SEED, tile: { x: 110, y: 25 }, note: "high aerie summit" },
  { biome: "near_vacuum_expanse", seed: DEFAULT_SEED, tile: { x: -219, y: 134 }, note: "negative x" },
  { biome: "near_vacuum_expanse", seed: DEFAULT_SEED, tile: { x: 112, y: 22 }, note: "chunk edge" },
];

const CARDINAL: ReadonlyArray<readonly [number, number]> = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
];
const OCTILE: ReadonlyArray<readonly [number, number]> = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
  [1, 1], [1, -1], [-1, 1], [-1, -1],
];

const HABITAT_IDS = Object.keys(habitats);

export type SurveyOptions = {
  routeSteps?: number;
  localRadius?: number;
  scanRadius?: number;
};

export type CampSurvey = {
  band: number;
  level: number;
  camp: TileCoord;
  campBiome: string;
  waterSteps: number | null;
  waterTile: TileCoord | null;
  routeWaterSteps: number | null;
  habitats: string[];
  families: Kind[];
  residentFamilies: Kind[];
  unreachedHabitats: string[];
};

export type HabitatAudit = {
  seed: string;
  routeSteps: number;
  localRadius: number;
  scanRadius: number;
  camps: CampSurvey[];
  generated: string[];
  reached: string[];
  families: Kind[];
  residentFamilies: Kind[];
  inaccessible: string[];
  absent: string[];
  unreachable: string[];
  rareReached: string[];
  rareUnreached: string[];
  fixturesOk: boolean;
};

const keyOf = (x: number, y: number) => `${x},${y}`;

const familiesOf = (biomeIds: Iterable<string>): Kind[] => {
  const kinds = new Set<Kind>();
  for (const id of biomeIds) {
    const habitat = habitats[id];
    if (!habitat) continue;
    for (const kind of habitat.kinds) kinds.add(kind);
  }
  return [...kinds].sort();
};

const sortedUnique = (ids: Iterable<string>): string[] => [...new Set(ids)].sort();

function cachedBiomeAt(seed: string) {
  const world = createWorld(seed);
  const raw = worldBiomeAt(world);
  const cache = new Map<string, string>();
  const biomeAt = (x: number, y: number) => {
    const key = keyOf(x, y);
    const hit = cache.get(key);
    if (hit) return hit;
    if (cache.size > 24000) cache.clear();
    if (world.memo.size > 48000) world.memo.clear();
    const biome = raw(x, y);
    cache.set(key, biome);
    return biome;
  };
  return { world, biomeAt };
}

/// Cardinal walk on dry land. The first water tile is a destination, matching
/// a player who stops at the shoreline until Swim is armed.
export function stepsToFirstWater(
  camp: TileCoord,
  biomeAt: (x: number, y: number) => string,
  limit = 256,
): { steps: number; tile: TileCoord } | null {
  if (biomeAt(camp.x, camp.y) === WATER) return { steps: 0, tile: camp };
  const dist = new Map<string, number>([[keyOf(camp.x, camp.y), 0]]);
  const queue: TileCoord[] = [camp];
  for (let i = 0; i < queue.length; i++) {
    const at = queue[i]!;
    const steps = dist.get(keyOf(at.x, at.y))!;
    if (steps >= limit) continue;
    for (const [dx, dy] of CARDINAL) {
      const next = { x: at.x + dx, y: at.y + dy };
      const key = keyOf(next.x, next.y);
      if (dist.has(key)) continue;
      const biome = biomeAt(next.x, next.y);
      dist.set(key, steps + 1);
      if (biome === WATER) return { steps: steps + 1, tile: next };
      queue.push(next);
    }
  }
  return null;
}

function walkRays(
  camp: TileCoord,
  biomeAt: (x: number, y: number) => string,
  steps: number,
) {
  const seen = new Set<string>([biomeAt(camp.x, camp.y)]);
  const tiles: TileCoord[] = [camp];
  let routeWaterSteps: number | null = null;
  for (const [dx, dy] of OCTILE) {
    let x = camp.x;
    let y = camp.y;
    for (let step = 1; step <= steps; step++) {
      x += dx;
      y += dy;
      const biome = biomeAt(x, y);
      seen.add(biome);
      tiles.push({ x, y });
      if (biome === WATER && (routeWaterSteps === null || step < routeWaterSteps)) {
        routeWaterSteps = step;
      }
    }
  }
  return { habitats: seen, tiles, routeWaterSteps };
}

function floodLocal(
  camp: TileCoord,
  biomeAt: (x: number, y: number) => string,
  radius: number,
) {
  const seenBiome = new Set<string>();
  const seenTile = new Set<string>([keyOf(camp.x, camp.y)]);
  const queue: Array<TileCoord & { d: number }> = [{ ...camp, d: 0 }];
  for (let i = 0; i < queue.length; i++) {
    const at = queue[i]!;
    seenBiome.add(biomeAt(at.x, at.y));
    if (at.d >= radius) continue;
    for (const [dx, dy] of CARDINAL) {
      const next = { x: at.x + dx, y: at.y + dy, d: at.d + 1 };
      const key = keyOf(next.x, next.y);
      if (seenTile.has(key)) continue;
      seenTile.add(key);
      queue.push(next);
    }
  }
  return seenBiome;
}

function scanGenerated(
  camps: TileCoord[],
  biomeAt: (x: number, y: number) => string,
  radius: number,
) {
  const generated = new Set<string>();
  for (const camp of camps) {
    for (let y = camp.y - radius; y <= camp.y + radius; y++) {
      for (let x = camp.x - radius; x <= camp.x + radius; x++) {
        generated.add(biomeAt(x, y));
      }
    }
  }
  return generated;
}

/// Swim-enabled flood from every camp, clipped to the scan window around those
/// camps. A generated habitat that this flood never visits is unreachable.
function floodReachable(
  camps: TileCoord[],
  biomeAt: (x: number, y: number) => string,
  scanRadius: number,
) {
  const allowed = (x: number, y: number) =>
    camps.some(camp => Math.max(Math.abs(x - camp.x), Math.abs(y - camp.y)) <= scanRadius);
  const seenTile = new Set<string>();
  const seenBiome = new Set<string>();
  const queue: TileCoord[] = [];
  for (const camp of camps) {
    const key = keyOf(camp.x, camp.y);
    if (seenTile.has(key)) continue;
    seenTile.add(key);
    queue.push(camp);
  }
  for (let i = 0; i < queue.length; i++) {
    const at = queue[i]!;
    seenBiome.add(biomeAt(at.x, at.y));
    for (const [dx, dy] of CARDINAL) {
      const next = { x: at.x + dx, y: at.y + dy };
      if (!allowed(next.x, next.y)) continue;
      const key = keyOf(next.x, next.y);
      if (seenTile.has(key)) continue;
      seenTile.add(key);
      queue.push(next);
    }
  }
  return seenBiome;
}

export function checkRareFixtures(
  seed = DEFAULT_SEED,
  fixtures: readonly RareBiomeFixture[] = RARE_BIOME_FIXTURES,
): { ok: boolean; failures: string[] } {
  const failures: string[] = [];
  const worlds = new Map<string, ReturnType<typeof cachedBiomeAt>>();
  for (const fixture of fixtures) {
    if (fixture.seed !== seed && seed !== DEFAULT_SEED) continue;
    let cached = worlds.get(fixture.seed);
    if (!cached) {
      cached = cachedBiomeAt(fixture.seed);
      worlds.set(fixture.seed, cached);
    }
    const primary = cached.biomeAt(fixture.tile.x, fixture.tile.y);
    if (primary !== fixture.biome) {
      failures.push(
        `${fixture.seed} ${fixture.tile.x},${fixture.tile.y} expected ${fixture.biome} got ${primary}`,
      );
    }
  }
  const covered = new Set(fixtures.filter(f => f.seed === DEFAULT_SEED).map(f => f.biome));
  for (const biome of RARE_BIOMES) {
    if (!covered.has(biome)) failures.push(`missing fixture for ${biome}`);
  }
  return { ok: failures.length === 0, failures };
}

export function surveyWorld(seed = DEFAULT_SEED, options: SurveyOptions = {}): HabitatAudit {
  const routeSteps = options.routeSteps ?? ROUTE_STEPS;
  const localRadius = options.localRadius ?? LOCAL_RADIUS;
  const scanRadius = options.scanRadius ?? SCAN_RADIUS;
  const { biomeAt } = cachedBiomeAt(seed);
  const map = ecology(seed);
  const camps: CampSurvey[] = [];
  const campTiles: TileCoord[] = [];
  const reached = new Set<string>();
  const families = new Set<Kind>();
  const residentFamilies = new Set<Kind>();

  for (let band = 0; band < CAMP_BANDS; band++) {
    const level = band * 5 + 1;
    const camp = findCampTile(band, biomeAt);
    campTiles.push(camp);
    const campBiome = biomeAt(camp.x, camp.y);
    const water = stepsToFirstWater(camp, biomeAt);
    const rays = walkRays(camp, biomeAt, routeSteps);
    const local = floodLocal(camp, biomeAt, localRadius);
    const visited = new Set<string>([...rays.habitats, ...local]);
    for (const id of visited) reached.add(id);

    const habitatFamilies = familiesOf(visited);
    for (const kind of habitatFamilies) families.add(kind);

    const residents = new Set<Kind>();
    const sampleTiles = [camp, ...rays.tiles.filter((_, index) => index % 4 === 0)];
    for (const tile of sampleTiles) {
      const at = tileCenter(tile.x, tile.y);
      for (const wild of map.survey(at, level)) {
        residents.add(wild.element);
        residentFamilies.add(wild.element);
      }
    }

    const unreachedHabitats = HABITAT_IDS.filter(id => !visited.has(id)).sort();
    camps.push({
      band,
      level,
      camp,
      campBiome,
      waterSteps: water?.steps ?? null,
      waterTile: water?.tile ?? null,
      routeWaterSteps: rays.routeWaterSteps,
      habitats: sortedUnique(visited),
      families: habitatFamilies,
      residentFamilies: [...residents].sort() as Kind[],
      unreachedHabitats,
    });
  }

  const generated = scanGenerated(campTiles, biomeAt, scanRadius);
  const connected = floodReachable(campTiles, biomeAt, scanRadius);
  const generatedHabitats = HABITAT_IDS.filter(id => generated.has(id)).sort();
  const reachedHabitats = HABITAT_IDS.filter(id => reached.has(id)).sort();
  const inaccessible = generatedHabitats.filter(id => !reached.has(id));
  const absent = HABITAT_IDS.filter(id => !generated.has(id));
  const unreachable = generatedHabitats.filter(id => !connected.has(id));
  const rareReached = RARE_BIOMES.filter(id => reached.has(id));
  const rareUnreached = RARE_BIOMES.filter(id => generated.has(id) && !reached.has(id));
  const fixtures = seed === DEFAULT_SEED ? checkRareFixtures(seed) : { ok: true, failures: [] };

  return {
    seed,
    routeSteps,
    localRadius,
    scanRadius,
    camps,
    generated: generatedHabitats,
    reached: reachedHabitats,
    families: [...families].sort() as Kind[],
    residentFamilies: [...residentFamilies].sort() as Kind[],
    inaccessible,
    absent,
    unreachable,
    rareReached: [...rareReached],
    rareUnreached: [...rareUnreached],
    fixturesOk: fixtures.ok,
  };
}

const habitatName = (id: string) => habitats[id]?.name ?? id;
const familyNames = (kinds: Kind[]) => kinds.map(kind => species[kind]).join(", ") || "(none)";

export function formatAudit(audit: HabitatAudit): string {
  const lines: string[] = [];
  lines.push(
    `C09 habitat audit  seed=${audit.seed}  routeSteps=${audit.routeSteps}  ` +
      `localRadius=${audit.localRadius}  scanRadius=${audit.scanRadius}`,
  );
  lines.push("band  camp        biome              water  families                         habitats");
  for (const camp of audit.camps) {
    const water = camp.waterSteps === null ? "none" : String(camp.waterSteps).padStart(5);
    const tile = `${camp.camp.x},${camp.camp.y}`.padEnd(11);
    lines.push(
      `${String(camp.band).padStart(4)}  ${tile}  ${camp.campBiome.padEnd(18)} ${water}  ` +
        `${camp.families.join(",").padEnd(32)} ${camp.habitats.map(habitatName).join(", ")}`,
    );
  }
  const waterSteps = audit.camps.map(camp => camp.waterSteps).filter((n): n is number => n !== null);
  const minWater = waterSteps.length ? Math.min(...waterSteps) : null;
  const maxWater = waterSteps.length ? Math.max(...waterSteps) : null;
  lines.push("");
  lines.push(`camps: ${audit.camps.length}`);
  lines.push(`steps to first water: min ${minWater ?? "none"}  max ${maxWater ?? "none"}`);
  lines.push(`unique families (habitats): ${audit.families.join(", ")}  [${familyNames(audit.families)}]`);
  lines.push(`unique families (residents): ${audit.residentFamilies.join(", ")}  [${familyNames(audit.residentFamilies)}]`);
  lines.push(`generated habitats: ${audit.generated.map(habitatName).join(", ") || "(none)"}`);
  lines.push(`reached habitats: ${audit.reached.map(habitatName).join(", ") || "(none)"}`);
  lines.push(
    `inaccessible habitats: ${audit.inaccessible.map(habitatName).join(", ") || "(none)"}`,
  );
  lines.push(`absent habitats: ${audit.absent.map(habitatName).join(", ") || "(none)"}`);
  lines.push(`unreachable habitats: ${audit.unreachable.map(habitatName).join(", ") || "(none)"}`);
  lines.push(`rare biomes reached: ${audit.rareReached.join(", ") || "(none)"}`);
  lines.push(`rare biomes unreached: ${audit.rareUnreached.join(", ") || "(none)"}`);
  if (audit.unreachable.length) {
    lines.push(
      "note: unreachable habitats stay documented here; live spawn tables are unchanged.",
    );
  }
  lines.push(`rare biome fixtures: ${audit.fixturesOk ? "ok" : "FAILED"}`);
  return lines.join("\n");
}

const ranDirectly = (): boolean => {
  const entry = process.argv[1];
  if (!entry) return false;
  const href = pathToFileURL(resolve(entry)).href;
  return href === import.meta.url || href.toLowerCase() === import.meta.url.toLowerCase();
};

if (ranDirectly()) {
  const seed = process.argv[2] || process.env.WORLD_SEED || DEFAULT_SEED;
  const fixtures = checkRareFixtures();
  if (!fixtures.ok) {
    for (const failure of fixtures.failures) console.error(failure);
    process.exitCode = 1;
  }
  const audit = surveyWorld(seed);
  console.log(formatAudit(audit));
  if (!audit.fixturesOk) process.exitCode = 1;
}
