// WP0-A — data-driven passive ability interpreter.
//
// Behavior lives in packages/data/json/passives.json (validated at import by
// @wildloom/data). This module is the single interpreter: it evaluates the
// closed hook/effect/condition vocabularies and applies them at the four
// battle moments the loop calls:
//
//   hitPassiveModifiers  — before/while a move resolves
//   postHitPassives      — after damage is known (contact reactions)
//   endTurnPassives      — per-turn ticks (regen, decay, discharge, buffs)
//   noteDamageTaken      — on-damage triggers (Work Hardening class)
//
// Per-battle memory (one-shots, timed buffs, chain caps, stacks) lives in
// the PassiveRuntime the caller stores next to the CombatantState.
//
// Stacking rules (PASSIVE-REWORK-PLAN v3):
//   - same-family damage bonuses ADD; different families MULTIPLY
//     (grouped per side, so attacker boosts and defender reduction
//     always multiply);
//   - amplifiers scale other passives' effects but never other
//     amplifiers (no recursion; the registry validator also rejects it);
//   - chains trigger at most once per turn (rt.turn + rt.chains).

import { getPassive, type PassiveDef, type PassiveEffect } from "@wildloom/data";
import type {
  AccumulatorKey,
  CombatantState,
  CoreStatKey,
  FieldState,
  MoveInstance,
} from "@wildloom/types";

import { clamp } from "./math";

export type PassiveAbilityId = string;

/// Per-battle runtime state for one combatant.
export interface PassiveRuntime {
  /// One-shot abilities already consumed (e.g. destructive_interference).
  used: Record<string, boolean>;
  /// ability_id -> turns remaining of a timed buff.
  buffs: Record<string, number>;
  /// Battle turn index, set by the battle loop; gates once-per-turn chains.
  turn?: number;
  /// ability_id -> last turn the chain fired.
  chains?: Record<string, number>;
  /// ability_id -> stack count (Momentum, Overload, ...).
  stacks?: Record<string, number>;
  /// Battle-context flags the loop sets (first_hit, vs_wild, solo, ...).
  flags?: Record<string, unknown>;
}

export function newPassiveRuntime(): PassiveRuntime {
  return { used: {}, buffs: {} };
}

export function hasPassive(c: CombatantState, id: PassiveAbilityId): boolean {
  return c.instance.passive_ability_ids.includes(id);
}

export function hasBuff(rt: PassiveRuntime, id: PassiveAbilityId): boolean {
  return (rt.buffs[id] ?? 0) > 0;
}

/// Equipped passive slot count: the v3 baseline of 5 plus slot_add effects.
export function passiveSlotCount(c: CombatantState): number {
  let slots = 5;
  for (const id of c.instance.passive_ability_ids) {
    const def = getPassive(id);
    if (!def) continue;
    for (const eff of effectList(def)) {
      if (eff.kind === "slot_add") slots += Number(eff.value ?? 0);
    }
  }
  return slots;
}

function effectList(def: PassiveDef): PassiveEffect[] {
  if (Array.isArray(def.effects)) return def.effects;
  if (def.effect) return [def.effect];
  return [];
}

/// Does a damage axis apply to this move's channel?
/// physical/special follow the kinetic split; elemental needs an affinity;
/// modality axes need that modality dominant in the active payload.
function axisApplies(axis: unknown, move: MoveInstance | null): boolean {
  if (!move) return false; // damage effects need a move to route through
  switch (axis) {
    case "all":
      return true;
    case "physical":
      return move.kinetic_share > 0.5;
    case "special":
      return move.kinetic_share <= 0.5;
    case "elemental":
      return !!move.primary_affinity;
    case "concussive":
    case "piercing":
    case "slashing": {
      const omega = move.kinetic_share > 0.5 ? move.strike_modalities : move.delivery_modalities;
      return (omega[axis] ?? 0) >= 0.5;
    }
    default:
      return true;
  }
}

interface HitCtx {
  move: MoveInstance | null;
  attacker: CombatantState;
  defender: CombatantState;
  rt: PassiveRuntime;
  side: "attacker" | "defender";
  field?: FieldState;
  damageFrac?: number;
}

function hpFrac(c: CombatantState): number {
  return c.instance.s_max > 0 ? c.current_s / c.instance.s_max : 0;
}

function familyCounts(c: CombatantState): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const id of c.instance.passive_ability_ids) {
    const def = getPassive(id);
    if (def) counts[def.family] = (counts[def.family] ?? 0) + 1;
  }
  return counts;
}

