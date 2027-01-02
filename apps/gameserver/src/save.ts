import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import {
  COLLECTION_SIZE, GENERATION_VERSION, LEGACY_GENERATION_VERSION, RULESET_ID,
  cloneLoadoutBook, readLoadoutBook, migrateAffinity, LEGACY_SPECIES_FOR_AFFINITY,
  companionLoadoutKey, species, type ExpeditionLoadoutBook, type Kind,
} from "@wildloom/protocol";
import type { Identity } from "./ecology.js";
import { cloneDiscovery, emptyDiscovery, readDiscovery, type DiscoveryBook } from "./discovery.js";
import {
  cloneLedger, defaultLedger, emptyLedger, readLedger, syncLedger, type TrainingLedger,
} from "./training.js";
import {
  applyPriceRevision, cloneUnlocks, emptyUnlocks, readUnlocks, type UnlockLedger,
} from "./unlocks.js";
import {
  cloneHomestead, emptyHomestead, readHomestead, type Homestead,
} from "./homestead.js";
import {
  cloneGathering, emptyGathering, readGathering, type GatherBook,
} from "./gathering.js";
import { cloneJobs, emptyJobs, readJobs, type JobBook } from "./jobs.js";
import { PILLAR_SLOT_CAP, validatePillarLoadout, type PillarLoadout } from "@wildloom/types";

export type SaveWriter = (file: string, data: string) => void;

/// WP4: v2 adds `loadoutV3` (3-pillar × 4-slot); migrate() maps v1 saves.
export const SAVE_VERSION = 2;

export type Save = {
  version: typeof SAVE_VERSION;
  ruleset: string;
  name: string;
  level: number;
  xp: number;
  team: Identity[];
  visited: string[];
  seen: Kind[];
  discovery: DiscoveryBook;
  training: TrainingLedger;
  loadouts: ExpeditionLoadoutBook;
  unlocks: UnlockLedger;
  /** WP0-F: trainer-owned passive ids (max 5, trainer-only). Absent = none. */
  trainerPassives?: string[];
  homestead: Homestead;
  gathering: GatherBook;
  jobs: JobBook;
};

function invalid(): never {
  throw new Error("Invalid expedition save");
}

export function emptySave(): Save {
  return {
    version: SAVE_VERSION, ruleset: RULESET_ID, name: "", level: 5, xp: 0,
    team: [], visited: [], seen: [], discovery: emptyDiscovery(),
    training: emptyLedger(5), loadouts: {}, unlocks: emptyUnlocks(),
    homestead: emptyHomestead(),
    gathering: emptyGathering(),
    jobs: emptyJobs(),
  };
}

function recordedGeneration(value: unknown): number {
  if (value === undefined) return LEGACY_GENERATION_VERSION;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) invalid();
  if (value > GENERATION_VERSION) {
    throw new Error("Unsupported companion generation");
  }
  return value;
}

function identity(value: unknown): value is Identity {
  if (!value || typeof value !== "object") return false;
  const unit = value as Identity & { element?: unknown };
  return Number.isInteger(unit.seed) && !!migrateAffinity(unit.element);
}

