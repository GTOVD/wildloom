// @wildloom/data — passive ability catalog (WP0-A, PASSIVE-REWORK-PLAN v3).
//
// passives.json is the single source of truth for passive behavior. This
// module loads it, validates it at import time, and exposes typed accessors.
// The combat package interprets the entries; nothing here decides outcomes.

import passivesJson from "../json/passives.json" with { type: "json" };

export const PASSIVE_HOOKS = [
  "on_hit", "on_contact", "end_turn", "threshold_cross", "one_shot",
  "aura", "conditional", "chain", "amp", "meta",
] as const;
export type PassiveHook = (typeof PASSIVE_HOOKS)[number];

export const PASSIVE_FAMILIES = [
  "elemental", "stat", "modality", "accumulator", "status", "curve",
  "situational", "utility", "world", "amplifier", "chain", "domination",
  "legend", "legacy",
] as const;
export type PassiveFamily = (typeof PASSIVE_FAMILIES)[number];

export const PASSIVE_EFFECT_KINDS = [
  "damage_mult", "damage_flat", "resist_mult", "resist_adaptive",
  "accuracy_mod", "accuracy_mult_def", "evasion_add", "evasion_stack",
  "pierce_add", "crit_add", "priority_add", "impulse_add", "impulse_mult",
  "self_impulse", "contact_impulse", "negate", "nullify_first", "survive",
  "regen_pct", "self_damage_pct", "decay_mult", "threshold_discharge",
  "threshold_shift", "stat_flat", "stat_pct", "stat_buff", "guard_mult",
  "status_amp", "status_duration", "status_uncurable", "status_resist_add",
  "target_stat_mod", "curve_amp", "curve_amplitude", "curve_extend",
  "amp_family", "amp_effect", "amp_passive_damage", "stack_damage",
  "temp_damage_buff", "slot_add", "cooldown_mult", "xp_mult", "marks_add",
  "marks_mult", "world", "recruit_xp", "chain_trigger",
] as const;
export type PassiveEffectKind = (typeof PASSIVE_EFFECT_KINDS)[number];

/// Top-level keys allowed inside a `when` condition object.
export const PASSIVE_CONDITION_KEYS = [
  "affinity", "category", "stab", "no_statuses", "kinetic_dominant",
  "first_hit", "turn_1", "hp_below", "target_hp_below", "target_full_hp",
  "target_higher_level", "vs_wild", "vs_trainer", "solo", "target_status",
  "target_status_id", "target_status_count", "target_accum", "own_accum",
  "used_setup_last_turn", "blocked_last_turn", "just_switched_in",
  "different_element_than_last", "target_guarding", "family_count_gte",
  "other_family_count", "ko_count", "hp_missing_10", "multi_hit_move",
  "curve_peak_late", "field_luminance_above", "damage_frac_above",
  "incoming", "incoming_affinity", "buff", "target_has_your_status",
] as const;

export interface PassiveEffect {
  kind: PassiveEffectKind;
  [key: string]: unknown;
}

export const PASSIVE_OWNERS = ["creature", "trainer"] as const;
export type PassiveOwner = (typeof PASSIVE_OWNERS)[number];

export interface PassiveDef {
  display_name: string;
  family: PassiveFamily;
  hook: PassiveHook;
  effect?: PassiveEffect;
  effects?: PassiveEffect[];
  physics_note: string;
  cost_hint: number;
  legacy?: boolean;
  /** WP0-F: who may equip this passive. Absent means "creature". */
  owner?: PassiveOwner;
}

export type PassiveRegistry = Record<string, PassiveDef>;

function effectsOf(entry: Record<string, unknown>): unknown[] {
  if (Array.isArray(entry.effects)) return entry.effects;
  if (entry.effect) return [entry.effect];
  return [];
}

/** Validate a raw registry shape. Throws naming the offending id/key.
 * Exported so tests can feed mutated copies. */
