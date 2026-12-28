"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import {
  COLLECTION_SIZE, habitats, PARTY_SIZE, REACH, species, WATER,
  type Companion, type Duel, type Experiment, type Intent, type Journal, type Kind, type Move, type Point,
} from "@wildloom/protocol";
import { endpoint, useExpedition } from "./connection";
import { DamageCalc } from "./DamageCalc";
import { FieldLab } from "./FieldLab";
import { JournalMap, tileKey, worldToTile } from "./JournalMap";
import { Landscape, Portrait, Valley } from "./scenery";
import "./expedition.css";

type Send = (msg: Intent) => void;
const colors: Record<Kind, [string, string]> = {
  Bloom: ["#287548","#b9e787"], Ember: ["#ae4120","#ffb879"], Frost: ["#246b89","#b6e7ff"],
  Volt: ["#915713","#ffdb76"], Zephyr: ["#137669","#94e7d2"], Ferro: ["#4a586d","#c6d7eb"],
  Umbra: ["#614293","#c7afe7"], Lux: ["#986020","#ffe192"], Tide: ["#176596","#88d6f4"],
  Stone: ["#82502c","#e6bf8b"],
};
const palette = (e: Kind) => ({ "--accent": colors[e][0], "--wash": colors[e][1] } as CSSProperties);
const stats = [["maxHp","Health"],["atk","Attack"],["def","Defense"],["spAtk","Sp. attack"],["spDef","Sp. defense"]] as const;
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

function Brand() {
  return <div className="brand"><svg viewBox="0 0 48 48" width="43" aria-hidden>
    <path fill="#e4c467" d="M26 1q15 16-2 26Q13 14 26 1"/>
    <path fill="currentColor" d="M3 12q19 1 20 25Q5 33 3 12m42-1Q26 14 25 37q20-4 20-26M6 33q12-1 18 13Q10 45 6 33m36 0q-13-1-17 13 14-2 17-13"/>
  </svg>Wildloom</div>;
}

function Stats({ unit }: { unit: Companion }) {
  return <span className="stats">{stats.map(([key, label]) => <span key={key}>
    <span>{label}</span>
    <span className="meter"><i style={{ width: `${Math.min(100, unit[key] / ((10 + unit.level) * (key === "maxHp" ? 4.5 : 1.65)) * 100)}%` }} /></span>
    <b>{unit[key]}</b>
  </span>)}</span>;
}

function Details({ unit }: { unit: Companion }) {
  const t = unit.talents;
  return <details className="details"><summary>Stats & talents</summary>
    <Stats unit={unit}/>
    <p>{stats.reduce((sum,[key]) => sum + unit[key], 0)} total points. Included talents: Health +{t.hp}, Attack +{t.atk}, Defense +{t.def}, Sp. attack +{t.spAtk}, Sp. defense +{t.spDef}.</p>
    <p>{unit.channel} strike · {unit.guardType} guard · {unit.statusFamily}</p>
  </details>;
}

function Modal({ children, close, label }: { children: ReactNode; close?: () => void; label: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} aria-label={label} className="paper modal" onCancel={e => { e.preventDefault(); close?.(); }}>
    {close && <button type="button" className="close" aria-label="Close" onClick={close}>×</button>}
    {children}
  </dialog>;
}

