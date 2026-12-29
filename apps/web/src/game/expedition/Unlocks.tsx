"use client";

import { useState } from "react";
import {
  EXPEDITION_LATER_RESPEC_COST, EXPEDITION_PURCHASE_COSMETICS, EXPEDITION_RESPEC_COST,
  EXPEDITION_SIDEGRADE_CATALOG, EXPEDITION_SIDEGRADE_UNLOCK_COST,
  expeditionCosmeticName, expeditionRespecIntent, expeditionSidegradeName,
  type Intent, type Journal,
} from "@wildloom/protocol";

type Send = (msg: Intent) => void;

/** Display catalog for E15. Host `unlocks.ts` remains the spend authority. */
const PURCHASE_COSMETICS = EXPEDITION_PURCHASE_COSMETICS;
const SIDEGRADE_UNLOCK_COST = EXPEDITION_SIDEGRADE_UNLOCK_COST;
const LATER_RESPEC_COST = EXPEDITION_LATER_RESPEC_COST;
const SIDEGRADE_CATALOG = EXPEDITION_SIDEGRADE_CATALOG;

function cosmeticName(id: string): string {
  return expeditionCosmeticName(id);
}

function sidegradeName(id: string): string {
  return expeditionSidegradeName(id);
}

export function Unlocks({ data, send }: { data: Journal; send: Send }) {
  const marks = data.marks ?? 0;
  const cosmetics = data.cosmetics ?? [];
  const sidegrades = data.sidegrades ?? [];
  const respecCost = data.training?.respecCost ?? EXPEDITION_RESPEC_COST;
  const [respecIndex, setRespecIndex] = useState(0);
  const index = data.roster[respecIndex] ? respecIndex : 0;
  const companion = data.roster[index];
  const ownedCosmetic = new Set(cosmetics);
  const ownedSidegrade = new Set(sidegrades);

  return <section className="unlocks" aria-label="Earned marks">
    <h3>Marks · {marks}</h3>
    <p>Marks are earned from play. They cannot be purchased and never change combat stats, XP or loadout budget.</p>
    <h4>Owned cosmetics</h4>
    {cosmetics.length
      ? <ul>{cosmetics.map(id => <li key={id}>{cosmeticName(id)}</li>)}</ul>
      : <p>No cosmetics yet. The starter ribbon and recruit marks are granted by play.</p>}
    <h4>Buy a cosmetic</h4>
    {PURCHASE_COSMETICS.map(item => {
      const owned = ownedCosmetic.has(item.id);
      return <div className="unlocks-row" key={item.id}>
        <span>{item.name} · {item.cost} marks</span>
        <button type="button" disabled={owned || marks < item.cost}
          onClick={() => send({ t: "unlock", kind: "cosmetic", id: item.id })}>
          {owned ? "Owned" : "Buy"}
        </button>
      </div>;
    })}
    <h4>Unlocked sidegrades</h4>
    {sidegrades.length
      ? <ul>{sidegrades.map(id => <li key={id}>{sidegradeName(id)}</li>)}</ul>
      : <p>No sidegrades unlocked yet. Each unlock costs {SIDEGRADE_UNLOCK_COST} marks.</p>}
    <details className="details">
      <summary>Unlock a sidegrade</summary>
      <p>Marks never change combat stats. An unlocked family-matching sidegrade may apply in live battles.</p>
      {SIDEGRADE_CATALOG.map(item => {
        const owned = ownedSidegrade.has(item.id);
        return <div className="unlocks-row" key={item.id}>
          <span>{item.family} · {item.name} · {SIDEGRADE_UNLOCK_COST} marks</span>
          <button type="button" disabled={owned || marks < SIDEGRADE_UNLOCK_COST}
            onClick={() => send({ t: "unlock", kind: "sidegrade", id: item.id })}>
            {owned ? "Unlocked" : "Unlock"}
          </button>
        </div>;
      })}
    </details>
    <h4>Live family trait</h4>
    <p>Each companion uses one unlocked family-matching sidegrade in live battles. If both family traits are owned and you leave the choice unset, the first catalog entry applies.</p>
    {data.roster.some(unit => SIDEGRADE_CATALOG.some(item => item.family === unit.element && ownedSidegrade.has(item.id)))
      ? data.roster.map((unit, slot) => {
        const options = SIDEGRADE_CATALOG.filter(item => item.family === unit.element && ownedSidegrade.has(item.id));
        if (!options.length) return null;
        const stored = data.traitChoices?.[slot] ?? null;
        const selected = stored && options.some(item => item.id === stored) ? stored : "";
        return <label key={`${slot}-${unit.name}`}>
          {unit.name} · {unit.element}
          <select value={selected} onChange={e => send({ t: "trait", index: slot, trait: e.target.value || null })}>
            <option value="">Default · {options[0]!.name}</option>
            {options.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>;
      })
      : <p>Unlock a family-matching sidegrade before choosing a live trait.</p>}
    <h4>Training respec</h4>
    <p>The first respec is free. Later respecs cost {LATER_RESPEC_COST} marks. This restores the default growth allocation for one companion.</p>
    {companion ? <>
      <label>Companion
        <select value={index} onChange={e => setRespecIndex(Number(e.target.value))}>
          {data.roster.map((unit, slot) =>
            <option key={`${slot}-${unit.name}`} value={slot}>{unit.name}</option>)}
        </select>
      </label>
      <div className="unlocks-row">
        <span>Respec is {respecCost === 0 ? "free" : `${respecCost} marks`}.</span>
        <button type="button" disabled={marks < respecCost}
          onClick={() => send(expeditionRespecIntent(index))}>
          Respec {companion.name}
        </button>
      </div>
    </> : <p>Choose a starter before a training respec.</p>}
  </section>;
}
