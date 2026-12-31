"use client";

import { useMemo, useState } from "react";
import { assembleDisplayName } from "@wildloom/combat";
import { frames } from "@wildloom/data";
import {
  AFFINITY_DISPLAY_NAME, AFFINITY_IDS, type Companion, type Intent, type Kind,
} from "@wildloom/protocol";
import type { MoveInstance } from "@wildloom/types";

type Send = (msg: Intent) => void;

const FRAME_IDS = Object.keys(frames.frames);
const CATEGORIES = ["strike", "surge", "true", "field", "reactive", "channel", "resonance", "catalyst"] as const;

function frameOf(id: string) {
  return frames.frames[id as keyof typeof frames.frames] as unknown as {
    category: string; display_seed: string;
    default_omega: { concussive: number; piercing: number; slashing: number } | null;
    kinetic_share_band: [number, number];
    base_power_band: [number, number];
    accuracy_band: [number, number];
    pierce_band: [number, number];
    frame_max_eta: number;
    outcome_default: { alpha: number; beta: number; gamma: number; phi: number; psi: number };
  };
}

const BUDGET_KEYS = [
  "endurance_share", "status_guard_shred_share", "status_delivery_share",
  "utility_field_share", "utility_pressure_share",
] as const;

/** Set one outcome share; scale the others so the budget still sums to 1. */
function rebalanceBudget(move: MoveInstance, key: (typeof BUDGET_KEYS)[number], value: number): Partial<MoveInstance> {
  const fixed = Math.max(0, Math.min(1, value));
  const others = BUDGET_KEYS.filter(k => k !== key);
  const rest = 1 - fixed;
  const otherSum = others.reduce((sum, k) => sum + move[k], 0);
  const patch: Partial<MoveInstance> = { [key]: fixed };
  if (otherSum <= 0) {
    for (const k of others) patch[k] = rest / others.length;
  } else {
    for (const k of others) patch[k] = (move[k] / otherSum) * rest;
  }
  return patch;
}

function draftFrom(unit: Companion, slot: number, frameId: string): MoveInstance {
  const frame = frameOf(frameId);
  const omega = frame.default_omega ?? { concussive: 1 / 3, piercing: 1 / 3, slashing: 1 / 3 };
  return {
    move_id: `${unit.speciesId ?? "003"}:slot${slot}`,
    frame_id: frameId,
    system_display_title: "",
    category: frame.category as MoveInstance["category"],
    kinetic_share: frame.kinetic_share_band[0],
    strike_modalities: omega,
    delivery_modalities: omega,
    primary_affinity: unit.element,
    secondary_affinity: unit.secondary,
    blend_eta: 0,
    base_power: frame.base_power_band[0],
    accuracy: frame.accuracy_band[0],
    cooldown_turns: 1,
    pierce: frame.pierce_band[0],
    endurance_share: frame.outcome_default.alpha,
    status_guard_shred_share: frame.outcome_default.beta,
    status_delivery_share: frame.outcome_default.gamma,
    utility_field_share: frame.outcome_default.phi,
    utility_pressure_share: frame.outcome_default.psi,
    status_payloads: [],
    accumulator_impulses: {},
    passive_hooks: [],
    infusion_coeffs: {},
    priority_tier: 0,
    contact: frame.category === "strike",
    tags: [],
    patch_hash: "draft",
  };
}