function stampIdentity(value: unknown): Identity {
  if (!identity(value)) invalid();
  const unit = value as Identity;
  const element = migrateAffinity(unit.element)!;
  const generation = recordedGeneration(unit.generation);
  const speciesId = typeof unit.speciesId === "string" && unit.speciesId
    ? unit.speciesId
    : LEGACY_SPECIES_FOR_AFFINITY[element];
  const stage = unit.stage === 2 || unit.stage === 3 ? unit.stage : 1;
  const secondary = migrateAffinity(unit.secondary);
  const composed = Array.isArray(unit.composed) ? unit.composed : undefined;
  // WP0-B: passive picks survive migration. An explicit [] is meaningful
  // ("none equipped"); a missing field means the spawn-roll default.
  const passives = Array.isArray(unit.passives)
    ? unit.passives.filter((x): x is string => typeof x === "string" && x.length > 0).slice(0, 8)
    : undefined;
  // WP4: per-companion pillar loadout survives migration. Illegal shapes are
  // dropped (defensive — old saves must never hard-fail on a bad field);
  // the equip intent validates strictly.
  const loadoutV3 =
    unit.loadoutV3 && typeof unit.loadoutV3 === "object"
      && validatePillarLoadout(unit.loadoutV3).length === 0
        ? {
            strike: [...unit.loadoutV3.strike],
            guard: [...unit.loadoutV3.guard],
            status: [...unit.loadoutV3.status],
          }
        : undefined;
  return {
    seed: unit.seed, element, generation, speciesId, stage,
    ...(secondary && secondary !== element ? { secondary } : {}),
    ...(composed ? { composed } : {}),
    ...(passives ? { passives } : {}),
    ...(loadoutV3 ? { loadoutV3 } : {}),
  };
}

function stampRuleset(value: unknown): string {
  if (value === undefined) return RULESET_ID;
  if (typeof value === "string" && value.length > 0) return value;
  invalid();
}

export function validate(raw: unknown): Save {
  if (!raw || typeof raw !== "object") invalid();
  const s = raw as Record<string, unknown>;
  if (s.version !== SAVE_VERSION || typeof s.name !== "string" ||
      !Number.isInteger(s.level) || (s.level as number) < 1 || (s.level as number) > 100 ||
      !Number.isInteger(s.xp) || (s.xp as number) < 0 ||
      !Array.isArray(s.team) || !s.team.length || s.team.length > COLLECTION_SIZE ||
      !s.team.every(identity) ||
      !Array.isArray(s.visited) || !Array.isArray(s.seen)) invalid();
  const team = (s.team as unknown[]).map(stampIdentity);
  const training = readLedger(s.training, team, s.level as number);
  if (!training) invalid();
  const unlocks = readUnlocks(s.unlocks);
  if (!unlocks) invalid();
  const revised = applyPriceRevision(unlocks, s.loadouts, team);
  // WP0-F: trainer passives survive migration. Absent = none equipped.
  let trainerPassives: string[] | undefined;
  if (s.trainerPassives !== undefined) {
    if (!Array.isArray(s.trainerPassives)
        || !s.trainerPassives.every(x => typeof x === "string" && x.length > 0)
        || new Set(s.trainerPassives).size !== s.trainerPassives.length
        || s.trainerPassives.length > 5) invalid();
    trainerPassives = s.trainerPassives as string[];
  }
  return {
    version: SAVE_VERSION,
    ruleset: stampRuleset(s.ruleset),
    name: s.name as string,
    level: s.level as number,
    xp: s.xp as number,
    team,
    visited: s.visited as string[],
    seen: (s.seen as unknown[]).map(migrateAffinity).filter((kind): kind is Kind => !!kind),
    discovery: readDiscovery(s.discovery),
    training,
    loadouts: revised.loadouts,
    unlocks: revised.ledger,
    ...(trainerPassives ? { trainerPassives } : {}),
    homestead: readHomestead(s.homestead),
    gathering: readGathering(s.gathering),
    jobs: readJobs(s.jobs),
  };
}

