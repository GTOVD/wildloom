// WP0-E — derive passive balance magnitudes (and status bases) from source data.
// Run from the repo root:  node --import tsx tools/derive-passive-values.mts
//
// Reads:
//   packages/data/json/balance_values.json   (reference anchors + magnitude_model
//                                             + status_model; these are hand-tuned)
//   packages/data/json/passives.json         (the passive catalog)
//   packages/data/json/status_conditions.json(status effects)
//
// Writes back balance_values.json, filling ONLY the derived `status_bases` and
// `passives` sections. reference / magnitude_model / status_model are preserved.
//
// Magnitude = expected combat impact in "stress points" over the reference
// battle. Stress-mapped kinds (damage/resist/regen) scale off the `reference`
// block so they share one absolute scale; other kinds use the magnitude_model
// per-unit coefficients. Conditional effects are discounted by focus/trigger
// shares. This is a STARTING model — Thomas fine-tunes coefficients by hand and
// re-runs this tool; nothing here gates live behaviour.

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const json = (p: string) =>
  JSON.parse(readFileSync(join(root, "packages/data/json", p), "utf8"));

const balance = json("balance_values.json") as Record<string, any>;
const passives = json("passives.json") as Record<string, any>;
const statuses = json("status_conditions.json") as Record<string, any>;

const R = balance.reference;
const M = balance.magnitude_model;
const SM = balance.status_model;

// ---------------------------------------------------------------------------
// Reference-derived scales.
// ---------------------------------------------------------------------------
const S_LANDED = R.incoming_stress_per_turn * R.battle_turns * R.hit_share; // stress landed over the battle
const HITS = R.battle_turns * R.hit_share; // landed hits over the battle

// ---------------------------------------------------------------------------
// Status bases (WP1 §3, simplified): DoT integral + incoming amplification +
// mitigation + action denial. Offensive stat mods are not priced yet (WP3).
// ---------------------------------------------------------------------------
const defensive = new Set<string>(SM.defensive_stats);
const statusBases: Record<string, number> = {};
for (const [id, s] of Object.entries(statuses)) {
  if (id.startsWith("_")) continue;
  const st = s as Record<string, any>;
  const dot = (st.dot_per_turn ?? 0) * (st.duration_turns ?? 0) * SM.stress_per_stress_unit;
  let incoming = 0;
  for (const k of Object.values(st.incoming_mods ?? {})) {
    incoming += Math.abs((k as number) - 1) * SM.amplify_points_per_unit * SM.incoming_element_share;
  }
  let mitigation = 0;
  let offense = 0;
  for (const [stat, mult] of Object.entries(st.stat_mods ?? {})) {
    const delta = Math.abs((mult as number) - 1);
    if (defensive.has(stat)) mitigation += delta * SM.mitigation_points_per_unit;
    else offense += delta * SM.mitigation_points_per_unit * (SM.offense_stat_mod_weight ?? 0.35);
  }
  const accuracy = Math.abs(((st.accuracy_mod ?? 1) as number) - 1) * (SM.status_accuracy_per_unit ?? 40);
  const denial =
    ((st.skip_turn_chance ?? 0) + (st.fail_move_chance ?? 0)) * SM.action_denial_points;
  statusBases[id] =
    Math.round((dot + incoming + mitigation + offense + accuracy + denial) * 10) / 10;
}
const statusIds = Object.keys(statusBases);
const avgStatusBase =
  statusIds.reduce((s, id) => s + statusBases[id]!, 0) / Math.max(1, statusIds.length);

// ---------------------------------------------------------------------------
// Passive magnitude.
// ---------------------------------------------------------------------------
function axisFactor(axis: unknown): number {
  switch (axis) {
    case "all": return 1.0;
    case "elemental": return 0.85; // applies to nearly every affinity move
    case "physical":
    case "special": return 0.5; // channel-gated
    case "concussive":
    case "piercing":
    case "slashing": return 0.4; // modality-gated
    default: return 0.5;
  }
}

