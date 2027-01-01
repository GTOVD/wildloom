"use client";

// WP0-C — journal passive selection UI. The host (passiveLoadout.ts) is the
// source of truth; this editor mirrors its rules client-side (5 slots +
// Boundless, no duplicates, catalog-only) and sends the `passives` intent.

import { useMemo, useState } from "react";
import {
  listCatalogPassives, type PassiveDef, type PassiveEffect, type PassiveEntry,
} from "@wildloom/data";
import type { Companion, Intent } from "@wildloom/protocol";

type Send = (msg: Intent) => void;

const BASE_SLOTS = 5;

function effectsOf(def: PassiveDef): PassiveEffect[] {
  if (Array.isArray(def.effects)) return def.effects;
  if (def.effect) return [def.effect];
  return [];
}

/** Open slot count for a selection: base 5 plus any slot_add (Boundless). */
function slotCap(ids: string[], byId: Map<string, PassiveEntry>): number {
  let cap = BASE_SLOTS;
  for (const id of ids) {
    const def = byId.get(id);
    if (!def) continue;
    for (const eff of effectsOf(def)) {
      if (eff.kind === "slot_add") cap += Number(eff.value ?? 0);
    }
  }
  return cap;
}

// ---------------------------------------------------------------------------
// Display-only descriptions. The interpreter in @wildloom/combat decides
// outcomes; these lines just help players read the catalog.
// ---------------------------------------------------------------------------

function describeWhen(when: unknown): string {
  if (!when || typeof when !== "object") return "";
  const w = when as Record<string, unknown>;
  const parts: string[] = [];
  const num = (v: unknown): number | undefined => (typeof v === "number" ? v : undefined);
  if (typeof w.affinity === "string") parts.push(`with ${w.affinity} moves`);
  if (typeof w.category === "string") parts.push(`on ${w.category} moves`);
  if (w.stab) parts.push("on STAB moves");
  if (w.no_statuses) parts.push("while you have no statuses");
  if (w.kinetic_dominant) parts.push("on physical-dominant moves");
  if (w.first_hit) parts.push("on your first hit");
  if (w.turn_1) parts.push("on turn 1");
  const hp = num(w.hp_below); if (hp !== undefined) parts.push(`below ${hp}% HP`);
  const thp = num(w.target_hp_below); if (thp !== undefined) parts.push(`foe below ${thp}% HP`);
  if (w.target_full_hp) parts.push("foe at full HP");
  if (w.target_higher_level) parts.push("vs higher-level foes");
  if (w.vs_wild) parts.push("vs wild creatures");
  if (w.vs_trainer) parts.push("vs trainers");
  if (w.solo) parts.push("when fighting solo");
  if (w.target_status) parts.push("foe has a status");
  if (typeof w.target_status_id === "string") parts.push(`foe is ${w.target_status_id}`);
  const tsc = num(w.target_status_count); if (tsc !== undefined) parts.push(`foe has ${tsc}+ statuses`);
  for (const [key, label] of [["target_accum", "foe"], ["own_accum", "you"]] as const) {
    const spec = w[key] as { key?: string; above?: number; below?: number } | undefined;
    if (spec?.key) {
      if (spec.above !== undefined) parts.push(`${label} ${spec.key} above ${spec.above}`);
      if (spec.below !== undefined) parts.push(`${label} ${spec.key} below ${spec.below}`);
    }
  }
  if (w.used_setup_last_turn) parts.push("after setting up last turn");
  if (w.blocked_last_turn) parts.push("after blocking last turn");
  if (w.just_switched_in) parts.push("right after switching in");
  if (w.different_element_than_last) parts.push("with a different element than your last move");
  if (w.target_guarding) parts.push("foe is guarding");
  const fc = num(w.family_count_gte); if (fc !== undefined) parts.push(`${fc}+ passive families`);
  if (w.other_family_count) parts.push("varied passive families");
  const ko = num(w.ko_count); if (ko !== undefined) parts.push(`${ko}+ KOs`);
  if (w.hp_missing_10) parts.push("per 10% HP missing");
  if (w.multi_hit_move) parts.push("on multi-hit moves");
  if (w.curve_peak_late) parts.push("late in the curve");
  const lum = num(w.field_luminance_above); if (lum !== undefined) parts.push("in bright light");
  const dmg = num(w.damage_frac_above); if (dmg !== undefined) parts.push(`after taking ${dmg}%+ HP damage`);
  if (w.incoming) parts.push("when hit");
  if (typeof w.incoming_affinity === "string") parts.push(`vs ${w.incoming_affinity} hits`);
  if (typeof w.buff === "string") parts.push(`while ${w.buff} is active`);
  if (w.target_has_your_status) parts.push("foe carries your status");
  return parts.length ? ` (${parts.join(", ")})` : "";
}