/// WP4 v1→v2: map one companion's E11 stored loadout into pillars by kind
/// (physical/pulse→strike, guard→guard, status→status). Cap 4 per pillar,
/// dedupe cross-pillar, leftovers dropped (the spec's "journal note" is
/// D-logged in WP4-PLAN — the save has no journal store; drops are
/// deterministic). Absent/unusable → undefined (beginner loadout applies).
function derivePillarLoadoutV3(stored: unknown): PillarLoadout | undefined {
  if (!stored || typeof stored !== "object") return undefined;
  const moves = Array.isArray((stored as { moves?: unknown }).moves)
    ? ((stored as { moves?: unknown[] }).moves as unknown[])
    : [];
  const pillars: PillarLoadout = { strike: [], guard: [], status: [] };
  const seen = new Set<string>();
  for (const raw of moves) {
    if (!raw || typeof raw !== "object") continue;
    const mv = raw as { kind?: unknown; move_id?: unknown };
    const pillar =
      mv.kind === "guard" ? "guard"
      : mv.kind === "status" ? "status"
      : mv.kind === "physical" || mv.kind === "pulse" ? "strike"
      : undefined;
    if (!pillar || typeof mv.move_id !== "string" || mv.move_id.length === 0) continue;
    if (seen.has(mv.move_id)) continue;
    if (pillars[pillar].length >= PILLAR_SLOT_CAP) continue; // leftovers dropped
    seen.add(mv.move_id);
    pillars[pillar].push(mv.move_id);
  }
  return pillars.strike.length || pillars.guard.length || pillars.status.length
    ? pillars
    : undefined;
}

/// The companion's entry in the E11 book (keyed by companionLoadoutKey).
function bookEntryFor(loadouts: unknown, unit: Record<string, unknown>): unknown {
  if (!loadouts || typeof loadouts !== "object") return undefined;
  if (typeof unit.seed !== "number" || typeof unit.element !== "string") return undefined;
  const book = loadouts as Record<string, unknown>;
  return book[companionLoadoutKey({ seed: unit.seed, element: unit.element })];
}

/// Attach derived loadoutV3 to each team identity (WP4 v1→v2 migration).
function withDerivedLoadouts(team: unknown, loadouts: unknown): unknown {
  if (!Array.isArray(team)) return team;
  return team.map(u => {
    if (!u || typeof u !== "object") return u;
    const unit = u as Record<string, unknown>;
    const derived = derivePillarLoadoutV3(bookEntryFor(loadouts, unit));
    return derived ? { ...unit, loadoutV3: derived } : unit;
  });
}

/** Pure: unversioned Expedition saves become the current version. v1 saves
 *  migrate to v2 (loadoutV3 derived from the E11 loadout book). Future
 *  versions throw. */
export function migrate(raw: unknown): Save {
  if (!raw || typeof raw !== "object") invalid();
  const s = raw as Record<string, unknown>;
  if (Object.hasOwn(s, "version")) {
    if (typeof s.version === "number" && s.version > SAVE_VERSION) {
      throw new Error("Unsupported expedition save version");
    }
    if (s.version === 1) {
      // WP4: v1→v2 — derive per-companion pillar loadouts from the E11 book.
      return validate({
        ...s,
        version: SAVE_VERSION,
        team: withDerivedLoadouts(s.team, s.loadouts),
      });
    }
    if (s.version !== SAVE_VERSION) invalid();
    return validate(s);
  }
  return validate({
    version: SAVE_VERSION,
    ruleset: s.ruleset,
    name: s.name,
    level: s.level,
    xp: s.xp,
    team: withDerivedLoadouts(s.team, s.loadouts),
    visited: s.visited,
    seen: s.seen,
    trainerPassives: s.trainerPassives,
    discovery: s.discovery,
    training: s.training,
    loadouts: s.loadouts,
    unlocks: s.unlocks,
    homestead: s.homestead,
    gathering: s.gathering,
    jobs: s.jobs,
  });
}