export function validatePassiveRegistry(raw: unknown): PassiveRegistry {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("passives.json must be an object");
  }
  const out: PassiveRegistry = {};
  for (const [id, entryRaw] of Object.entries(raw as Record<string, unknown>)) {
    if (id.startsWith("_")) continue;
    const entry = entryRaw as Record<string, unknown>;
    const problems: string[] = [];
    if (typeof entry.display_name !== "string" || !entry.display_name) problems.push("display_name");
    if (!PASSIVE_FAMILIES.includes(entry.family as PassiveFamily)) problems.push(`family "${String(entry.family)}"`);
    if (!PASSIVE_HOOKS.includes(entry.hook as PassiveHook)) problems.push(`hook "${String(entry.hook)}"`);
    if (typeof entry.cost_hint !== "number" || !Number.isFinite(entry.cost_hint) || entry.cost_hint < 0) problems.push("cost_hint");
    if (typeof entry.physics_note !== "string" || !entry.physics_note) problems.push("physics_note");
    if (entry.owner !== undefined && !PASSIVE_OWNERS.includes(entry.owner as PassiveOwner)) problems.push(`owner "${String(entry.owner)}"`);

    const effects = effectsOf(entry);
    if (effects.length === 0) problems.push("effect or effects required");
    for (const eRaw of effects) {
      if (!eRaw || typeof eRaw !== "object") { problems.push("effect must be an object"); continue; }
      const e = eRaw as Record<string, unknown>;
      if (!PASSIVE_EFFECT_KINDS.includes(e.kind as PassiveEffectKind)) {
        problems.push(`effect kind "${String(e.kind)}"`);
        continue;
      }
      if (e.kind === "amp_family") {
        // No recursion: an amplifier may never amplify other amplifiers.
        if (e.family === "amplifier") problems.push("amp recursion: amplifier cannot target amplifier family");
        if (typeof e.family !== "string" || !PASSIVE_FAMILIES.includes(e.family as PassiveFamily)) problems.push(`amp_family target "${String(e.family)}"`);
      }
      if (e.kind === "amp_effect") {
        const targets = Array.isArray(e.effects) ? e.effects : [];
        if (targets.length === 0) problems.push("amp_effect requires effects[]");
        for (const t of targets) {
          if (!PASSIVE_EFFECT_KINDS.includes(t as PassiveEffectKind)) problems.push(`amp_effect target "${String(t)}"`);
        }
      }
      if (e.when !== undefined) {
        if (!e.when || typeof e.when !== "object") problems.push("when must be an object");
        else {
          for (const key of Object.keys(e.when as Record<string, unknown>)) {
            if (!PASSIVE_CONDITION_KEYS.includes(key as (typeof PASSIVE_CONDITION_KEYS)[number])) {
              problems.push(`unknown condition key "${key}"`);
            }
          }
        }
      }
    }
    if (problems.length > 0) {
      throw new Error(`passives.json "${id}": ${problems.join(", ")}`);
    }
    out[id] = entry as unknown as PassiveDef;
  }
  return out;
}

const registry: PassiveRegistry = validatePassiveRegistry(passivesJson);

/// All passive definitions keyed by id.
export function getPassiveRegistry(): PassiveRegistry {
  return registry;
}

export function getPassive(id: string): PassiveDef | undefined {
  return registry[id];
}

export interface PassiveEntry extends PassiveDef { id: string }

/// Every passive, sorted by id (stable for UI and tests).
export function listPassives(): PassiveEntry[] {
  return Object.keys(registry).sort().map(id => ({ id, ...registry[id]! }));
}

/// The retired §18 sixteen, kept as data until the WP0-D pool rewrite.
export function listLegacyPassives(): PassiveEntry[] {
  return listPassives().filter(p => p.legacy === true);
}

/// WP0-F: trainer-owned ids. Creature picks reject these; trainers may not
/// equip creature-only passives. Flat 5 cap (no slot_add for trainers).
export const TRAINER_PASSIVE_IDS = [
  "ut_scholar", "ut_scav", "ut_mentor", "ut_trail", "ut_forage",
  "ut_garden", "ut_luck", "ut_nav", "lg_enlightened",
] as const;

/// Non-legacy catalog entries (the player-facing 171).
export function listCatalogPassives(): PassiveEntry[] {
  return listPassives().filter(p => p.legacy !== true);
}