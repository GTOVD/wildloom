"use client";

import { useEffect, useRef, useState } from "react";
import { FamilyMark, HpMeter, isKind, palette } from "./families";
import {
  parseReplayLog, replayBoard, replayFetchUrl, replayTranscript, unsupportedReplayMessage,
  type ReplayBoardSide, type ReplayLog,
} from "./replayView";

function Side({ side }: { side: ReplayBoardSide }) {
  const active = side.team.find(unit => unit.active) ?? side.team[0]!;
  const kind = isKind(active.creature.element) ? active.creature.element : undefined;
  return <section className="fighter" style={kind ? palette(kind) : undefined}>
    <small>{side.name} · {side.team.filter(unit => unit.hp > 0).length}/{side.team.length}</small>
    <h3>{active.creature.name} <small>Lv. {active.creature.level}</small></h3>
    <HpMeter hp={active.hp} maxHp={active.creature.maxHp} label={`${active.creature.name} health`}/>
    <b>{Math.max(0, Math.round(active.hp))}/{active.creature.maxHp} HP</b>
    {kind && <p><FamilyMark kind={kind}/></p>}
    <ul className="replay-team">
      {side.team.map((unit, index) => <li key={`${index}-${unit.creature.name}`}>
        {unit.active ? "In front · " : ""}{unit.creature.name} · {Math.max(0, Math.round(unit.hp))}/{unit.creature.maxHp} HP
        {isKind(unit.creature.element) ? <> · <FamilyMark kind={unit.creature.element}/></> : ` · ${unit.creature.element}`}
      </li>)}
    </ul>
  </section>;
}

export function ReplayViewer({ id, host, close }: { id: string; host: string; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [replay, setReplay] = useState<ReplayLog>();
  const [error, setError] = useState("");
  const [unsupported, setUnsupported] = useState("");
  const [step, setStep] = useState(0);

  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);

  useEffect(() => {
    let gone = false;
    setReplay(undefined);
    setError("");
    setUnsupported("");
    setStep(0);
    (async () => {
      try {
        const response = await fetch(replayFetchUrl(host, id));
        const raw = await response.json().catch(() => undefined);
        if (gone) return;
        if (!response.ok) {
          const message = raw && typeof raw === "object" && "error" in raw && typeof raw.error === "string"
            ? raw.error : "Could not load this replay.";
          if (response.status === 422 && /unsupported/i.test(message)) setUnsupported(message);
          else setError(message);
          return;
        }
        const parsed = parseReplayLog(raw);
        const blocked = unsupportedReplayMessage(parsed);
        if (blocked) {
          setUnsupported(blocked);
          return;
        }
        setReplay(parsed);
      } catch {
        if (!gone) setError("Could not load this replay. Restart the host if it predates the replay viewer.");
      }
    })();
    return () => { gone = true; };
  }, [host, id]);

  useEffect(() => {
    if (!replay) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "ArrowLeft") { event.preventDefault(); setStep(n => Math.max(0, n - 1)); }
      if (event.key === "ArrowRight") { event.preventDefault(); setStep(n => Math.min(replay.turns.length, n + 1)); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [replay]);

  const board = replay ? replayBoard(replay, step) : undefined;
  const transcript = replay ? replayTranscript(replay) : [];

  return <dialog ref={dialog} aria-label="Replay viewer" className="paper modal replay-card" onCancel={event => { event.preventDefault(); close(); }}>
    <button type="button" className="close" aria-label="Close" onClick={close}>×</button>
    <h2>Replay</h2>
    <p className="replay-note">Watching a stored match. This view does not send battle or movement intents.</p>
    {error && <p role="alert">{error}</p>}
    {unsupported && <p role="alert">{unsupported}</p>}
    {!error && !unsupported && !replay && <p role="status">Loading replay…</p>}
    {replay && board && <>
      <b>{replay.kind === "wild" ? "Wild encounter" : "Friendly duel"} · {board.step === 0 ? "Opening" : `After turn ${board.step}`} · {board.step}/{board.last}</b>
      <div className="fighters">
        <Side side={board.p1}/>
        <Side side={board.p2}/>
      </div>
      <div className="record">
        {board.actions
          ? <b>{replay.p1.name}: {board.actions[0]}{board.defaults?.[0] ? " (timeout default)" : ""} · {replay.p2.name}: {board.actions[1]}{board.defaults?.[1] ? " (timeout default)" : ""}</b>
          : "Opening rosters and HP, before the first turn."}
      </div>
      <div className="row replay-steps">
        <button type="button" className="dark" disabled={board.step <= 0} onClick={() => setStep(n => Math.max(0, n - 1))}>Step back</button>
        <button type="button" className="dark" disabled={board.step >= board.last} onClick={() => setStep(n => Math.min(board.last, n + 1))}>Step forward</button>
      </div>
      <p className="battle-keys">Keyboard: Left step back, Right step forward.</p>
      {board.step === board.last && <p>{replay.terminal.reason}{replay.terminal.result ? ` · ${replay.terminal.result}` : ""}</p>}
      <section className="replay-transcript">
        <h3>Transcript</h3>
        <ol>
          {transcript.map((line, index) => <li key={index}>{line}</li>)}
        </ol>
      </section>
    </>}
    <button type="button" className="primary" onClick={close}>Close replay</button>
  </dialog>;
}