/// Evaluate a `when` condition object. Unknown keys never fire (the
/// registry validator rejects them at load; this is the runtime guard).
function condMet(when: Record<string, unknown> | undefined, ctx: HitCtx): boolean {
  if (!when) return true;
  const holder = ctx.side === "attacker" ? ctx.attacker : ctx.defender;
  const foe = ctx.side === "attacker" ? ctx.defender : ctx.attacker;
  for (const [key, val] of Object.entries(when)) {
    switch (key) {
      case "affinity":
        if (ctx.move?.primary_affinity !== val) return false;
        break;
      case "category":
        if (ctx.move?.category !== val) return false;
        break;
      case "stab": {
        const aff = ctx.move?.primary_affinity;
        if (!aff || (holder.instance.affinity_emphasis[aff] ?? 0) < 0.5) return false;
        break;
      }
      case "no_statuses":
        if (holder.active_statuses.length !== 0) return false;
        break;
      case "kinetic_dominant":
        if (!(ctx.move !== null && ctx.move.kinetic_share > 0.5)) return false;
        break;
      case "first_hit":
        if (ctx.rt.flags?.first_hit !== true) return false;
        break;
      case "turn_1":
        if (ctx.rt.turn !== 1) return false;
        break;
      case "hp_below":
        if (!(hpFrac(holder) * 100 < Number(val))) return false;
        break;
      case "target_hp_below":
        if (!(hpFrac(foe) * 100 < Number(val))) return false;
        break;
      case "target_full_hp":
        if (!(hpFrac(foe) >= 1)) return false;
        break;
      case "target_higher_level":
        if (!(foe.instance.level > holder.instance.level)) return false;
        break;
      case "vs_wild":
        if (ctx.rt.flags?.vs_wild !== true) return false;
        break;
      case "vs_trainer":
        if (ctx.rt.flags?.vs_trainer !== true) return false;
        break;
      case "solo":
        if (ctx.rt.flags?.solo !== true) return false;
        break;
      case "target_status":
        if (foe.active_statuses.length === 0) return false;
        break;
      case "target_status_id":
        if (!foe.active_statuses.some(s => s.status_id === val)) return false;
        break;
      case "target_status_count":
        if (foe.active_statuses.length < Number(val)) return false;
        break;
      case "target_accum":
      case "own_accum": {
        const spec = val as { key: string; above?: number; below?: number };
        const target = key === "target_accum" ? foe : holder;
        const u = (target.accumulators as Record<string, number>)[spec.key] ?? 0;
        if (spec.above !== undefined && !(u > spec.above)) return false;
        if (spec.below !== undefined && !(u < spec.below)) return false;
        break;
      }
      case "used_setup_last_turn":
        if (ctx.rt.flags?.used_setup !== true) return false;
        break;
      case "blocked_last_turn":
        if (ctx.rt.flags?.blocked !== true) return false;
        break;
      case "just_switched_in":
        if (ctx.rt.flags?.switched_in !== true) return false;
        break;
      case "different_element_than_last": {
        const last = ctx.rt.flags?.last_element;
        if (last === undefined || last === ctx.move?.primary_affinity) return false;
        break;
      }
      case "target_guarding":
        if (ctx.rt.flags?.target_guarding !== true) return false;
        break;
      case "family_count_gte": {
        const counts = Object.values(familyCounts(holder));
        if ((counts.length ? Math.max(...counts) : 0) < Number(val)) return false;
        break;
      }
      case "other_family_count":
        if (Object.keys(familyCounts(holder)).length < 2) return false;
        break;
      case "ko_count":
        if (Number(ctx.rt.flags?.ko_count ?? 0) < 1) return false;
        break;
      case "hp_missing_10":
        if (Math.floor((1 - hpFrac(holder)) * 10) < 1) return false;
        break;
      case "multi_hit_move":
        if (ctx.rt.flags?.multi_hit !== true) return false;
        break;
      case "curve_peak_late":
        if (ctx.rt.flags?.curve_peak_late !== true) return false;
        break;
      case "field_luminance_above":
        if (!((ctx.field?.luminance ?? 0) * 100 > Number(val))) return false;
        break;
      case "damage_frac_above":
        if (!((ctx.damageFrac ?? 0) * 100 > Number(val))) return false;
        break;
      case "incoming":
        if (ctx.side !== "defender") return false;
        break;
      case "incoming_affinity":
        if (ctx.side !== "defender" || ctx.move?.primary_affinity !== val) return false;
        break;
      case "buff":
        if (!hasBuff(ctx.rt, String(val))) return false;
        break;
      case "target_has_your_status": {
        const name = ctx.attacker.instance.instance_id.split(":")[0];
        if (!foe.active_statuses.some(s => s.source_move_id?.startsWith(name ?? ""))) return false;
        break;
      }
      default:
        return false;
    }
  }
  return true;
}