function describeEffect(e: PassiveEffect): string {
  const num = (v: unknown): number | undefined => (typeof v === "number" ? v : undefined);
  const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
  const pct = num(e.pct) ?? 0;
  const value = num(e.value) ?? 0;
  const when = describeWhen(e.when);
  switch (e.kind) {
    case "damage_mult": return `${pct}% ${str(e.axis) ?? "all"} damage${when}`;
    case "damage_flat": return `+${value} flat ${str(e.axis) ?? "all"} damage per hit${when}`;
    case "resist_mult": return `${pct}% less damage from ${str(e.affinity) ?? "all"} elements`;
    case "resist_adaptive": return `${pct}% less damage from the last element that hit you`;
    case "accuracy_mod": return `${value}% more accuracy${when}`;
    case "accuracy_mult_def": return `${pct}% harder to hit`;
    case "evasion_add": return `+${pct}% evasion${when}`;
    case "evasion_stack": return `+${pct}% evasion per stack (max ${num(e.max) ?? "?"})${when}`;
    case "pierce_add": return `+${value} pierce${when}`;
    case "crit_add": return `+${pct}% crit chance${when}`;
    case "priority_add": return `+${value} move priority${when}`;
    case "impulse_add": return `your hits add ${value} ${str(e.key) ?? "stress"} to the target${when}`;
    case "impulse_mult": return `${pct}% more ${str(e.key) ?? "all"} stress you apply${when}`;
    case "self_impulse": return `your attacks add ${value} ${str(e.key) ?? "stress"} to yourself${when}`;
    case "contact_impulse": return `attackers that touch you gain ${value} ${str(e.key) ?? "stress"}`;
    case "negate": return `negates one ${str(e.affinity) ?? ""} move per battle${e.once ? " (once)" : ""}`;
    case "nullify_first": return "the first hit each battle deals 0 damage to you";
    case "survive": return `once per battle, survive a fatal hit at ${pct}% HP`;
    case "regen_pct": return `recover ${pct}% max HP per turn${when}`;
    case "self_damage_pct": return `lose ${pct}% max HP per turn${when}`;
    case "decay_mult": return `${pct}% change to how fast ${str(e.key) ?? "all"} stress fades`;
    case "threshold_discharge": return `discharges ${str(e.key) ?? "stress"} above ${num(e.above) ?? "?"}, resetting it`;
    case "threshold_shift": return `threshold bars trigger ${pct}% differently`;
    case "stat_flat": return `+${value} ${str(e.stat) ?? "stat"}${when}`;
    case "stat_pct": return `${pct}% ${str(e.stat) ?? "stat"}${when}`;
    case "stat_buff": return `${str(e.stat) ?? "stat"} ×${num(e.mult) ?? 1} for ${num(e.turns) ?? "?"} turns${when}`;
    case "guard_mult": return `${pct}% guard coverage`;
    case "status_amp": return `your ${str(e.status) ?? "status"} effects are ${pct}% stronger`;
    case "status_duration": return `${str(e.status) ?? "status"} lasts ${num(e.turns) ?? 0} turn(s) longer`;
    case "status_uncurable": return "your statuses can't be cured early";
    case "status_resist_add": return `+${value} resistance to statuses`;
    case "target_stat_mod": return `foe ${str(e.stat) ?? "stat"} ${value}${num(e.turns) !== undefined ? ` for ${num(e.turns)} turns` : ""}`;
    case "curve_amp": return `${pct}% more stress from ${str(e.shape) ?? "all"} delivery curves`;
    case "curve_amplitude": return `${pct}% ${str(e.shape) ?? "all"} curve amplitude`;
    case "curve_extend": return `${str(e.shape) ?? "all"} curves last ${num(e.turns) ?? 0} turn(s) longer`;
    case "amp_family": return `${str(e.family) ?? "other"} passives are ${pct}% stronger`;
    case "amp_effect": return `${Array.isArray(e.effects) ? e.effects.join(", ") : "some"} effects are ${pct}% stronger`;
    case "amp_passive_damage": return `passive damage bonuses are ${pct}% stronger`;
    case "stack_damage": return `+${pct}% damage per ${str(e.per) ?? "stack"} (max ${num(e.max) ?? "∞"})`;
    case "temp_damage_buff": return `${pct}% damage for ${num(e.turns) ?? "?"} turns`;
    case "slot_add": return `+${value} passive slot`;
    case "cooldown_mult": return `cooldowns ${pct}% (negative = shorter)`;
    case "xp_mult": return `${pct}% XP`;
    case "marks_add": return `+${value} marks`;
    case "marks_mult": return `${pct}% marks`;
    case "world": return `${str(e.world_effect) ?? "overworld"} +${value} (non-combat)`;
    case "chain_trigger": {
      const inner = e.chain_effect && typeof e.chain_effect === "object"
        ? describeEffect(e.chain_effect as PassiveEffect) : "an effect";
      return `when ${describeWhen(e.when).replace(/[()]/g, "") || "triggered"}: ${inner}`;
    }
    default: return `${e.kind}${when}`;
  }
}