function Starter({ options, send }: { options: Companion[]; send: Send }) {
  const [pick, setPick] = useState<number>();
  const chosen = pick !== undefined ? options[pick] : undefined;
  const [name, setName] = useState("");
  const [rolling, setRolling] = useState(false);
  useEffect(() => setRolling(false), [options]);
  return <section className="starter">
    <h1>Choose your companion</h1>
    <p>Three wild spirits, one travel partner. Each has 110 points, including 20 talents.</p>
    <div className="choices">{options.map((c, i) =>
      <button key={`${i}-${c.element}`} style={palette(c.element)} className="choice paper" onClick={() => setPick(i)} disabled={rolling}>
        <span className="habitat"><span className="tag">{c.element}</span><span className="level">Lv. {c.level}</span>
          <Portrait element={c.element}/>
        </span>
        <span className="card-body"><strong>{c.name}</strong>
          <span className="trait">{c.channel} · {c.statusFamily}</span>
          <Stats unit={c}/>
          <span className="pick">Choose {c.name} <span>→</span></span>
        </span>
      </button>)}</div>
    <button className="dark roll" disabled={rolling} onClick={() => { setRolling(true); send({ t: "roll" }); }}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><path d="M3 11a9 9 0 0 1 16-5l2 3m0-6v6h-6m6 4a9 9 0 0 1-16 5l-2-3m0 6v-6h6"/></svg>
      {rolling ? "Rolling…" : "Roll three more"}
    </button>
    {chosen && <Modal label="Confirm companion" close={() => setPick(undefined)}>
      <form style={palette(chosen.element)} onSubmit={e => { e.preventDefault(); send({ t: "choose", index: pick!, name }); }}>
        <Portrait element={chosen.element} size={115}/>
        <h2>Travel with {chosen.name}?</h2>
        <p>This is your only starter. Win wild battles to grow your team.</p>
        <Details unit={chosen}/>
        <label>Trainer name<input autoFocus maxLength={18} value={name} placeholder="Scout" onChange={e => setName(e.target.value)}/></label>
        <button className="primary">Enter the wilds →</button>
        <small>Guest progress stays with this browser and server.</small>
      </form>
    </Modal>}
  </section>;
}

function FieldGuide({ data, biome, send, close, example, seed, x, y, explored }: {
  data: Journal; biome: string; send: Send; close: () => void; example?: Experiment;
  seed: string; x: number; y: number; explored: ReadonlySet<string>;
}) {
  const [release, setRelease] = useState<number>();
  return <Modal label="Field journal" close={close}>
    <h2>Field journal</h2>
    <p>{data.seen.length} of {Object.keys(species).length} spirits met · {data.visited.length} of {Object.keys(habitats).length} habitats explored</p>
    <h3>{habitats[biome]?.name}</h3><p>{habitats[biome]?.note}</p>
    <p>Local spirits: {habitats[biome]?.kinds.map(k => species[k]).join(", ")}.</p>
    <JournalMap seed={seed} x={x} y={y} explored={explored}/>
    <FieldLab send={send} example={example}/>
    <h3>Collection · {data.roster.length}/{COLLECTION_SIZE}</h3>
    <p>Your first {PARTY_SIZE} travel into battle. Choose a new lead to move it to the front.</p>
    {data.roster.map((c,i) => <section className="entry" style={palette(c.element)} key={`${i}-${c.name}`}>
      <div className="row"><Portrait element={c.element} size={42}/><b>{c.name} · {i === 0 ? "Lead" : i < PARTY_SIZE ? "Party" : "Reserve"}</b>
        {!!i && <button onClick={() => { setRelease(undefined); send({ t: "lead", index: i }); }}>Lead</button>}</div>
      <Details unit={c}/>
      {!!i && <button className="release" onClick={() => {
        if (release !== i) return setRelease(i);
        send({ t: "release", index: i }); setRelease(undefined);
      }}>{release === i ? "Permanently release? Click to confirm" : "Release"}</button>}
    </section>)}
    <h3>Field notes</h3>
    {data.visited.map(id => <details key={id} className="details"><summary>{habitats[id]?.name}</summary><p>{habitats[id]?.note}</p></details>)}
    <p>Move with WASD, arrows or hold a direction on the map. Use Space to prepare to swim, E to meet a creature. Win to recruit it. Everyone recovers after battle.</p>
  </Modal>;
}

const moves: Record<Move, string> = { strike: "Interrupt setup", guard: "Brace for a strike", setup: "Boost vs. guard", switch: "Next ally takes hit" };

function Fighter({ units, label }: { units: Companion[]; label: string }) {
  const c = units.find(u => u.active) ?? units[0]!;
  return <section className="fighter" style={palette(c.element)}>
    <small>{label} · {units.filter(u => u.hp > 0).length}/{units.length}</small>
    <Portrait element={c.element} size={125}/>
    <h3>{c.name} <small>Lv. {c.level}</small></h3>
    <div className="meter"><i style={{ width: `${100 * Math.max(0,c.hp) / c.maxHp}%` }}/></div>
    <b>{Math.max(0,Math.round(c.hp))}/{c.maxHp} HP</b>
    <p>{c.element} · {c.guardType === "ward" ? "Ward" : `${c.guardType} guard`}{c.guardStreak ? ` ×${c.guardStreak}` : ""}</p>
    <p>{c.boosts > 0 && `Boost +${c.boosts} `}{c.statuses.map(s => `${s.kind} (${s.turnsLeft})`).join(" ")}</p>
    <Details unit={c}/>
  </section>;
}