/// Amplifier scale applied to one effect of `def` while held by `holder`.
/// Amplifiers scale other passives but never other amplifiers (recursion
/// guard mirrors the registry validator). `requires` gates legend amps.
function ampScale(def: PassiveDef, effect: PassiveEffect, holder: CombatantState): number {
  if (def.family === "amplifier") return 1;
  let pct = 0;
  for (const ampId of holder.instance.passive_ability_ids) {
    const amp = getPassive(ampId);
    if (!amp) continue;
    for (const ae of effectList(amp)) {
      const isAmpEffect =
        (ae.kind === "amp_family" && ae.family === def.family) ||
        (ae.kind === "amp_effect" && Array.isArray(ae.effects) && ae.effects.includes(effect.kind)) ||
        (ae.kind === "amp_passive_damage" && effect.kind === "damage_mult");
      if (!isAmpEffect) continue;
      const requires = ae.requires;
      if (typeof requires === "string" && !holder.instance.passive_ability_ids.includes(requires)) continue;
      pct += Number(ae.pct ?? 0);
    }
  }
  return 1 + pct / 100;
}

export interface PassiveHitModifiers {
  /// Added to move.pierce before resolution.
  pierce_boost: number;
  /// Multiplied into the defender's damage taken.
  damage_mult: number;
  /// Multiplied into the attacker's hit chance (evasion).
  accuracy_mult: number;
  /// True when an ability fully negates this hit.
  negate: boolean;
  /// Multiplier applied to the move's fracture impulse.
  fracture_impulse_mult: number;
  logs: string[];
  /// Flat damage added per hit (Might/Focus class).
  damage_flat: number;
  /// Per-key impulse multipliers you deal (Conduit class).
  impulse_mults: Partial<Record<AccumulatorKey, number>>;
  /// Accumulator impulses your hit adds to the target (Flow class).
  target_impulses: Partial<Record<AccumulatorKey, number>>;
  /// Self impulses you take on the hit (Overclock class).
  self_impulses: Partial<Record<AccumulatorKey, number>>;
  /// Stat mods your hit applies to the target (Glare/Dread class).
  target_stat_mods: Array<{ stat: CoreStatKey; value: number; turns?: number }>;
  /// Crit chance added (Fortune class).
  crit_add: number;
  /// Priority tiers added (First Strike/Swift Judgment class).
  priority_boost: number;
}

interface SideRun {
  c: CombatantState;
  foe: CombatantState;
  rt: PassiveRuntime;
  side: "attacker" | "defender";
}

function runSides(
  move: MoveInstance | null,
  attacker: CombatantState,
  defender: CombatantState,
  atkRt: PassiveRuntime,
  defRt: PassiveRuntime,
  field: FieldState | undefined,
  damageFrac: number | undefined,
  visit: (side: SideRun, id: string, def: PassiveDef, eff: PassiveEffect, ctx: HitCtx, scale: number) => void,
): void {
  const sides: SideRun[] = [
    { c: attacker, foe: defender, rt: atkRt, side: "attacker" },
    { c: defender, foe: attacker, rt: defRt, side: "defender" },
  ];
  for (const s of sides) {
    for (const id of s.c.instance.passive_ability_ids) {
      const def = getPassive(id);
      if (!def) continue;
      for (const eff of effectList(def)) {
        const ctx: HitCtx = { move, attacker, defender, rt: s.rt, side: s.side, field, damageFrac };
        const scale = ampScale(def, eff, s.c);
        visit(s, id, def, eff, ctx, scale);
      }
    }
  }
}

