"use client";

import { useEffect, useState } from "react";
import type { Duel, Intent, Move, StrikePreview } from "@wildloom/protocol";

const ownMoves: Move[] = ["strike", "guard", "setup"];

export type ForecastChoice = { move: Move; moveId?: string };

export function defaultForecastChoice(duel: Duel): ForecastChoice {
  if (duel.customMovesLive && duel.loadout?.preset === "custom") {
    const strike = duel.loadout.moves.find(move => move.liveAction === "strike") ?? duel.loadout.moves[0];
    if (strike) return { move: strike.liveAction, moveId: strike.move_id };
  }
  return { move: "strike" };
}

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

export function DamageCalc({ duel, send, choice, onChoice }: {
  duel: Duel; send: (msg: Intent) => void;
  choice?: ForecastChoice; onChoice?: (next: ForecastChoice) => void;
}) {
  const custom = !!(duel.customMovesLive && duel.loadout?.preset === "custom" && duel.loadout.moves.length);
  const [local, setLocal] = useState<ForecastChoice>(() => defaultForecastChoice(duel));
  const selected = choice ?? local;
  const setSelected = onChoice ?? setLocal;
  const move = selected.move;
  const moveId = custom ? selected.moveId : undefined;
  useEffect(() => {
    if (duel.result) return;
    const matched = duel.previewMove === move && duel.preview?.length === 3
      && (!moveId || duel.previewMoveId === moveId);
    if (matched) return;
    send({ t: "preview", id: duel.id, turn: duel.turn, move, ...(moveId ? { move_id: moveId } : {}) });
  }, [duel, move, moveId, send]);
  const rows = duel.previewMove === move && (!moveId || duel.previewMoveId === moveId) ? duel.preview : undefined;
  const rival = duel.theirs.find(u => u.active) ?? duel.theirs[0];
  const selectValue = custom ? (moveId ?? (move === "setup" ? "setup" : move)) : move;
  return <details className="lab details" open>
    <summary>Damage calculator · three rival responses</summary>
    <p>Read-only forecast from public stats. Hypothetical rival Strike, Guard and Setup only. A locked rival move is never shown.</p>
    <label>Your hypothetical action
      <select value={selectValue} onChange={e => {
        const value = e.target.value;
        if (!custom) {
          setSelected({ move: value as Move });
          return;
        }
        if (value === "setup") {
          setSelected({ move: "setup" });
          return;
        }
        const picked = duel.loadout?.moves.find(item => item.move_id === value);
        if (picked) setSelected({ move: picked.liveAction, moveId: picked.move_id });
      }}>
        {custom
          ? <>
            {duel.loadout!.moves.map(option =>
              <option key={option.move_id} value={option.move_id}>{option.display_title}</option>)}
            {!duel.loadout!.moves.some(move => move.liveAction === "setup") && <option value="setup">setup</option>}
          </>
          : ownMoves.map(option => <option key={option} value={option}>{option}</option>)}
      </select>
    </label>
    {rival && <small>Rival guard streak {rival.guardStreak}. Repeated guards weaken. HP is rounded after the turn cap.</small>}
    {!rows ? <p>Checking strike forecast…</p> : <div style={{ display: "grid", gap: 8, marginTop: 8 }}>
      {rows.map(row => <Row key={row.response} row={row}/>)}
    </div>}
  </details>;
}
