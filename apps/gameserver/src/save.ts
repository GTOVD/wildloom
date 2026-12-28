import { existsSync, readFileSync } from "node:fs";
import { COLLECTION_SIZE, species, type Kind } from "@wildloom/protocol";
import type { Identity } from "./ecology.js";

export const SAVE_VERSION = 1;

export type Save = {
  version: typeof SAVE_VERSION;
  name: string;
  level: number;
  xp: number;
  team: Identity[];
  visited: string[];
  seen: Kind[];
};

const invalid = () => {
  throw new Error("Invalid expedition save");
};

export function emptySave(): Save {
  return { version: SAVE_VERSION, name: "", level: 5, xp: 0, team: [], visited: [], seen: [] };
}

function identity(value: unknown): value is Identity {
  if (!value || typeof value !== "object") return false;
  const unit = value as Identity;
  return Number.isInteger(unit.seed) && Object.hasOwn(species, unit.element);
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
  return {
    version: SAVE_VERSION,
    name: s.name as string,
    level: s.level as number,
    xp: s.xp as number,
    team: s.team as Identity[],
    visited: s.visited as string[],
    seen: s.seen as Kind[],
  };
}

/** Pure: unversioned Expedition saves become version 1. Future versions throw. */
export function migrate(raw: unknown): Save {
  if (!raw || typeof raw !== "object") invalid();
  const s = raw as Record<string, unknown>;
  if (Object.hasOwn(s, "version")) {
    if (typeof s.version === "number" && s.version > SAVE_VERSION) {
      throw new Error("Unsupported expedition save version");
    }
    if (s.version !== SAVE_VERSION) invalid();
    return validate(s);
  }
  return validate({
    version: SAVE_VERSION,
    name: s.name,
    level: s.level,
    xp: s.xp,
    team: s.team,
    visited: s.visited,
    seen: s.seen,
  });
}

export function serialize(save: Save): string {
  return JSON.stringify({
    version: SAVE_VERSION,
    name: save.name,
    level: save.level,
    xp: save.xp,
    team: save.team,
    visited: save.visited,
    seen: save.seen,
  });
}

export function load(file: string): Save {
  if (!existsSync(file)) return emptySave();
  return migrate(JSON.parse(readFileSync(file, "utf8")));
}
