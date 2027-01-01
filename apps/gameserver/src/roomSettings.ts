// WP0-G — room-creation settings: a level cap and a passive-slot cap.
//
// The host picks both caps at room creation; they persist with the room
// (a small JSON book in the expedition saves directory) so joiners see them
// in the `ready` payload before entering. Caps only ever tighten the flat
// defaults (level 100, slots 5) — see DECISIONS.md D7.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { RoomSettings } from "@wildloom/protocol";

export const ROOM_SETTINGS_FILE = "room-settings.json";

/** Flat defaults before any host picks (matches PASSIVE_SLOT_BASE / max level). */
export const DEFAULT_ROOM_SETTINGS: RoomSettings = { levelCap: 100, slotCap: 5 };

export const ROOM_LEVEL_CAP_MAX = 100;
/** 6 = the lg_boundless ceiling; rooms may cap lower but never above. */
export const ROOM_SLOT_CAP_MAX = 6;

export class RoomSettingsError extends Error {}

/** Validate host-picked caps. Throws RoomSettingsError on bad input. */
export function validateRoomSettings(raw: { levelCap?: unknown; slotCap?: unknown }): RoomSettings {
  const { levelCap, slotCap } = raw;
  if (!Number.isInteger(levelCap) || (levelCap as number) < 1 || (levelCap as number) > ROOM_LEVEL_CAP_MAX) {
    throw new RoomSettingsError(`Level cap must be a whole number between 1 and ${ROOM_LEVEL_CAP_MAX}.`);
  }
  if (!Number.isInteger(slotCap) || (slotCap as number) < 1 || (slotCap as number) > ROOM_SLOT_CAP_MAX) {
    throw new RoomSettingsError(`Slot cap must be a whole number between 1 and ${ROOM_SLOT_CAP_MAX}.`);
  }
  return { levelCap: levelCap as number, slotCap: slotCap as number };
}

/** D7: creature levels used in this room's battles/spawns clamp to the cap. */
export function clampRoomLevel(level: number, settings: RoomSettings): number {
  return Math.min(level, settings.levelCap);
}

export function readRoomSettings(directory: string): RoomSettings {
  const file = join(directory, ROOM_SETTINGS_FILE);
  if (!existsSync(file)) return { ...DEFAULT_ROOM_SETTINGS };
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as { levelCap?: unknown; slotCap?: unknown };
    return validateRoomSettings(raw);
  } catch {
    // A corrupt book never bricks hosting — fall back to defaults.
    return { ...DEFAULT_ROOM_SETTINGS };
  }
}

export function writeRoomSettings(directory: string, settings: RoomSettings): void {
  writeFileSync(join(directory, ROOM_SETTINGS_FILE), `${JSON.stringify(settings, null, 2)}\n`, "utf8");
}