/// Modifiers contributed by both sides' passives while a move resolves.
export function hitPassiveModifiers(
  move: MoveInstance,
  attacker: CombatantState,
  defender: CombatantState,
  attackerRt: PassiveRuntime,
  defenderRt: PassiveRuntime,
  field?: FieldState,
): PassiveHitModifiers {
  const out: PassiveHitModifiers = {
    pierce_boost: 0,
    damage_mult: 1,
    accuracy_mult: 1,
    negate: false,
    fracture_impulse_mult: 1,
    logs: [],
    damage_flat: 0,
    impulse_mults: {},
    target_impulses: {},
    self_impulses: {},
    target_stat_mods: [],
    crit_add: 0,
    priority_boost: 0,
  };
  // Same-family damage bonuses add; families (per side) multiply.
  const groups = new Map<string, number>();

  const addDamagePct = (side: string, family: string, pct: number) => {
    const key = `${side}:${family}`;
    groups.set(key, (groups.get(key) ?? 0) + pct);
  };

  const applyEffect = (
    s: SideRun, id: string, def: PassiveDef, eff: PassiveEffect, ctx: HitCtx, scale: number,
  ) => {
    const kind = eff.kind;
    // Chain triggers fire at most once per battle turn.
    if (kind === "chain_trigger") {
      if (s.rt.turn !== undefined && s.rt.chains?.[id] === s.rt.turn) return;
      const when = eff.when as Record<string, unknown> | undefined;
      if (!condMet(when, ctx)) return;
      s.rt.chains ??= {};
      s.rt.chains[id] = s.rt.turn ?? 0;
      const inner = eff.chain_effect as PassiveEffect | undefined;
      if (inner) applyEffect(s, id, def, inner, ctx, scale);
      return;
    }
    // Hit-time damage-taken buffs gate on the buff being active, not on the
    // trigger's `when` (that condition belongs to noteDamageTaken).
    const isHitTimeBuff =
      kind === "stat_buff" && eff.stat === "damage_taken" && eff.apply_at !== "end_turn";
    if (!isHitTimeBuff && !condMet(eff.when as Record<string, unknown> | undefined, ctx)) return;

    switch (kind) {
      case "damage_mult": {
        if (eff.once === true && s.rt.used[id]) break;
        if (!axisApplies(eff.axis, ctx.move)) break;
        const pct = Number(eff.pct ?? 0) * scale;
        if (pct !== 0) {
          addDamagePct(s.side, def.family, pct);
          out.logs.push(def.display_name);
        }
        if (eff.once === true) s.rt.used[id] = true;
        break;
      }
      case "damage_flat":
        if (!axisApplies(eff.axis, ctx.move)) break;
        out.damage_flat += Number(eff.value ?? 0) * scale;
        break;
      case "resist_mult": {
        const aff = eff.affinity;
        const moveAff = ctx.move?.primary_affinity;
        if (s.side === "defender" && (aff === "all" || aff === moveAff)) {
          out.damage_mult *= 1 - Number(eff.pct ?? 0) / 100;
          out.logs.push(def.display_name);
        }
        break;
      }
      case "accuracy_mod":
        if (s.side === "attacker") out.accuracy_mult *= 1 + Number(eff.value ?? 0) / 100;
        break;
      case "accuracy_mult_def":
        if (s.side === "defender") {
          out.accuracy_mult *= 1 + Number(eff.pct ?? 0) / 100;
          out.logs.push(def.display_name);
        }
        break;
      case "evasion_add":
        if (s.side === "defender") out.accuracy_mult *= 1 - Number(eff.pct ?? 0) / 100;
        break;
      case "pierce_add":
        if (s.side === "attacker") out.pierce_boost += Number(eff.value ?? 0) * scale;
        break;
      case "crit_add":
        if (s.side === "attacker") out.crit_add += Number(eff.value ?? 0) * scale;
        break;
      case "priority_add":
        if (s.side === "attacker") out.priority_boost += Number(eff.value ?? 0);
        break;
      case "impulse_mult": {
        if (s.side !== "attacker") break;
        const pct = Number(eff.pct ?? 0) * scale;
        const key = eff.key as string;
        if (key === "all") {
          out.fracture_impulse_mult *= 1 + pct / 100;
          for (const k of ["fracture", "heat_load", "wetness", "charge_buildup", "cryo_load",
            "corrosion", "radiation", "sonic_stress", "ionization", "magnetic_flux",
            "compression", "bio_resonance", "concussion", "laceration"] as AccumulatorKey[]) {
            out.impulse_mults[k] = (out.impulse_mults[k] ?? 1) * (1 + pct / 100);
          }
        } else {
          out.impulse_mults[key as AccumulatorKey] =
            (out.impulse_mults[key as AccumulatorKey] ?? 1) * (1 + pct / 100);
          if (key === "fracture") out.fracture_impulse_mult *= 1 + pct / 100;
        }
        break;
      }
      case "impulse_add": {
        if (s.side !== "attacker") break;
        const key = eff.key as AccumulatorKey;
        out.target_impulses[key] = (out.target_impulses[key] ?? 0) + Number(eff.value ?? 0) * scale;
        break;
      }
      case "self_impulse": {
        if (s.side !== "attacker") break;
        const key = eff.key as AccumulatorKey;
        out.self_impulses[key] = (out.self_impulses[key] ?? 0) + Number(eff.value ?? 0);
        break;
      }
      case "contact_impulse":
        // Handled in postHitPassives (needs damage fraction + contact flag).
        break;
      case "negate": {
        if (s.side !== "defender") break;
        if (eff.once === true && s.rt.used[id]) break;
        if (eff.affinity !== undefined && eff.affinity !== ctx.move?.primary_affinity) break;
        out.negate = true;
        if (eff.once === true) s.rt.used[id] = true;
        out.logs.push(def.display_name);
        break;
      }
      case "nullify_first": {
        if (s.side !== "defender") break;
        if (eff.once === true && s.rt.used[id]) break;
        out.damage_mult *= 0;
        if (eff.once === true) s.rt.used[id] = true;
        out.logs.push(def.display_name);
        break;
      }
      case "stat_buff": {
        // Timed damage-taken buffs active at hit time (Work Hardening).
        // apply_at "end_turn" buffs are applied by their own damage effect.
        if (eff.stat !== "damage_taken" || eff.apply_at === "end_turn") break;
        if (s.side !== "defender") break;
        if (!hasBuff(s.rt, id)) break;
        out.damage_mult *= Number(eff.mult ?? 1);
        out.logs.push(def.display_name);
        break;
      }
      case "target_stat_mod": {
        if (s.side !== "attacker") break;
        out.target_stat_mods.push({
          stat: eff.stat as CoreStatKey,
          value: Number(eff.value ?? 0),
          turns: eff.turns === undefined ? undefined : Number(eff.turns),
        });
        break;
      }
      case "stack_damage": {
        if (s.side !== "attacker") break;
        const stacks = s.rt.stacks?.[id] ?? 0;
        if (stacks <= 0) break;
        const cap = eff.max === undefined ? stacks : Math.min(stacks, Number(eff.max));
        const pct = Number(eff.pct ?? 0) * cap * scale;
        if (pct !== 0) addDamagePct(s.side, def.family, pct);
        break;
      }
      default:
        // Curve/status/world/meta effects are applied by their owning
        // systems (composer, status loop, host) or are data-only for now.
        break;
    }
  };

  runSides(move, attacker, defender, attackerRt, defenderRt, field, undefined, applyEffect);

  for (const pct of groups.values()) out.damage_mult *= 1 + pct / 100;
  return out;
}