function Battle({ duel, send, close }: { duel: Duel; send: Send; close: () => void }) {
  const [seconds, setSeconds] = useState(duel.seconds);
  const [sent, setSent] = useState(-1);
  useEffect(() => {
    setSeconds(duel.seconds);
    if (duel.result) return;
    const timer = setInterval(() => setSeconds(s => Math.max(0,s - 1)), 1000);
    return () => clearInterval(timer);
  }, [duel]);
  const act = (move: Move) => {
    setSent(duel.turn);
    send({ t: "act", move, id: duel.id, turn: duel.turn });
  };
  return <Modal label="Simultaneous battle">
    <div className="battle">
      <b>{duel.wild ? "Wild encounter" : "Friendly duel · Level 5"} · {duel.result ? `${duel.turn} turns` : `Turn ${duel.turn + 1} · ${seconds}s`}</b>
      <div className="fighters"><Fighter units={duel.mine} label="You"/><Fighter units={duel.theirs} label={duel.wild ? "Wild" : duel.rival}/></div>
      <div key={duel.turn} className="record" aria-live="polite">
        {duel.last.length ? <b>You: {duel.last[0]} · Rival: {duel.last[1]}</b> : "Choose in secret. Both sides act together."}
        {duel.lines.map((line, i) => <div key={i}>{line}</div>)}
      </div>
      <details className="details">
        <summary>Battle notes & teams</summary>
        <p>Strike interrupts setup. Guard is strongest against its own channel and weakens with repeated use. Setup adds 12% to your stronger attack. Switching clears boosts.</p>
        <p>Intensity fades during contact. The area under that curve measures total exposure. Higher defense makes the pulse fade faster. The percentages are a game model, not physical measurements.</p>
        {[duel.mine, duel.theirs].map((team, side) => <div key={side}>
          <b>{side ? "Rival" : "Your team"}</b>
          {team.map((u,i) => <div key={i}>{u.name} · {u.hp}/{u.maxHp} HP · {u.channel} · {u.statusFamily}</div>)}
        </div>)}
      </details>
      {!duel.result && <DamageCalc duel={duel} send={send}/>}
      {duel.result ? <><h3>{duel.result}</h3><button className="primary" onClick={close}>Back to the wilds</button></> : <>
        {duel.waiting && <p>Move locked. Waiting for your rival…</p>}
        <div className="moves">{(Object.keys(moves) as Move[]).map(move =>
          <button key={move} disabled={sent === duel.turn || duel.waiting || (move === "switch" && !duel.mine.some(c => !c.active && c.hp > 0))} onClick={() => act(move)}>
            {move}<small>{moves[move]}</small>
          </button>)}</div>
        {duel.wild && <button className="flee" onClick={() => send({ t: "flee", id: duel.id })}>Flee encounter</button>}
      </>}
    </div>
  </Modal>;
}

