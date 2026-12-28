"use client";

import { useEffect, useState } from "react";
import type { Duel, Intent, Move, StrikePreview } from "@wildloom/protocol";

const ownMoves: Move[] = ["strike", "guard", "setup"];

function Row({ row }: { row: StrikePreview }) {
  return <div>
    <b>If rival {row.response}</b>
    <div>You {row.myHp}/{row.myMaxHp} HP · Rival {row.theirHp}/{row.theirMaxHp} HP</div>
    <small>
      Rounded strike {row.damage}
      {row.counter ? ` · counter ${row.counter}` : ""}
      {row.incoming ? ` · incoming ${row.incoming}` : ""}
      {row.guarded ? ` · guard, streak ${row.guardStreak}` : ""}
    </small>
  </div>;
}

export function DamageCalc({ duel, send }: { duel: Duel; send: (msg: Intent) => void }) {
  const [move, setMove] = useState<Move>("strike");
  useEffect(() => {
    if (duel.result) return;
    if (duel.previewMove === move && duel.preview?.length === 3) return;
    send({ t: "preview", id: duel.id, turn: duel.turn, move });
  }, [duel, move, send]);
  const rows = duel.previewMove === move ? duel.preview : undefined;
  const rival = duel.theirs.find(u => u.active) ?? duel.theirs[0];
  return <details className="lab details" open>
    <summary>Damage calculator · three rival responses</summary>
    <p>Read-only forecast from public stats. Hypothetical rival Strike, Guard and Setup only. A locked rival move is never shown.</p>
    <label>Your hypothetical action
      <select value={move} onChange={e => setMove(e.target.value as Move)}>
        {ownMoves.map(option => <option key={option} value={option}>{option}</option>)}
      </select>
    </label>
    {rival && <small>Rival guard streak {rival.guardStreak}. Repeated guards weaken. HP is rounded after the turn cap.</small>}
    {!rows ? <p>Checking strike forecast…</p> : <div style={{ display: "grid", gap: 8, marginTop: 8 }}>
      {rows.map(row => <Row key={row.response} row={row}/>)}
    </div>}
  </details>;
}