function statWeight(stat: unknown): number {
  switch (stat) {
    case "stamina": return 1.0;
    case "physical_mitigation":
    case "special_mitigation": return 0.9;
    case "damage_taken":
    case "physical_offense":
    case "special_offense": return 0.8;
    case "initiative":
    case "precision": return 0.6;
    default: return 0.7;
  }
}

function conditionShare(when: unknown): number {
  if (!when || typeof when !== "object") return 1.0;
  const w = when as Record<string, unknown>;
  // Element/category focus conditions: the passive is used with its element ~half
  // the time in a focused build.
  if ("affinity" in w || "category" in w || "stab" in w || "different_element_than_last" in w) {
    return R.focus_share;
  }
  return R.conditional_share;
}

function statusBaseFor(id: unknown): number {
  if (typeof id === "string" && statusBases[id] !== undefined) return statusBases[id]!;
  return avgStatusBase; // "all" or unknown -> average
}

function effectMagnitude(e: Record<string, any>): number {
  const kind = e.kind as string;
  const pct = typeof e.pct === "number" ? e.pct : 0;
  const value = typeof e.value === "number" ? e.value : 0;
  switch (kind) {
    // --- stress-mapped (reference-scaled) ---
    case "damage_mult": return (pct / 100) * S_LANDED * axisFactor(e.axis);
    case "damage_flat": return value * HITS * axisFactor(e.axis);
    case "resist_mult": return (pct / 100) * S_LANDED;
    case "resist_adaptive": return (pct / 100) * S_LANDED * 0.5;
    case "regen_pct": return (pct / 100) * R.s_max_reference * R.battle_turns * 0.5;
    case "self_damage_pct": return -((pct / 100) * R.s_max_reference * R.battle_turns * 0.5);
    // --- status ---
    case "status_amp": return (pct / 100) * statusBaseFor(e.status) * M.status_amp_mult;
    case "status_duration": return Math.abs((e.delta ?? e.turns) ?? 0) * M.status_duration_per_turn;
    case "status_resist_add": return value * M.status_resist_per_point;
    case "status_uncurable": return M.status_uncurable_points;
    // --- accumulator ---
    case "impulse_add": return value * HITS * M.impulse_add_per_unit;
    case "impulse_mult": return (pct / 100) * M.impulse_mult_base;
    case "self_impulse": return -value * M.impulse_add_per_unit * 0.5;
    case "threshold_discharge": return M.threshold_discharge_points;
    case "threshold_shift": return Math.abs(pct) * M.threshold_shift_per_pct;
    case "decay_mult": return Math.abs((e.mult ?? 1) - 1) * M.decay_per_mult_point;
    // --- tempo / utility ---
    case "accuracy_mod": return value * M.accuracy_per_point;
    case "accuracy_mult_def": return pct * M.accuracy_per_point;
    case "evasion_add": return pct * M.evasion_per_pct;
    case "evasion_stack": return pct * M.evasion_stack_per_pct * (e.max ?? 3);
    case "crit_add": return value * M.crit_per_point;
    case "priority_add": return value * M.priority_per_point;
    case "pierce_add": return value * M.pierce_per_point;
    case "cooldown_mult": return Math.abs(pct) * M.cooldown_per_pct;
    // --- stats ---
    case "stat_flat": return value * M.stat_flat_per_point;
    case "stat_pct": return pct * M.stat_pct_per_pct * statWeight(e.stat);
    case "stat_buff": return M.stat_buff_points * ((e.turns ?? 2) / 2);
    case "guard_mult": return pct * M.guard_per_pct;
    case "target_stat_mod": return Math.abs(value) * M.target_stat_per_point;
    // --- curve ---
    case "curve_amp": return pct * M.curve_amp_per_pct;
    case "curve_amplitude": return pct * M.curve_amplitude_per_pct;
    case "curve_extend": return (e.turns ?? 0) * M.curve_extend_per_turn;
    // --- amplifiers (nominal: they scale other passives, not themselves) ---
    case "amp_family":
    case "amp_effect":
    case "amp_passive_damage": return pct * M.amp_per_pct;
    // --- stacks / temp ---
    case "stack_damage": return pct * M.stack_damage_per_pct * (e.max ?? 5);
    case "temp_damage_buff": return M.temp_damage_buff_points;
    // --- one-shot defensive (flat: once-per-battle baked in) ---
    case "negate": return M.negate_points;
    case "nullify_first": return M.nullify_first_points;
    case "survive": return M.survive_points;
    // --- meta / structural ---
    case "slot_add": return M.slot_add_points;
    case "xp_mult": return pct * M.xp_marks_per_pct;
    case "marks_mult": return pct * M.xp_marks_per_pct;
    case "marks_add": return value * M.marks_add_per_point;
    case "world": return M.world_points; // non-combat
    case "chain_trigger": {
      const inner = e.chain_effect && typeof e.chain_effect === "object"
        ? effectMagnitude(e.chain_effect) : 0;
      return inner * R.trigger_share;
    }
    default: return 0; // unpriced kind — flagged in the table
  }
}

