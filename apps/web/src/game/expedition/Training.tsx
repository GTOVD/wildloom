"use client";

import { useEffect, useMemo, useState } from "react";
import {
  EXPEDITION_RESPEC_COST, EXPEDITION_TRAINING_AXES, EXPEDITION_TRAINING_LIVE,
  TRAINING_AXIS_LABELS, cloneTrainingAxes, defaultTrainingAxes, emptyTrainingAxes, expeditionRespecIntent,
  previewTrainingStats, remainingTrainingPoints, sumTrainingAxes,
  type Companion, type ExpeditionAxisPoints, type ExpeditionTrainingAxis,
  type ExpeditionTrainingUnitView, type ExpeditionTrainingView, type Intent,
} from "@wildloom/protocol";

type Send = (msg: Intent) => void;

function axesEqual(a: ExpeditionAxisPoints, b: ExpeditionAxisPoints): boolean {
  return EXPEDITION_TRAINING_AXES.every(axis => a[axis] === b[axis]);
}

/** Local journal draft for one companion. Host revision stays the source of truth. */
export function useTrainingJournal(training: ExpeditionTrainingView | undefined, index: number) {
  const unit = training?.units[index];
  const [trained, setTrained] = useState<ExpeditionAxisPoints>(() =>
    unit ? cloneTrainingAxes(unit.trained) : emptyTrainingAxes());

  useEffect(() => {
    if (unit) setTrained(cloneTrainingAxes(unit.trained));
  }, [training?.revision, index, unit?.trained.hp, unit?.trained.atk, unit?.trained.def, unit?.trained.spAtk, unit?.trained.spDef]);

  const granted = training?.granted ?? 0;
  const cap = training?.cap ?? 0;
  const remaining = remainingTrainingPoints(granted, trained);
  const after = unit ? previewTrainingStats(unit.innate, trained) : emptyTrainingAxes();
  const dirty = !!unit && !axesEqual(trained, unit.trained);
  const defaults = defaultTrainingAxes(training?.level ?? 1);
  const resetPreview = axesEqual(trained, defaults);

  const bump = (axis: ExpeditionTrainingAxis, delta: number) => {
    setTrained(current => {
      const next = { ...current, [axis]: current[axis] + delta };
      if (next[axis] < 0 || next[axis] > cap) return current;
      if (sumTrainingAxes(next) > granted) return current;
      return next;
    });
  };

  return {
    unit, trained, granted, cap, remaining, after, dirty, resetPreview,
    bump,
    previewReset: () => setTrained(defaultTrainingAxes(training?.level ?? 1)),
    revertDraft: () => { if (unit) setTrained(cloneTrainingAxes(unit.trained)); },
    previewRestore: () => { if (unit?.undo) setTrained(cloneTrainingAxes(unit.undo.trained)); },
  };
}

export function TrainingEditor({
  companion, index, training, marks: marksProp, send, close,
}: {
  companion: Companion; index: number; training?: ExpeditionTrainingView; marks?: number; send: Send; close: () => void;
}) {
  const journal = useTrainingJournal(training, index);
  const unit = journal.unit;
  const live = training?.live ?? EXPEDITION_TRAINING_LIVE;
  const cost = training?.respecCost ?? EXPEDITION_RESPEC_COST;
  const marks = marksProp ?? 0;
  const before = unit?.before;
  const battle = useMemo(() => ({
    hp: companion.maxHp, atk: companion.atk, def: companion.def, spAtk: companion.spAtk, spDef: companion.spDef,
  }), [companion]);

  if (!training || !unit || !before) {
    return <div className="training">
      <h2>Training · {companion.name}</h2>
      <p>This host has not published a training ledger yet.</p>
      <button type="button" className="flee" onClick={close}>Back to journal</button>
    </div>;
  }

  const applyNeedsRespec = journal.resetPreview && !axesEqual(unit.trained, defaultTrainingAxes(training.level));
  const apply = () => {
    if (applyNeedsRespec) {
      if (marks < cost) return;
      send(expeditionRespecIntent(index));
    } else {
      send({
        t: "train", op: "spend", index, revision: training.revision, level: training.level,
        trained: journal.trained, unspent: journal.remaining,
      });
    }
    close();
  };
  const commitReset = () => {
    if (marks < cost) return;
    send(expeditionRespecIntent(index));
    close();
  };

  return <div className="training">
    <h2>Training · {companion.name}</h2>
    <p>Reallocate growth points. Each axis is capped at {journal.cap}. Remaining points stay unspent until you assign them. The host rejects a negative balance or a stale ledger.</p>
    <p>{live ? "Trained stats are live in battle." : "Live combat still uses the current growth totals. This panel previews the ledger only."}</p>
    <p>Remaining points: <b>{journal.remaining}</b> of {journal.granted}. Ledger revision {training.revision} · level {training.level}.</p>
    <table className="training-table">
      <thead>
        <tr><th>Stat</th><th>Battle</th><th>Before</th><th>After</th><th>Trained</th><th>Cap</th><th></th></tr>
      </thead>
      <tbody>
        {EXPEDITION_TRAINING_AXES.map(axis =>
          <tr key={axis}>
            <th scope="row">{TRAINING_AXIS_LABELS[axis]}</th>
            <td>{battle[axis]}</td>
            <td>{before[axis]}</td>
            <td>{journal.after[axis]}</td>
            <td>{journal.trained[axis]}</td>
            <td>{journal.cap}</td>
            <td className="training-adjust">
              <button type="button" aria-label={`Remove ${TRAINING_AXIS_LABELS[axis]} point`} disabled={journal.trained[axis] <= 0} onClick={() => journal.bump(axis, -1)}>−</button>
              <button type="button" aria-label={`Add ${TRAINING_AXIS_LABELS[axis]} point`} disabled={journal.remaining <= 0 || journal.trained[axis] >= journal.cap} onClick={() => journal.bump(axis, 1)}>+</button>
            </td>
          </tr>)}
      </tbody>
    </table>
    <p>Reset is {cost === 0 ? "free" : `${cost} marks`}. Remaining marks: {marks}. Reset restores the default growth allocation; Restore previous puts the last saved allocation back.</p>
    <div className="row training-actions">
      <button type="button" className="dark" disabled={marks < cost} onClick={commitReset}>Reset</button>
      <button type="button" className="dark" disabled={!journal.dirty} onClick={journal.revertDraft}>Undo local edits</button>
      {unit.undo && <button type="button" className="dark" onClick={() => {
        send({ t: "train", op: "restore", index, revision: training.revision, level: training.level });
        close();
      }}>Restore previous</button>}
    </div>
    <button type="button" className="primary" disabled={!journal.dirty || (applyNeedsRespec && marks < cost)} onClick={apply}>Apply training</button>
    <button type="button" className="flee" onClick={close}>Back to journal</button>
  </div>;
}

export type { ExpeditionTrainingUnitView };