export interface PassivePostHit {
  /// Impulses applied to the attacker after a contact hit.
  attacker_impulses: Partial<Record<AccumulatorKey, number>>;
  logs: string[];
}

/// Contact reactions fired after damage is known. `damageFrac` is the
/// fraction of the defender's s_max that was lost.
export function postHitPassives(
  move: MoveInstance,
  damageFrac: number,
  attacker: CombatantState,
  defender: CombatantState,
): PassivePostHit {
  const out: PassivePostHit = { attacker_impulses: {}, logs: [] };
  if (!move.contact) return out;

  runSides(
    move, attacker, defender, newPassiveRuntime(), newPassiveRuntime(), undefined, damageFrac,
    (s, id, def, eff, ctx) => {
      if (eff.kind !== "contact_impulse") return;
      if (s.side !== "defender") return;
      if (!condMet(eff.when as Record<string, unknown> | undefined, ctx)) return;
      const key = eff.key as AccumulatorKey;
      out.attacker_impulses[key] = (out.attacker_impulses[key] ?? 0) + Number(eff.value ?? 0);
      out.logs.push(def.display_name);
    },
  );
  return out;
}

export interface PassiveEndTurn {
  /// Stamina recovered this turn (negative = self damage).
  heal: number;
  logs: string[];
  /// Set when a threshold discharge should fire a free surge.
  arc_discharge: boolean;
}