export function AbilityComposer({ unit, index, send, close }: {
  unit: Companion; index: number; send: Send; close: () => void;
}) {
  const [slot, setSlot] = useState(0);
  const [frameId, setFrameId] = useState("slam");
  const [move, setMove] = useState(() => draftFrom(unit, 0, "slam"));
  const title = useMemo(() => {
    try { return assembleDisplayName({ ...move, system_display_title: "" }); }
    catch { return "Untitled move"; }
  }, [move]);
  const frame = frameOf(frameId);
  const framesInCategory = FRAME_IDS.filter(id => frameOf(id).category === frame.category);

  const patch = (next: Partial<MoveInstance>) => setMove(current => ({ ...current, ...next }));

  return <div>
    <h2>Ability creator · {unit.name}</h2>
    <p>Beginner fights still use Strike and Guard. Composed moves replace the generated set when you save a slot. The host clamps every knob.</p>
    <p>Generated set: {(unit.moves ?? []).map(item => item.title).join(", ") || "none yet"}.</p>
    <div className="row">
      <label>Slot
        <select value={slot} onChange={e => setSlot(Number(e.target.value))}>
          {[0, 1, 2, 3].map(value => <option key={value} value={value}>{value + 1}</option>)}
        </select>
      </label>
    </div>
    <h3>1 · Category</h3>
    <select value={frame.category} onChange={e => {
      const next = FRAME_IDS.find(id => frameOf(id).category === e.target.value) ?? "slam";
      setFrameId(next);
      setMove(draftFrom(unit, slot, next));
    }}>
      {CATEGORIES.map(category => <option key={category} value={category}>{category}</option>)}
    </select>
    <h3>2 · Frame</h3>
    <select value={frameId} onChange={e => { setFrameId(e.target.value); setMove(draftFrom(unit, slot, e.target.value)); }}>
      {framesInCategory.map(id => <option key={id} value={id}>{frameOf(id).display_seed}</option>)}
    </select>
    <h3>3 · Affinity</h3>
    <div className="row">
      <select value={move.primary_affinity ?? unit.element} onChange={e => patch({ primary_affinity: e.target.value as Kind })}>
        {AFFINITY_IDS.map(id => <option key={id} value={id}>{AFFINITY_DISPLAY_NAME[id]}</option>)}
      </select>
      <select value={move.secondary_affinity ?? ""} onChange={e => patch({ secondary_affinity: (e.target.value || undefined) as Kind | undefined })}>
        <option value="">No secondary</option>
        {AFFINITY_IDS.filter(id => id !== move.primary_affinity).map(id => <option key={id} value={id}>{AFFINITY_DISPLAY_NAME[id]}</option>)}
      </select>
      <label>Blend {move.blend_eta.toFixed(2)}
        <input type="range" min={0} max={frame.frame_max_eta} step={0.01} value={move.blend_eta}
          onChange={e => patch({ blend_eta: Number(e.target.value) })}/>
      </label>
    </div>
    <h3>4 · Payload split</h3>
    <label>Physical {move.kinetic_share.toFixed(2)} · Special {(1 - move.kinetic_share).toFixed(2)}
      <input type="range" min={frame.kinetic_share_band[0]} max={frame.kinetic_share_band[1]} step={0.01}
        value={move.kinetic_share} onChange={e => patch({ kinetic_share: Number(e.target.value) })}/>
    </label>
    <label>Concussive
      <input type="range" min={0} max={1} step={0.05} value={move.strike_modalities.concussive}
        onChange={e => {
          const concussive = Number(e.target.value);
          const rest = Math.max(0, 1 - concussive);
          patch({ strike_modalities: { concussive, piercing: rest / 2, slashing: rest / 2 } });
        }}/>
    </label>
    <label>Pierce {move.pierce.toFixed(2)}
      <input type="range" min={frame.pierce_band[0]} max={frame.pierce_band[1]} step={0.01}
        value={move.pierce} onChange={e => patch({ pierce: Number(e.target.value) })}/>
    </label>
    <h3>5 · Potency</h3>
    <label>Power {move.base_power}
      <input type="range" min={frame.base_power_band[0]} max={frame.base_power_band[1]} step={1}
        value={move.base_power} onChange={e => patch({ base_power: Number(e.target.value) })}/>
    </label>
    <label>Accuracy {move.accuracy}
      <input type="range" min={frame.accuracy_band[0]} max={frame.accuracy_band[1]} step={1}
        value={move.accuracy} onChange={e => patch({ accuracy: Number(e.target.value) })}/>
    </label>
    <h3>6 · Outcome budget</h3>
    <p>The five shares must sum to 1.00. Moving one slider rebalances the others.</p>
    {([
      ["endurance_share", "Endurance"],
      ["status_guard_shred_share", "Guard shred"],
      ["status_delivery_share", "Status"],
      ["utility_field_share", "Field"],
      ["utility_pressure_share", "Pressure"],
    ] as const).map(([key, label]) => (
      <label key={key}>{label} {move[key].toFixed(2)}
        <input type="range" min={0} max={1} step={0.01} value={move[key]}
          onChange={e => patch(rebalanceBudget(move, key, Number(e.target.value)))}/>
      </label>
    ))}
    <h3>7 · Effects</h3>
    <p>Contact {move.contact ? "yes" : "no"}. Accumulators follow the chosen affinity after contact.</p>
    <p><b>{title}</b></p>
    <div className="row">
      <button type="button" className="gold" onClick={() => send({ t: "compose", index, slot, move: { ...move, system_display_title: title } })}>Save slot</button>
      <button type="button" onClick={close}>Close</button>
    </div>
  </div>;
}