function passiveMagnitude(def: Record<string, any>): { magnitude: number; formula: string } {
  const defs: Record<string, any>[] = [];
  if (Array.isArray(def.effects)) defs.push(...def.effects);
  else if (def.effect) defs.push(def.effect);
  let total = 0;
  const parts: string[] = [];
  for (const e of defs) {
    const share = conditionShare(e.when);
    const mag = effectMagnitude(e) * share;
    total += mag;
    parts.push(`${e.kind}${share < 1 ? ` ×${share.toFixed(2)}` : ""}`);
  }
  return { magnitude: Math.round(total * 10) / 10, formula: parts.join(" + ") || "no effect" };
}

// ---------------------------------------------------------------------------
// Compute + write back (derived sections only).
// ---------------------------------------------------------------------------
const passivesOut: Record<string, { magnitude: number; formula: string }> = {};
for (const [id, def] of Object.entries(passives)) {
  if (id.startsWith("_")) continue;
  const d = def as Record<string, any>;
  const { magnitude, formula } = passiveMagnitude(d);
  passivesOut[id] = { magnitude, formula };
}

balance.status_bases = statusBases;
balance.passives = passivesOut;
writeFileSync(
  join(root, "packages/data/json", "balance_values.json"),
  JSON.stringify(balance, null, 2) + "\n",
  "utf8",
);

// ---------------------------------------------------------------------------
// Review table (sorted by magnitude, descending).
// ---------------------------------------------------------------------------
const rows = Object.entries(passivesOut)
  .map(([id, v]) => ({ id, ...v, family: (passives[id] as any).family }))
  .sort((a, b) => b.magnitude - a.magnitude);

console.log(`Derived ${rows.length} passive magnitudes + ${statusIds.length} status bases.`);
console.log(`\nStatus bases: ${statusIds.map((id) => `${id}=${statusBases[id]}`).join(", ")}`);
console.log(`(avg status base = ${avgStatusBase.toFixed(1)})\n`);
console.log("Top 15 by magnitude:");
for (const r of rows.slice(0, 15)) {
  console.log(`  ${r.magnitude.toString().padStart(6)}  ${r.id.padEnd(18)} [${r.family}]  ${r.formula}`);
}
console.log("\nBottom 10:");
for (const r of rows.slice(-10)) {
  console.log(`  ${r.magnitude.toString().padStart(6)}  ${r.id.padEnd(18)} [${r.family}]  ${r.formula}`);
}
const unpriced = rows.filter((r) => r.magnitude === 0 && r.family !== "world");
if (unpriced.length) {
  console.log(`\nWARNING: ${unpriced.length} non-world passives priced at 0 (unpriced kind?): ${unpriced.map((r) => r.id).join(", ")}`);
}