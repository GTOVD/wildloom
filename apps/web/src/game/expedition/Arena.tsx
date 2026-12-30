"use client";

import { useMemo, useState } from "react";
import {
  OPEN_ARENA_LEVEL, OPEN_ARENA_TEAM_SIZE,
  type ArenaView, type Intent, type Kind,
} from "@wildloom/protocol";
import { FamilyMark, palette } from "./families";
import { Portrait } from "./scenery";

type Send = (msg: Intent) => void;

const AXES = [
  ["hp", "Health"], ["atk", "Attack"], ["def", "Defense"],
  ["spAtk", "Sp. attack"], ["spDef", "Sp. defense"],
] as const;

export function ArenaPanel({
  arena, send, close,
}: {
  arena: ArenaView; send: Send; close: () => void;
}) {
  const picked = arena.team.map(member => member.element);
  const [trainSlot, setTrainSlot] = useState(0);
  const member = arena.team[trainSlot];
  const [trained, setTrained] = useState(member?.training.trained);
  const axes = trained ?? member?.training.trained;
  const spent = axes ? AXES.reduce((sum, [axis]) => sum + axes[axis], 0) : 0;
  const unspent = member ? member.training.granted - spent : 0;

  const toggle = (element: Kind) => {
    const next = picked.includes(element)
      ? picked.filter(kind => kind !== element)
      : picked.length < OPEN_ARENA_TEAM_SIZE ? [...picked, element] : picked;
    if (next.length) send({ t: "arena-team", elements: next });
  };

  const customMoves = useMemo(() => ([
    { move_id: "arena.slam", template_id: "expedition.physical.slam" as const, display_title: "Slam" },
    { move_id: "arena.brace", template_id: "expedition.guard.brace" as const, display_title: "Brace" },
  ]), []);

  return <div className="arena">
    <h2>Open Arena</h2>
    <p>Temporary teams at level {OPEN_ARENA_LEVEL}. Every spirit, trait, loadout and training option is available here. Leaving never changes your earned collection or training.</p>
    <h3>Catalog · pick up to {OPEN_ARENA_TEAM_SIZE}</h3>
    <div className="arena-catalog">
      {arena.catalog.map(entry => {
        const on = picked.includes(entry.element);
        return <button key={entry.element} type="button" className={on ? "gold" : "dark"}
          style={palette(entry.element)} onClick={() => toggle(entry.element)}
          aria-pressed={on}>
          <Portrait element={entry.element} size={36} variant={entry.unit.variant} speciesId={entry.unit.speciesId} generation={entry.unit.generation}/>
          <span>{entry.name} · <FamilyMark kind={entry.element}/></span>
        </button>;
      })}
    </div>
    <p>All moves: {arena.options.moves.join(", ")}. Loadout budget {arena.options.loadoutBudget}.</p>
    {arena.team.map((slot, index) => <section className="entry" style={palette(slot.element)} key={`${slot.element}-${index}`}>
      <div className="row">
        <Portrait element={slot.element} size={42} variant={slot.unit.variant} speciesId={slot.unit.speciesId} generation={slot.unit.generation}/>
        <b>{slot.unit.name} · Lv. {slot.unit.level} · {slot.unit.maxHp} HP</b>
      </div>
      <label>Trait
        <select value={slot.trait?.id ?? ""} onChange={e => send({ t: "arena-trait", index, trait: e.target.value || null })}>
          <option value="">None</option>
          {arena.catalog.find(entry => entry.element === slot.element)?.traits.map(trait =>
            <option key={trait.id} value={trait.id}>{trait.name}</option>)}
        </select>
      </label>
      <div className="row">
        <button type="button" onClick={() => send({ t: "arena-loadout", index, preset: "beginner" })}>
          Loadout · {slot.loadout.preset}
        </button>
        <button type="button" onClick={() => send({ t: "arena-loadout", index, preset: "custom", moves: customMoves })}>
          Equip Slam + Brace
        </button>
      </div>
      <button type="button" onClick={() => { setTrainSlot(index); setTrained(slot.training.trained); }}>
        Train this spirit
      </button>
    </section>)}
    {member && axes && <section className="arena-train">
      <h3>Training · {member.unit.name}</h3>
      <p>{unspent} unspent · cap {member.training.cap} per axis · granted {member.training.granted}</p>
      {AXES.map(([axis, label]) => <label key={axis}>{label}
        <input type="number" min={0} max={member.training.cap} value={axes[axis]}
          onChange={e => setTrained({ ...axes, [axis]: Number(e.target.value) })}/>
      </label>)}
      <button type="button" className="primary" onClick={() => send({
        t: "arena-train", index: trainSlot, trained: axes, unspent,
      })}>Save arena training</button>
    </section>}
    <button type="button" className="primary" disabled={!arena.team.length}
      onClick={() => send({ t: "arena-practice" })}>Practice at level {OPEN_ARENA_LEVEL}</button>
    <button type="button" className="flee" onClick={() => send({ t: "arena-leave" })}>
      Leave Open Arena
    </button>
  </div>;
}