export default function Expedition() {
  const { ready, journal, target, join, invitation, example, error, frame, scene, duel, setDuel, send, notice, setNotice, invite, setInvite } = useExpedition();
  const [server, setServer] = useState(false);
  const [guide, setGuide] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const [trail, setTrail] = useState<{ seed: string; cells: Set<string> }>({ seed: "", cells: new Set() });
  const me = frame?.players.find(p => p.id === ready?.id);
  useEffect(() => {
    if (!ready?.seed || !me) return;
    const id = tileKey(worldToTile(me.x, me.y));
    setTrail(prev => {
      if (prev.seed !== ready.seed) return { seed: ready.seed, cells: new Set([id]) };
      if (prev.cells.has(id)) return prev;
      const cells = new Set(prev.cells);
      cells.add(id);
      return { seed: prev.seed, cells };
    });
  }, [ready?.seed, me?.x, me?.y]);
  const playing = !!(me && frame && ready && journal?.roster?.length);
  const choosing = !!(ready?.options?.length && !journal?.roster?.length);
  const near = me && scene.current.wilds.filter(w => distance(me,w) <= REACH && (w.element === "Tide") === (frame?.biome === WATER))
    .sort((a,b) => distance(me,a) - distance(me,b))[0];
  const rival = me && frame?.players.find(p => p.id !== me.id && !p.busy && distance(me,p) <= 96);
  const meet = () => near ? send({ t: "meet", id: near.id }) : setNotice("Move closer to a wild spirit.");
  const hosts = server || !!error || !!invitation;
  const shareUrl = target && ready ? `${location.origin}/?world=${encodeURIComponent(new URL(target.url).origin)}` : "";
  const closeServer = () => {
    if (invitation) {
      try { join(endpoint(localStorage.getItem("wildloom.host") || "")); }
      catch { setInvalid(true); return; }
    }
    setServer(false);
    setInvalid(false);
  };
  return <main className={`expedition${playing ? " playing" : ""}`}>
    {!playing && <Valley/>}
    {playing && <Landscape id={ready.id} seed={ready.seed} scene={scene} paused={hosts || guide || !!duel} send={send} interact={meet}/>}
    <header>
      {playing ? <button className="dark location" onClick={() => setGuide(true)}>
        <Portrait element={journal.roster[0]!.element} size={44}/>
        <span><b>{habitats[frame.biome]?.name}</b><small>{journal.name} · Lv. {journal.level} · {journal.level === 100 ? "MAX" : `${journal.xp}/${journal.needed} XP`}</small></span>
      </button> : <Brand/>}
      <div className="row">
        {playing && <button className="dark" onClick={() => setGuide(true)}>Journal</button>}
        <button className="dark server" onClick={() => setServer(true)}><i/>{ready?.host || "Server"}{playing && ` · ${frame.players.length}`} <span>⌄</span></button>
      </div>
    </header>
    {!playing && !hosts && (choosing ? <Starter options={ready!.options} send={send}/> :
      <div className="loading" role="status">Joining the wilds…</div>)}
    {playing && <>
      <div className="controls">
        <div className="row">
          {near && <button className="gold" onClick={meet}>Meet {near.name} · Lv. {near.level} <kbd>E</kbd></button>}
          {rival && <button className="dark" onClick={() => send({ t: "challenge", id: rival.id })}>Duel {rival.name}</button>}
          <button className={frame.shore ? "gold" : "dark"} disabled={frame.biome === WATER} onClick={() => send({ t: "swim" })}>
            {frame.biome === WATER ? "Swimming" : frame.swimming ? "Swim ready ✓" : "Swim"} <kbd>Space</kbd>
          </button>
        </div>
        <small className="dark">{frame.shore ? "Swim to cross the shoreline" : "Move with WASD, arrows or hold on the map"}</small>
      </div>
      {invite && !duel && <div className="invite dark">{invite.name} wants to duel.
        <button onClick={() => { send({ t: "accept", id: invite.from }); setInvite(undefined); }}>Accept</button>
        <button onClick={() => setInvite(undefined)}>Decline</button></div>}
      {guide && !duel && <FieldGuide data={journal} biome={frame.biome} close={() => setGuide(false)} send={send} example={example} seed={ready.seed} x={me.x} y={me.y} explored={trail.seed === ready.seed ? trail.cells : new Set()}/>}
      {duel && <Battle key={duel.id} duel={duel} send={send} close={() => setDuel(undefined)}/>}
    </>}
    {hosts && <Modal label="Join server" close={error ? undefined : closeServer}>
      <form onSubmit={e => {
        e.preventDefault();
        try {
          const url = endpoint(String(new FormData(e.currentTarget).get("host")));
          join(url); setServer(false); setInvalid(false); setGuide(false);
        } catch { setInvalid(true); }
      }}>
        <h2>{invitation ? "World invitation" : "Join a world"}</h2>
        {error && <p role="alert">{error}</p>}
        <label>Game server<input name="host" defaultValue={invitation || target?.url} placeholder="localhost:2567" spellCheck={false}/></label>
        {invalid && <p role="alert">Use a host and port, or a secure wss:// address.</p>}
        <button className="primary">{error ? "Connect" : "Join server"}</button>
        <p>Only join hosts you trust. Each server keeps its own guest save.</p>
        {!error && shareUrl && <label>Invite link for {ready?.host}
          <input readOnly value={shareUrl} onFocus={e => e.target.select()}/>
          <small>Select and copy. Localhost links work only on this computer.</small>
        </label>}
        <a href="/?classic=1">Account lobby & classic game</a>
      </form>
    </Modal>}
    {notice && <div role="status" className="toast dark">{notice}</div>}
  </main>;
}
