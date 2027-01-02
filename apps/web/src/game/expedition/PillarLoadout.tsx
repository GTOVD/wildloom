"use client";

// WP5 Step 4 — the 3-pillar × 4-slot submenu. Strike/Guard/Status tabs, four
// slot cards each, equip from the owned-move supply (composed ∪ E11 book),
// sends `loadout_v3` intents; the host validates and echoes the journal back.
import { useState } from "react";
import { PILLAR_NAMES, PILLAR_SLOT_CAP, type PillarLoadout } from "@wildloom/types";
import type { Companion, Intent } from "@wildloom/protocol";

type Send = (msg: Intent) => void;
type Pillar = "strike" | "guard" | "status";
export type OwnedMoveView = { move_id: string; title: string; kind: string; carrier?: boolean };

const PILLAR_HINT: Record<Pillar, string> = {
  strike: "Slams, blasts and other damage dealers.",
  guard: "Braces, wards and absorb shells.",
  status: "Poisons, burns, mends and hexes.",
};

export function PillarLoadoutPanel({ unit, index, loadout, owned, send, close }: {
  unit: Companion;
  index: number;
  loadout?: PillarLoadout | null;
  owned: OwnedMoveView[];
  send: Send;
  close: () => void;
}) {
  const [pillar, setPillar] = useState<Pillar>("strike");
  const [picks, setPicks] = useState<Record<number, string>>({});
  const slots = loadout?.[pillar] ?? [];
  const equipped = new Set(slots);
  const available = owned.filter(move => !equipped.has(move.move_id));
  const titleOf = (id: string) => owned.find(move => move.move_id === id)?.title ?? id;
  const total = PILLAR_NAMES.reduce((sum, name) => sum + (loadout?.[name]?.length ?? 0), 0);

  return <div>
    <h2>Pillar loadout · {unit.name}</h2>
    <p>Strike, Guard and Status each hold up to {PILLAR_SLOT_CAP} moves — {total}/{PILLAR_NAMES.length * PILLAR_SLOT_CAP} equipped.
      With custom moves live, battle actions resolve through these slots; slot 1 is the default pick.</p>
    <div className="row" role="tablist" aria-label="Pillars">
      {PILLAR_NAMES.map(name => <button key={name} type="button" role="tab" aria-selected={pillar === name}
        className={pillar === name ? "gold" : undefined}
        onClick={() => setPillar(name as Pillar)}>
        {name[0]!.toUpperCase() + name.slice(1)} · {loadout?.[name as Pillar]?.length ?? 0}/{PILLAR_SLOT_CAP}
      </button>)}
    </div>
    <p>{PILLAR_HINT[pillar]}</p>
    {Array.from({ length: PILLAR_SLOT_CAP }, (_, slot) => {
      const moveId = slots[slot];
      return <div className="row" key={`${pillar}-${slot}`}>
        <b>Slot {slot + 1}</b>
        {moveId !== undefined ? <>
          <span>{titleOf(moveId)}{owned.find(move => move.move_id === moveId)?.carrier ? " · built" : ""}</span>
          <button type="button" aria-label={`Remove ${titleOf(moveId)} from ${pillar} slot ${slot + 1}`}
            onClick={() => send({ t: "loadout_v3", index, pillar, slot, move_id: null })}>Remove</button>
        </> : slot === slots.length ? <>
          <select aria-label={`Move for ${pillar} slot ${slot + 1}`} value={picks[slot] ?? ""}
            onChange={e => setPicks(current => ({ ...current, [slot]: e.target.value }))}>
            <option value="">Choose a move…</option>
            {available.map(move => <option key={move.move_id} value={move.move_id}>{move.title} · {move.kind}</option>)}
          </select>
          <button type="button" disabled={!picks[slot]}
            onClick={() => {
              const moveId = picks[slot];
              if (!moveId) return;
              send({ t: "loadout_v3", index, pillar, slot, move_id: moveId });
              setPicks(current => { const next = { ...current }; delete next[slot]; return next; });
            }}>Equip</button>
        </> : <span aria-hidden>·</span>}
      </div>;
    })}
    <p>Owned moves come from what you compose and equip. Illegal picks (duplicates, over-cap, unknown ids) are rejected by the host with a notice.</p>
    <div className="row">
      <button type="button" onClick={close}>Close</button>
    </div>
  </div>;
}