export function serialize(save: Save): string {
  return JSON.stringify({
    version: SAVE_VERSION,
    ruleset: save.ruleset || RULESET_ID,
    name: save.name,
    level: save.level,
    xp: save.xp,
    team: save.team.map(unit => ({
      seed: unit.seed,
      element: unit.element,
      generation: unit.generation ?? GENERATION_VERSION,
      ...(unit.speciesId ? { speciesId: unit.speciesId } : {}),
      ...(unit.stage ? { stage: unit.stage } : {}),
      ...(unit.secondary ? { secondary: unit.secondary } : {}),
      ...(unit.composed ? { composed: unit.composed } : {}),
      ...(unit.passives ? { passives: unit.passives } : {}),
      // WP4: the pillar loadout rides along on every clone/serialize.
      ...(unit.loadoutV3
        ? {
            loadoutV3: {
              strike: [...unit.loadoutV3.strike],
              guard: [...unit.loadoutV3.guard],
              status: [...unit.loadoutV3.status],
            },
          }
        : {}),
    })),
    visited: save.visited,
    seen: save.seen,
    ...(save.trainerPassives ? { trainerPassives: [...save.trainerPassives] } : {}),
    discovery: cloneDiscovery(save.discovery),
    training: cloneLedger(save.training ?? defaultLedger(save.team, save.level)),
    loadouts: cloneLoadoutBook(save.loadouts),
    unlocks: cloneUnlocks(save.unlocks),
    homestead: cloneHomestead(save.homestead),
    gathering: cloneGathering(save.gathering),
    jobs: cloneJobs(save.jobs),
  });
}

/** Deep copy so callers can stage mutations without touching live state. */
export function cloneSave(save: Save): Save {
  return {
    version: SAVE_VERSION,
    ruleset: save.ruleset || RULESET_ID,
    name: save.name,
    level: save.level,
    xp: save.xp,
    team: save.team.map(unit => ({
      seed: unit.seed,
      element: unit.element,
      generation: unit.generation ?? GENERATION_VERSION,
      ...(unit.speciesId ? { speciesId: unit.speciesId } : {}),
      ...(unit.stage ? { stage: unit.stage } : {}),
      ...(unit.secondary ? { secondary: unit.secondary } : {}),
      ...(unit.composed ? { composed: unit.composed } : {}),
      ...(unit.passives ? { passives: unit.passives } : {}),
      // WP4: the pillar loadout rides along on every clone/serialize.
      ...(unit.loadoutV3
        ? {
            loadoutV3: {
              strike: [...unit.loadoutV3.strike],
              guard: [...unit.loadoutV3.guard],
              status: [...unit.loadoutV3.status],
            },
          }
        : {}),
    })),
    visited: [...save.visited],
    seen: [...save.seen],
    ...(save.trainerPassives ? { trainerPassives: [...save.trainerPassives] } : {}),
    discovery: cloneDiscovery(save.discovery),
    training: cloneLedger(save.training ?? defaultLedger(save.team, save.level)),
    loadouts: cloneLoadoutBook(save.loadouts),
    unlocks: cloneUnlocks(save.unlocks),
    homestead: cloneHomestead(save.homestead),
    gathering: cloneGathering(save.gathering),
    jobs: cloneJobs(save.jobs),
  };
}

/** Keep the ledger aligned with the current team and trainer level. */
export function syncSaveTraining(save: Save): Save {
  save.training = syncLedger(save.training, save.team, save.level);
  return save;
}

/** Reprice stored loadouts when E10 rules change and keep the unlock ledger. */
export function syncSaveUnlocks(save: Save): Save {
  const revised = applyPriceRevision(save.unlocks ?? emptyUnlocks(), save.loadouts, save.team);
  save.unlocks = revised.ledger;
  save.loadouts = revised.loadouts;
  return save;
}

export function syncSaveProgress(save: Save): Save {
  return syncSaveUnlocks(syncSaveTraining(save));
}

export const defaultWrite: SaveWriter = (file, data) => {
  writeFileSync(file, data, "utf8");
};

/** Write a sibling temp file, then rename over the save. Throws on failure. */
export function writeAtomic(file: string, save: Save, write: SaveWriter = defaultWrite): void {
  const tmp = `${file}.tmp`;
  write(tmp, serialize(save));
  renameSync(tmp, file);
}

export function load(file: string): Save {
  if (!existsSync(file)) return emptySave();
  return migrate(JSON.parse(readFileSync(file, "utf8")));
}