function describePassive(def: PassiveDef): string {
  return effectsOf(def).map(describeEffect).filter(Boolean).join(" · ");
}

// ---------------------------------------------------------------------------

export function PassiveSpecEditor({ unit, index, send, close, roomSlotCap }: {
  unit: Companion; index: number; send: Send; close: () => void;
  /** WP0-G: room slot cap — tightens the local cap when the room allows fewer. */
  roomSlotCap?: number;
}) {
  const catalog = useMemo(() => listCatalogPassives(), []);
  const byId = useMemo(() => new Map(catalog.map(p => [p.id, p])), [catalog]);
  const families = useMemo(
    () => [...new Set(catalog.map(p => p.family))].sort() as string[],
    [catalog],
  );
  const [draft, setDraft] = useState<string[]>(() => unit.passives ?? []);
  const [family, setFamily] = useState("all");
  const [notice, setNotice] = useState<string>();

  // WP0-G: the room cap wins when it is lower than the build's open slots.
  const cap = Math.min(slotCap(draft, byId), roomSlotCap ?? Infinity);
  const shown = family === "all" ? catalog : catalog.filter(p => p.family === family);

  const toggle = (id: string) => {
    setNotice(undefined);
    const has = draft.includes(id);
    if (!has && draft.length >= cap) {
      setNotice("All passive slots are full — remove one first.");
      return;
    }
    setDraft(has ? draft.filter(x => x !== id) : [...draft, id]);
  };

  return <div>
    <h2>Passive specs · {unit.name}</h2>
    <p>Equip up to {cap} passives from the catalog{roomSlotCap !== undefined
      ? ` — this room allows at most ${roomSlotCap} slots per companion` : ""}.
      Wild-caught creatures arrive with random picks — every one of them is
      changeable here. Respec is free; the host validates every save.</p>

    <h3>Equipped · {draft.length}/{cap}</h3>
    <div className="row" role="status" aria-label={`${draft.length} of ${cap} passive slots used`}>
      {draft.length === 0
        ? <em>None equipped.</em>
        : draft.map(id => {
          const def = byId.get(id);
          return <button key={id} type="button" onClick={() => toggle(id)}
            aria-label={`Remove ${def?.display_name ?? id}`}>
            {def?.display_name ?? id} ×
          </button>;
        })}
    </div>
    {notice && <p role="alert">{notice}</p>}

    <h3>Catalog</h3>
    <div className="row">
      <label>Family{" "}
        <select value={family} onChange={e => setFamily(e.target.value)} aria-label="Filter by family">
          <option value="all">All</option>
          {families.map(f => <option key={f} value={f}>{f}</option>)}
        </select>
      </label>
      <span>{shown.length} shown</span>
    </div>

    <ul style={{ listStyle: "none", padding: 0, maxHeight: 340, overflowY: "auto" }}>
      {shown.map(p => {
        const equipped = draft.includes(p.id);
        const full = !equipped && draft.length >= cap;
        return <li key={p.id} className="entry" style={{ padding: "6px 0" }}>
          <div className="row">
            <button type="button" onClick={() => toggle(p.id)} disabled={full}
              aria-pressed={equipped} aria-label={`${equipped ? "Remove" : "Equip"} ${p.display_name}`}>
              {equipped ? "Remove" : "Equip"}
            </button>
            <b>{p.display_name}</b>
            <small>{p.family}</small>
            <small title="Reference value — not yet an equip constraint" style={{ opacity: 0.55 }}>
              {p.cost_hint} pts
            </small>
          </div>
          <div>{describePassive(p)}</div>
          <details className="details"><summary>why</summary><p>{p.physics_note}</p></details>
        </li>;
      })}
    </ul>

    <div className="row">
      <button type="button" className="gold" onClick={() => send({ t: "passives", index, ids: draft })}>
        Save picks
      </button>
      <button type="button" onClick={() => { setDraft([]); send({ t: "passives", index, ids: [] }); setNotice(undefined); }}>
        Respec
      </button>
      <button type="button" onClick={close}>Close</button>
    </div>
  </div>;
}