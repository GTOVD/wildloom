/** E14 Open Arena wire contract. Temporary teams at a fixed level with every
 * catalog option available. Leaving the format never writes earned collection
 * or training. Live combat still uses the four arcade actions. */

import type { Kind } from "./expedition";
import type { ExpeditionAxisPoints } from "./expeditionTraining";
import type { ExpeditionLoadoutView } from "./expeditionLoadout";
import type { ExpeditionMoveTemplateId } from "./expeditionMoves";
import type { Companion } from "./expedition";

export const OPEN_ARENA_FORMAT = "open-arena" as const;
/** Everyone in Open Arena fights at this level, independent of earned trainer level. */
export const OPEN_ARENA_LEVEL = 50;
export const OPEN_ARENA_TEAM_SIZE = 3;
export const OPEN_ARENA_MESSAGE_BYTES = 4096;

export type ArenaTraitOption = {
  id: string;
  name: string;
  family: Kind;
  benefit: string;
  drawback: string;
};

export type ArenaCatalogEntry = {
  element: Kind;
  name: string;
  unit: Companion;
  traits: ArenaTraitOption[];
};

export type ArenaTrainingView = {
  seed: number;
  trained: ExpeditionAxisPoints;
  unspent: number;
  granted: number;
  cap: number;
};

export type ArenaMemberView = {
  element: Kind;
  unit: Companion;
  loadout: ExpeditionLoadoutView;
  trait?: ArenaTraitOption;
  training: ArenaTrainingView;
};

export type ArenaOptionsView = {
  species: Kind[];
  moves: ExpeditionMoveTemplateId[];
  traits: ArenaTraitOption[];
  loadoutBudget: number;
  training: true;
};

export type ArenaView = {
  format: typeof OPEN_ARENA_FORMAT;
  level: typeof OPEN_ARENA_LEVEL;
  teamSize: typeof OPEN_ARENA_TEAM_SIZE;
  catalog: ArenaCatalogEntry[];
  team: ArenaMemberView[];
  options: ArenaOptionsView;
};

export type ArenaIntent =
  | { t: "arena-enter" }
  | { t: "arena-team"; elements: Kind[] }
  | { t: "arena-loadout"; index: number; preset: "beginner" | "custom"; moves?: unknown[]; total?: number }
  | { t: "arena-trait"; index: number; trait: string | null }
  | { t: "arena-train"; index: number; trained: unknown; unspent: unknown }
  | { t: "arena-practice" }
  | { t: "arena-forfeit" }
  | { t: "arena-leave" };

export function isArenaIntent(t: unknown): t is ArenaIntent["t"] {
  return typeof t === "string" && t.startsWith("arena-");
}