/// Per-turn passive ticks. Call once per combatant per turn, after
/// integrateTurn. Mutates the runtime (buff countdown, buff application)
/// and the combatant's accumulators (decay, discharge).
export function endTurnPassives(
  c: CombatantState,
  rt: PassiveRuntime,
  field: FieldState,
): PassiveEndTurn {
  const out: PassiveEndTurn = { heal: 0, logs: [], arc_discharge: false };

  // Timed buffs count down first (parity with the legacy loop order).
  for (const key of Object.keys(rt.buffs)) {
    rt.buffs[key] = Math.max(0, (rt.buffs[key] ?? 0) - 1);
  }

  const ctx: HitCtx = { move: null, attacker: c, defender: c, rt, side: "attacker", field };

  for (const id of c.instance.passive_ability_ids) {
    const def = getPassive(id);
    if (!def) continue;
    for (const eff of effectList(def)) {
      const scale = ampScale(def, eff, c);
      if (!condMet(eff.when as Record<string, unknown> | undefined, ctx)) continue;
      switch (eff.kind) {
        case "regen_pct": {
          if (c.current_s >= c.instance.s_max) break;
          const heal = Math.round(c.instance.s_max * (Number(eff.pct ?? 0) / 100) * scale);
          if (heal > 0) {
            out.heal += heal;
            out.logs.push(def.display_name);
          }
          break;
        }
        case "self_damage_pct": {
          const burn = Math.round(c.instance.s_max * (Number(eff.pct ?? 0) / 100) * scale);
          if (burn > 0) {
            out.heal -= burn;
            out.logs.push(def.display_name);
          }
          break;
        }
        case "decay_mult": {
          const mult = Number(eff.mult ?? 1);
          const key = eff.key as string;
          const accs = c.accumulators as unknown as Record<string, number>;
          const keys = key === "all" ? Object.keys(accs) : [key];
          for (const k of keys) {
            if (accs[k] === undefined) continue;
            accs[k] = clamp(accs[k] * mult, 0, 1);
          }
          break;
        }
        case "threshold_discharge": {
          const key = eff.key as AccumulatorKey;
          if ((c.accumulators[key] ?? 0) > Number(eff.above ?? 1)) {
            out.arc_discharge = true;
            c.accumulators[key] = Number(eff.reset ?? 0);
            out.logs.push(def.display_name);
          }
          break;
        }
        case "stat_buff": {
          if (eff.apply_at !== "end_turn") break;
          rt.buffs[id] = Number(eff.turns ?? 1);
          break;
        }
        default:
          break;
      }
    }
  }

  // Regen cannot overheal past s_max.
  if (out.heal > 0) {
    out.heal = Math.min(out.heal, Math.max(0, c.instance.s_max - c.current_s));
  }
  return out;
}

/// Called by the battle loop when the defender takes damage (on-damage
/// triggers: Work Hardening class).
export function noteDamageTaken(
  c: CombatantState,
  rt: PassiveRuntime,
  damageFrac: number,
): void {
  const ctx: HitCtx = {
    move: null, attacker: c, defender: c, rt, side: "attacker", damageFrac,
  };
  for (const id of c.instance.passive_ability_ids) {
    const def = getPassive(id);
    if (!def) continue;
    for (const eff of effectList(def)) {
      if (eff.kind !== "stat_buff") continue;
      if (eff.stat !== "damage_taken") continue;
      if (eff.apply_at !== undefined && eff.apply_at !== "on_damage") continue;
      if (!condMet(eff.when as Record<string, unknown> | undefined, ctx)) continue;
      rt.buffs[id] = Number(eff.turns ?? 1);
    }
  }
}

/// Passive stat modifiers for effective-stats integration: flat additions
/// and percentage multipliers from stat_flat/stat_pct effects.
export function passiveStatMods(
  c: CombatantState,
): { flat: Partial<Record<CoreStatKey, number>>; mult: Partial<Record<CoreStatKey, number>> } {
  const flat: Partial<Record<CoreStatKey, number>> = {};
  const mult: Partial<Record<CoreStatKey, number>> = {};
  const ctx: HitCtx = { move: null, attacker: c, defender: c, rt: newPassiveRuntime(), side: "attacker" };
  for (const id of c.instance.passive_ability_ids) {
    const def = getPassive(id);
    if (!def) continue;
    for (const eff of effectList(def)) {
      if (eff.kind !== "stat_flat" && eff.kind !== "stat_pct") continue;
      if (!condMet(eff.when as Record<string, unknown> | undefined, ctx)) continue;
      const stat = eff.stat as CoreStatKey;
      const scale = ampScale(def, eff, c);
      if (eff.kind === "stat_flat") {
        flat[stat] = (flat[stat] ?? 0) + Number(eff.value ?? 0) * scale;
      } else {
        mult[stat] = (mult[stat] ?? 1) * (1 + (Number(eff.pct ?? 0) * scale) / 100);
      }
    }
  }
  return { flat, mult };
}