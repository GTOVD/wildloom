"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  COLLECTION_SIZE, habitats, PARTY_SIZE, REACH, species,
  type Companion, type Duel, type Experiment, type Intent, type Journal, type Move, type PackPreview, type Point, type PreviewCandidate, type RoomSettings, type TeamPreview,
} from "@wildloom/protocol";
import { AccountLink } from "./AccountLink";
import { GuestPrivacy } from "./GuestPrivacy";
import { ExpeditionModeration } from "./Moderation";
import { ArenaPanel } from "./Arena";
import { AudioControl } from "./AudioControl";
import { CombatMotion } from "./CombatMotion";
import { endpoint, useExpedition } from "./connection";
import { clearLocalOpening, commitLocalChoice, readLocalOpening } from "./fairnessClient";
import { DamageCalc, defaultForecastChoice, type ForecastChoice } from "./DamageCalc";
import {
  battleAnnouncement, FamilyLegend, FamilyMark, HpMeter, palette, StatusMark,
  useBattleActionFocus, useBattleHotkeys,
} from "./families";
import { EcologyNotebook } from "./EcologyNotebook";
import { AbilityComposer } from "./AbilityComposer";
import { PillarLoadoutPanel } from "./PillarLoadout";
import { PassiveSpecEditor } from "./PassiveSpecEditor";
import { FieldLab } from "./FieldLab";
import { DualLab } from "./DualLab";
import { HeatLab } from "./HeatLab";
import { WetnessLab } from "./WetnessLab";
import { Homestead } from "./Homestead";
import { StationJob } from "./StationJob";
import { Unlocks } from "./Unlocks";
import { SeasonVotePanel } from "./SeasonVotePanel";
import { RankedQueue } from "./RankedQueue";
import { drySurfaceAt, WORLD_TILE_PX } from "@wildloom/worldgen";
import { JournalMap, tileKey, worldToTile } from "./JournalMap";
import { BattleMoves, LoadoutEditor, customLoadoutChoices, type LoadoutCategory } from "./Loadout";
import { TrainingEditor } from "./Training";
import { ReplayJournal } from "./ReplayJournal";
import { ReplayViewer } from "./ReplayViewer";
import { isSafeReplayId, rememberReplay } from "./replayView";
import { privateInviteHref } from "./invites";
import { Landscape, Portrait, Valley } from "./scenery";
import "./expedition.css";
import "./readability.css";

type Send = (msg: Intent) => void;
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
    <p>{unit.channel} strike · {unit.guardType} guard · <StatusMark family={unit.statusFamily}/></p>
    {!!unit.moves?.length && <p>Abilities: {unit.moves.map(move => move.title).join(", ")}.</p>}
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
        <span className="habitat"><span className="tag"><FamilyMark kind={c.element}/></span><span className="level">Lv. {c.level}</span>
          <Portrait element={c.element} variant={c.variant} speciesId={c.speciesId} generation={c.generation}/>
        </span>
        <span className="card-body"><strong>{c.name}</strong>
          <span className="trait">{c.channel} · <StatusMark family={c.statusFamily}/></span>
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
        <Portrait element={chosen.element} size={115} variant={chosen.variant} speciesId={chosen.speciesId} generation={chosen.generation}/>
        <FamilyMark kind={chosen.element}/>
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

function FieldGuide({ data, biome, send, close, example, seed, x, y, explored, host, onWatch, room }: {
  data: Journal; biome: string; send: Send; close: () => void; example?: Experiment;
  seed: string; x: number; y: number; explored: ReadonlySet<string>;
  host?: string; onWatch?: (id: string) => void;
  /** WP0-G: host-picked room caps (level + passive slots). */
  room?: RoomSettings;
}) {
  const [release, setRelease] = useState<number>();
  const [loadout, setLoadout] = useState<number>();
  const [training, setTraining] = useState<number>();
  const [notebook, setNotebook] = useState(false);
  const [composer, setComposer] = useState<number>();
  const [pillars, setPillars] = useState<number>();
  const [passives, setPassives] = useState<number>();
  if (loadout !== undefined && data.roster[loadout]) {
    return <Modal label="Creature loadout" close={() => setLoadout(undefined)}>
      <LoadoutEditor unit={data.roster[loadout]!} index={loadout} loadout={data.loadouts?.[loadout]} send={send} close={() => setLoadout(undefined)}/>
    </Modal>;
  }
  if (training !== undefined && data.roster[training]) {
    return <Modal label="Creature training" close={() => setTraining(undefined)}>
      <TrainingEditor companion={data.roster[training]!} index={training} training={data.training} marks={data.marks} send={send} close={() => setTraining(undefined)}/>
    </Modal>;
  }
  if (composer !== undefined && data.roster[composer]) {
    return <Modal label="Ability creator" close={() => setComposer(undefined)}>
      <AbilityComposer unit={data.roster[composer]!} index={composer} send={send} close={() => setComposer(undefined)}/>
    </Modal>;
  }
  if (pillars !== undefined && data.roster[pillars]) {
    return <Modal label="Pillar loadout" close={() => setPillars(undefined)}>
      <PillarLoadoutPanel unit={data.roster[pillars]!} index={pillars}
        loadout={data.loadoutV3s?.[pillars] ?? null} owned={data.ownedMoves?.[pillars] ?? []}
        send={send} close={() => setPillars(undefined)}/>
    </Modal>;
  }
  if (passives !== undefined && data.roster[passives]) {
    return <Modal label="Passive specs" close={() => setPassives(undefined)}>
      <PassiveSpecEditor unit={data.roster[passives]!} index={passives} send={send} close={() => setPassives(undefined)} roomSlotCap={room?.slotCap}/>
    </Modal>;
  }
  if (notebook) {
    return <Modal label="Ecology notebook" close={() => setNotebook(false)}>
      <EcologyNotebook visited={data.visited} biome={biome} close={() => setNotebook(false)}/>
    </Modal>;
  }
  return <Modal label="Field journal" close={close}>
    <h2>Field journal</h2>
    <p>{data.seen.length} of {Object.keys(species).length} affinities met · {data.visited.length} of {Object.keys(habitats).length} habitats explored</p>
    {room && (room.levelCap < 100 || room.slotCap < 5) &&
      <p>Room caps: creature levels clamp to {room.levelCap} · {room.slotCap} passive slots per companion.</p>}
    <h3>{habitats[biome]?.name}</h3><p>{habitats[biome]?.note}</p>
    <p>Local affinities: {habitats[biome]?.kinds.map(k => species[k]).join(", ")}.</p>
    <p>All habitats: {Object.values(habitats).map(h => h.name).join(", ")}.</p>
    <JournalMap seed={seed} x={x} y={y} explored={explored}/>
    <FieldLab send={send} example={example}/>
    <WetnessLab/>
    <HeatLab/>
    <DualLab/>
    <Homestead garden={data.homestead} send={send} seed={seed} level={data.level} x={x} y={y}/>
    <StationJob job={data.job}/>
    <Unlocks data={data} send={send}/>
    <SeasonVotePanel host={host}/>
    <h3>Pack · {data.satchel?.used ?? 0}/{data.satchel?.capacity ?? 12}</h3>
    <p>Clover tufts, river reeds and salt crystals are optional forage. Duels never require them.</p>
    {(data.satchel?.items ?? []).map(item => <p key={item.kind}>{item.name} · {item.count}</p>)}
    <h3>Collection notes</h3>
    {(data.satchel?.notes ?? []).length
      ? data.satchel!.notes.map(note => <details key={note.kind} className="details"><summary>{note.name}</summary><p>{note.note}</p></details>)
      : <p>Gather a patch to add a collection note.</p>}
    <p><button type="button" onClick={() => setNotebook(true)}>Ecology notebook</button></p>
    <FamilyLegend/>
    <h3>Collection · {data.roster.length}/{COLLECTION_SIZE}</h3>
    <p>Wild hunts use your first {PARTY_SIZE}. Friendly duels preview up to six and bring {PARTY_SIZE} when both sides can. Choose a new lead to move it to the front.</p>
    {data.roster.map((c,i) => <section className="entry" style={palette(c.element)} key={`${i}-${c.name}`}>
      <div className="row"><Portrait element={c.element} size={42} variant={c.variant} speciesId={c.speciesId} generation={c.generation}/><b>{c.name} · <FamilyMark kind={c.element}/> · {i === 0 ? "Lead" : i < PARTY_SIZE ? "Party" : "Reserve"}</b>
        {!!i && <button onClick={() => { setRelease(undefined); send({ t: "lead", index: i }); }}>Lead</button>}</div>
      <Details unit={c}/>
      <button type="button" onClick={() => setLoadout(i)}>Loadout · {data.loadouts?.[i]?.preset ?? "beginner"}</button>
      <button type="button" onClick={() => setPillars(i)}>Pillars · {(data.loadoutV3s?.[i] ? ["strike", "guard", "status"].reduce((n, p) => n + (data.loadoutV3s?.[i]?.[p as "strike" | "guard" | "status"]?.length ?? 0), 0) : 0)}/12</button>
      <button type="button" onClick={() => setComposer(i)}>Ability creator</button>
      <button type="button" onClick={() => setTraining(i)}>Training · {data.training?.units[i]?.unspent ?? 0} left</button>
      <button type="button" onClick={() => setPassives(i)}>Passives · {c.passives?.length ?? 0}/{room?.slotCap ?? 5}</button>
      {!!i && <button className="release" onClick={() => {
        if (release !== i) return setRelease(i);
        send({ t: "release", index: i }); setRelease(undefined);
      }}>{release === i ? "Permanently release? Click to confirm" : "Release"}</button>}
    </section>)}
    <h3>Field notes</h3>
    {Object.keys(habitats).map(id => <details key={id} className="details"><summary>{habitats[id]?.name}{data.visited.includes(id) ? "" : " · unvisited"}</summary><p>{habitats[id]?.note}</p></details>)}
    <p>Move with WASD, arrows or hold a direction on the map. Use Space to prepare to swim, E to meet a creature, G to gather a nearby patch. Win to recruit it. Everyone recovers after battle.</p>
    {host && onWatch && <ReplayJournal host={host} onWatch={onWatch}/>}
  </Modal>;
}

const moves: Record<Move, string> = { strike: "Interrupt setup", guard: "Brace for a strike", setup: "Boost vs. guard", switch: "Pick an ally; they take the hit" };

function Fighter({ units, label }: { units: Companion[]; label: string }) {
  const c = units.find(u => u.active) ?? units[0]!;
  return <section className="fighter" style={palette(c.element)}>
    <small>{label} · {units.filter(u => u.hp > 0).length}/{units.length}</small>
    <Portrait element={c.element} size={125} variant={c.variant} speciesId={c.speciesId} generation={c.generation}/>
    <h3>{c.name} <small>Lv. {c.level}</small></h3>
    <HpMeter hp={c.hp} maxHp={c.maxHp} label={`${c.name} health`}/>
    <b>{Math.max(0,Math.round(c.hp))}/{c.maxHp} HP</b>
    <p><FamilyMark kind={c.element}/> · {c.guardType === "ward" ? "Ward" : `${c.guardType} guard`}{c.guardStreak ? ` ×${c.guardStreak}` : ""}</p>
    <p>{c.boosts > 0 && `Boost +${c.boosts} `}{c.statuses.map(s => <span key={`${s.kind}-${s.turnsLeft}`}><StatusMark family={s.kind}/> ({s.turnsLeft}) </span>)}</p>
    <Details unit={c}/>
  </section>;
}

function Battle({ duel, send, close, onWatch }: { duel: Duel; send: Send; close: () => void; onWatch?: () => void }) {
  const spectating = !!duel.spectating;
  const [seconds, setSeconds] = useState(duel.seconds);
  const [rivalSeconds, setRivalSeconds] = useState(duel.rivalSeconds ?? duel.seconds);
  const [windowSeconds, setWindowSeconds] = useState(duel.windowSeconds ?? 0);
  const [bankSeconds, setBankSeconds] = useState(duel.bankSeconds ?? 0);
  const [rivalBankSeconds, setRivalBankSeconds] = useState(duel.rivalBankSeconds ?? 0);
  const [sent, setSent] = useState(-1);
  const [picking, setPicking] = useState(false);
  const [menu, setMenu] = useState<LoadoutCategory>();
  const [forecast, setForecast] = useState<ForecastChoice>(() => defaultForecastChoice(duel));
  const seenTurn = useRef(duel.turn);
  useEffect(() => {
    setSeconds(duel.seconds);
    setRivalSeconds(duel.rivalSeconds ?? duel.seconds);
    setWindowSeconds(duel.windowSeconds ?? 0);
    setBankSeconds(duel.bankSeconds ?? 0);
    setRivalBankSeconds(duel.rivalBankSeconds ?? 0);
    setSent(duel.waiting || duel.result ? duel.turn : -1);
    setPicking(!!duel.replacing);
    if (seenTurn.current !== duel.turn) {
      seenTurn.current = duel.turn;
      setMenu(undefined);
      setForecast(defaultForecastChoice(duel));
    }
    if (duel.result || duel.paused) return;
    const timer = setInterval(() => {
      setWindowSeconds(windowLeft => {
        const nextWindow = Math.max(0, windowLeft - 1);
        const draining = windowLeft <= 0;
        if (!duel.waiting) {
          setSeconds(s => Math.max(0, s - 1));
          if (draining) setBankSeconds(bank => Math.max(0, bank - 1));
        }
        if (!duel.wild) {
          setRivalSeconds(s => Math.max(0, s - 1));
          if (draining) setRivalBankSeconds(bank => Math.max(0, bank - 1));
        }
        return duel.wild ? windowLeft : nextWindow;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [duel]);
  const bench = duel.mine.map((unit, index) => ({ unit, index })).filter(({ unit }) => !unit.active && unit.hp > 0);
  const canSwitch = bench.length > 0;
  const custom = duel.loadout?.preset === "custom";
  const menuChoices = menu ? customLoadoutChoices(duel, menu, moves) : [];
  const replacing = !!duel.replacing && !spectating && !duel.result;
  const actionsReady = !spectating && !duel.result && sent !== duel.turn && !duel.waiting && !replacing;
  const locked = !actionsReady;
  const pickerOpen = (picking || replacing) && !duel.waiting && !duel.result && !spectating;
  const act = (move: Move, target?: number, moveId?: string) => {
    if (move === "switch" && target === undefined) {
      setMenu(undefined);
      setPicking(true);
      return;
    }
    setSent(duel.turn);
    setPicking(false);
    setMenu(undefined);
    if (duel.commitReveal && duel.seat) {
      void commitLocalChoice(duel.id, duel.turn, duel.seat, move, target, moveId, replacing).then(opening => {
        send({ t: "commit", id: duel.id, turn: duel.turn, commitment: opening.commitment });
      });
      return;
    }
    send({
      t: "act", move, id: duel.id, turn: duel.turn,
      ...(target === undefined ? {} : { target }),
      ...(moveId ? { move_id: moveId } : {}),
    });
  };
  useEffect(() => {
    if (!duel.commitReveal || duel.fairnessPhase !== "reveal" || duel.result || spectating) return;
    const opening = readLocalOpening(duel.id, duel.turn, !!duel.replacing);
    if (!opening) return;
    send({
      t: "reveal", id: duel.id, turn: duel.turn, move: opening.move, nonce: opening.nonce,
      ...(opening.target === undefined ? {} : { target: opening.target }),
      ...(opening.moveId ? { move_id: opening.moveId } : {}),
    });
  }, [duel, send, spectating]);
  useEffect(() => {
    if (duel.result || duel.fairnessPhase === "rejected") {
      clearLocalOpening(duel.id, duel.turn);
      clearLocalOpening(duel.id, duel.turn, true);
    } else if (!duel.replacing) {
      clearLocalOpening(duel.id, duel.turn, true);
    }
  }, [duel]);
  useBattleHotkeys({
    enabled: actionsReady || replacing, canSwitch, picking: picking || replacing, benchCount: bench.length,
    custom, menuOpen: !!menu && !picking, menuCount: menuChoices.length,
    onMove: act,
    onPick: slot => { const entry = bench[slot]; if (entry) act("switch", entry.index); },
    onCancel: () => { if (!replacing) setPicking(false); },
    onCategory: category => { setPicking(false); setMenu(category); },
    onMenuPick: slot => {
      const choice = menuChoices[slot];
      if (choice) {
        setForecast({ move: choice.live, moveId: duel.customMovesLive ? choice.moveId : undefined });
        act(choice.live, undefined, choice.moveId);
      }
    },
    onMenuCancel: () => setMenu(undefined),
  });
  useBattleActionFocus(actionsReady || replacing, duel.turn, picking || replacing, !!menu && !picking && !replacing);
  return <Modal label="Simultaneous battle">
    <div className="battle">
      <b>{spectating ? `Watching · delayed · ${duel.names?.[0] ?? "Left"} vs ${duel.names?.[1] ?? "Right"}` : duel.arena ? `Open Arena · Level ${duel.mine[0]?.level ?? 50}` : duel.wild ? (duel.theirs.length > 1 ? "Wild pack" : "Wild encounter") : "Friendly duel · Level 5"} · {duel.result ? `${duel.turn} turns` : `Turn ${duel.turn + 1}${duel.wild || duel.arena ? ` · ${seconds}s` : ""}${duel.paused ? " · paused" : ""}`}</b>
      {!spectating && !duel.wild && !duel.arena && !duel.result && <div className="clocks" aria-label="Battle clocks">
        <span>You {seconds}s · bank {bankSeconds}s</span>
        <span>{duel.rival} {rivalSeconds}s · bank {rivalBankSeconds}s</span>
        <span>Window {windowSeconds}s</span>
      </div>}
      <p className="sr-only" aria-live="polite" aria-atomic="true">{battleAnnouncement(duel, picking || replacing)}</p>
      <CombatMotion duel={duel} mine={<Fighter units={duel.mine} label={spectating ? (duel.names?.[0] ?? "Left") : "You"}/>} theirs={<Fighter units={duel.theirs} label={spectating ? (duel.names?.[1] ?? "Right") : duel.wild ? "Wild" : duel.rival}/>}/>
      <div className="record">
        {duel.last.length ? <b>{spectating ? `${duel.names?.[0] ?? "Left"}: ${duel.last[0]} · ${duel.names?.[1] ?? "Right"}: ${duel.last[1]}` : `You: ${duel.last[0]} · Rival: ${duel.last[1]}`}</b> : spectating ? "Delayed view. Unrevealed moves stay hidden." : "Choose in secret. Both sides act together."}
        {duel.lines.map((line, i) => <div key={i}>{line}</div>)}
      </div>
      <details className="details">
        <summary>Battle notes & teams</summary>
        <p>Strike interrupts setup. Guard is strongest against its own channel and weakens with repeated use. Setup adds 12% to your stronger attack. A custom status move applies its family unless a Strike interrupts it. Switching clears boosts. Pick which living bench ally comes in; that ally takes the hit. After a faint, pick who comes in; timeout sends the next living ally.</p>
        <p>Intensity fades during contact. The area under that curve measures total exposure. Higher defense makes the pulse fade faster. The percentages are a game model, not physical measurements.</p>
        {[duel.mine, duel.theirs].map((team, side) => <div key={side}>
          <b>{side ? "Rival" : "Your team"}</b>
          {team.map((u,i) => <div key={i}>{u.name} · {u.hp}/{u.maxHp} HP · <FamilyMark kind={u.element}/> · {u.channel} · <StatusMark family={u.statusFamily}/></div>)}
        </div>)}
      </details>
      {!spectating && !duel.result && !replacing && <DamageCalc duel={duel} send={send} choice={forecast} onChoice={setForecast}/>}
      {spectating ? <><p>Read-only delayed view. You cannot act.</p>
        <button className="primary" onClick={close}>Stop watching</button></> : duel.result ? <><h3>{duel.result}</h3>
        {!duel.wild && !duel.arena && <>
          <button type="button" className="dark" onClick={() => send({ t: "rematch", id: duel.id })}>Rematch</button>
          <button type="button" className="flee" onClick={() => send({ t: "decline", id: duel.id })}>Decline rematch</button>
          {duel.rematchYou && <p>Waiting for your rival to rematch.</p>}
          {duel.rematchThem && !duel.rematchYou && <p>Rival wants a rematch.</p>}
        </>}
        {onWatch && <button type="button" className="dark" onClick={onWatch}>Watch replay</button>}
        <button className="primary" onClick={close}>Back to the wilds</button></> : <>
        {duel.waiting && <p>{duel.commitReveal && duel.fairnessPhase === "reveal" ? "Opening commitment…" : duel.commitReveal ? "Commitment locked. Waiting for your rival…" : "Move locked. Waiting for your rival…"}</p>}
        <BattleMoves duel={duel} locked={locked} canSwitch={!!bench.length} moves={moves} onAct={(move, moveId) => act(move, undefined, moveId)} onSwitch={() => { setMenu(undefined); setPicking(true); }} menu={menu} onMenu={next => { setPicking(false); setMenu(next); }} onPreview={(move, moveId) => setForecast({ move, moveId })}/>
        <p className="battle-keys">{replacing
          ? "Keyboard: 1–n choose who comes in after the faint. Timeout sends the next living ally. Tab and Enter also work."
          : picking
          ? "Keyboard: 1–n choose a bench ally, Escape cancels switch. Tab and Enter also work."
          : menu
            ? "Keyboard: 1–n choose a listed ability, Escape cancels the menu. Tab and Enter also work."
            : custom
              ? "Keyboard: 1 Strike menu, 2 Guard menu, 3 Status menu, 4 Switch. Tab and Enter also work."
              : "Keyboard: 1 Strike, 2 Guard, 3 Setup, 4 Switch. Tab and Enter also work."}</p>
        {pickerOpen && <div className="bench" role="group" aria-label={replacing ? "Send in a bench ally" : "Switch to a bench ally"}>
          <p>{replacing
            ? `Choose who comes in after the faint. Timeout sends the next living ally. Keys 1–${bench.length} choose.`
            : `Choose who takes the field. The incoming ally takes this turn's hit. Keys 1–${bench.length} choose, Escape cancels.`}</p>
          {bench.map(({ unit, index }, slot) =>
            <button key={`${index}-${unit.name}`} type="button" aria-keyshortcuts={String(slot + 1)} onClick={() => act("switch", index)}>
              {unit.name}<small>{Math.max(0, Math.round(unit.hp))}/{unit.maxHp} HP · <FamilyMark kind={unit.element}/> · {slot + 1}</small>
            </button>)}
          {!replacing && <button type="button" className="flee" onClick={() => setPicking(false)}>Cancel switch</button>}
        </div>}
        {duel.wild && <button type="button" className="flee" onClick={() => send({ t: "flee", id: duel.id })}>Flee encounter</button>}
        {duel.arena && <button type="button" className="flee" onClick={() => send({ t: "arena-forfeit" })}>Forfeit Open Arena bout</button>}
      </>}
    </div>
  </Modal>;
}

function PackEncounter({ preview, send, close, huntAlone }: {
  preview: PackPreview; send: Send; close: () => void; huntAlone: () => void;
}) {
  return <Modal label="Pack encounter preview" close={close}>
    <h2>Pack encounter</h2>
    <p>This optional fight fields {preview.packSize} wild spirits against your party of {preview.partySize}. Meet still starts a solo hunt with one creature.</p>
    <div className="pack-preview">
      {preview.members.map((unit, index) =>
        <section className="entry" style={palette(unit.element)} key={`${index}-${unit.name}-${unit.level}`}>
          <div className="row">
            <Portrait element={unit.element} size={42} variant={unit.variant} speciesId={unit.speciesId} generation={unit.generation}/>
            <b>{unit.name} · <FamilyMark kind={unit.element}/> · Lv. {unit.level}{index === 0 ? " · Lead" : ""}</b>
          </div>
          <Details unit={unit}/>
        </section>)}
    </div>
    <button type="button" className="primary" onClick={() => send({ t: "packStart", id: preview.id })}>Start pack encounter</button>
    <button type="button" className="dark" onClick={huntAlone}>Hunt this spirit alone</button>
    <button type="button" className="flee" onClick={close}>Keep walking</button>
  </Modal>;
}

function PreviewCard({ unit, order, disabled, onPick }: {
  unit: PreviewCandidate; order?: number; disabled?: boolean; onPick?: () => void;
}) {
  return <button type="button" className={`choice paper preview-card${order !== undefined ? " picked" : ""}`} style={palette(unit.element)} disabled={disabled} onClick={onPick}>
    <span className="card-body"><strong>{unit.name}</strong>
      <span className="trait"><FamilyMark kind={unit.element}/> · Lv. {unit.level}{order !== undefined ? ` · Pick ${order + 1}` : ""}</span>
      <Stats unit={unit}/>
      <small>{unit.channel} · {unit.guardType} · resists {unit.resistance.join(", ") || "none"}</small>
      <small>Loadout · {unit.loadout.preset === "beginner" ? "Beginner Strike / Guard / Setup / Switch" : (unit.loadout.moves.map(move => move.display_title).join(", ") || "Custom")}{unit.trait ? ` · ${unit.trait.name}` : " · No trait"}</small>
      <Details unit={unit}/>
    </span>
  </button>;
}

function TeamLineup({ lineup, send, close }: { lineup: TeamPreview; send: Send; close: () => void }) {
  const bring = lineup.bring || Math.min(PARTY_SIZE, lineup.mine.length);
  const [picks, setPicks] = useState<number[]>(lineup.mineSlots ?? (lineup.mine.length === bring ? lineup.mine.map((_, i) => i) : []));
  const [seconds, setSeconds] = useState(lineup.seconds);
  useEffect(() => {
    setSeconds(lineup.seconds);
    if (lineup.mineSlots) setPicks(lineup.mineSlots);
    else if (lineup.mine.length === bring) setPicks(lineup.mine.map((_, i) => i));
    if (lineup.result || lineup.locked) return;
    const timer = setInterval(() => setSeconds(s => Math.max(0, s - 1)), 1000);
    return () => clearInterval(timer);
  }, [lineup]);
  const toggle = (index: number) => {
    if (lineup.locked || lineup.result) return;
    setPicks(current => current.includes(index) ? current.filter(slot => slot !== index) : current.length < bring ? [...current, index] : current);
  };
  return <Modal label="Team preview" close={lineup.result ? close : undefined}>
    <div className="team-preview">
      <h2>Bring {bring}</h2>
      <p>{lineup.result ? lineup.result : lineup.locked ? "Team locked. Waiting for your rival…" : `Choose ${bring} distinct companions in order. ${seconds}s`}</p>
      {lineup.rivalLocked && !lineup.revealed && <p>{lineup.rival} has locked a team.</p>}
      <h3>Your candidates</h3>
      <div className="preview-grid">{lineup.mine.map((unit, index) =>
        <PreviewCard key={`mine-${index}-${unit.name}`} unit={unit} order={picks.includes(index) ? picks.indexOf(index) : undefined} disabled={!!lineup.locked || !!lineup.result} onPick={() => toggle(index)}/>)}</div>
      <h3>{lineup.rival}&apos;s candidates</h3>
      <div className="preview-grid">{lineup.theirs.map((unit, index) =>
        <PreviewCard key={`theirs-${index}-${unit.name}`} unit={unit} order={lineup.revealed?.theirs.includes(index) ? lineup.revealed.theirs.indexOf(index) : undefined} disabled/>)}</div>
      {lineup.revealed && <p>Locked order · You: {lineup.revealed.mine.map(i => lineup.mine[i]?.name).join(", ")} · Rival: {lineup.revealed.theirs.map(i => lineup.theirs[i]?.name).join(", ")}</p>}
      {lineup.result ? <button type="button" className="primary" onClick={close}>Back to the wilds</button> : <>
        <button type="button" className="primary" disabled={!!lineup.locked || picks.length !== bring} onClick={() => send({ t: "lock", id: lineup.id, slots: picks })}>Lock team</button>
        <button type="button" className="flee" disabled={!!lineup.locked} onClick={() => send({ t: "decline", id: lineup.id })}>Decline</button>
      </>}
    </div>
  </Modal>;
}

export default function Expedition() {
  const { ready, journal, room, target, join, invitation, example, error, frame, scene, duel, setDuel, pack, setPack, lineup, setLineup, arena, send, notice, setNotice, invite, setInvite, saveError, retrySave, privateLink, liveWatch, setLiveWatch, moderation, queue, setQueue } = useExpedition();
  const [server, setServer] = useState(false);
  const [guide, setGuide] = useState(false);
  const [rankedOpen, setRankedOpen] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const [trail, setTrail] = useState<{ seed: string; cells: Set<string> }>({ seed: "", cells: new Set() });
  const [replayWatch, setReplayWatch] = useState<string>();
  const openedReplay = useRef(false);
  const me = frame?.players.find(p => p.id === ready?.id);
  useEffect(() => {
    if (!ready?.seed) return;
    const restored = journal?.explored ?? [];
    const here = me ? tileKey(worldToTile(me.x, me.y)) : undefined;
    setTrail(prev => {
      const cells = prev.seed === ready.seed ? new Set(prev.cells) : new Set<string>();
      let changed = prev.seed !== ready.seed;
      for (const key of restored) {
        if (typeof key !== "string" || cells.has(key)) continue;
        cells.add(key);
        changed = true;
      }
      if (here && !cells.has(here)) {
        cells.add(here);
        changed = true;
      }
      if (!changed) return prev;
      return { seed: ready.seed, cells };
    });
  }, [ready?.seed, journal?.explored, me?.x, me?.y]);
  const playing = !!(me && frame && ready && journal?.roster?.length);
  const choosing = !!(ready?.options?.length && !journal?.roster?.length);
  const wet = !!(ready && me && !drySurfaceAt(ready.seed, Math.floor(me.x / WORLD_TILE_PX), Math.floor(me.y / WORLD_TILE_PX)));
  const watching = !!replayWatch;
  const spectating = !!liveWatch;
  const sendLive = useCallback<Send>(msg => {
    if ((!watching && !spectating) || msg.t === "leaveWatch") send(msg);
  }, [watching, spectating, send]);
  const nearbyWilds = me ? scene.current.wilds
    .filter(w => (w.element === "AQ") === wet)
    .sort((a,b) => distance(me,a) - distance(me,b)) : [];
  const near = me ? nearbyWilds.find(w => distance(me, w) <= REACH) : undefined;
  const rival = me && frame?.players.find(p => p.id !== me.id && !p.busy && distance(me,p) <= 96);
  const busyRival = me && frame?.players.find(p => p.id !== me.id && p.busy && distance(me, p) <= 96);
  const forage = me ? (scene.current.nodes ?? []).filter(node => distance(me, node) <= REACH)
    .sort((a, b) => distance(me, a) - distance(me, b))[0] : undefined;
  const meet = () => watching ? undefined : near ? sendLive({ t: "meet", id: near.id }) : setNotice("Move closer to a wild spirit.");
  const gather = () => watching ? undefined : forage ? sendLive({ t: "gather", id: forage.id }) : setNotice("Move closer to a gatherable patch.");
  const interact = () => { if (near) meet(); else if (forage) gather(); else meet(); };
  const hosts = server || !!error || !!invitation;
  const watchReplay = (id: string) => {
    if (!isSafeReplayId(id) || !target?.url) return;
    rememberReplay(target.url, id);
    setGuide(false);
    setDuel(undefined);
    setReplayWatch(id);
  };
  useEffect(() => {
    if (duel?.result && duel.id && target?.url) rememberReplay(target.url, duel.id);
  }, [duel?.id, duel?.result, target?.url]);
  useEffect(() => {
    if (!playing || openedReplay.current) return;
    const id = new URLSearchParams(location.search).get("replay");
    if (id && isSafeReplayId(id)) {
      openedReplay.current = true;
      setReplayWatch(id);
    }
  }, [playing]);
  const shareUrl = target && ready ? `${location.origin}/?world=${encodeURIComponent(new URL(target.url).origin)}` : "";
  const privateUrl = target && privateLink ? privateInviteHref(location.origin, new URL(target.url).origin, privateLink.code) : "";
  const closeServer = () => {
    if (invitation) {
      try { join(endpoint(localStorage.getItem("wildloom.host") || "")); }
      catch { setInvalid(true); return; }
    }
    setServer(false);
    setInvalid(false);
  };
  return <main className={`expedition${playing ? " playing" : ""}`}>
    <a className="skip" href={playing ? "#expedition-controls" : "#expedition-main"}>{playing ? "Skip to controls" : "Skip to content"}</a>
    {!playing && <Valley/>}
    {playing && <Landscape id={ready.id} seed={ready.seed} scene={scene} paused={hosts || guide || rankedOpen || !!duel || watching || !!pack || !!lineup || !!arena} send={sendLive} interact={interact} gather={gather}/>}
    <header>
      {playing ? <button className="dark location" onClick={() => setGuide(true)}>
        <Portrait element={journal.roster[0]!.element} size={44} variant={journal.roster[0]!.variant} speciesId={journal.roster[0]!.speciesId} generation={journal.roster[0]!.generation}/>
        <span><b>{habitats[frame.biome]?.name}</b><small>{journal.name} · Lv. {journal.level} · {journal.level === 100 ? "MAX" : `${journal.xp}/${journal.needed} XP`}</small></span>
      </button> : <Brand/>}
      <div className="row">
        <AudioControl playing={playing} x={me?.x} y={me?.y} water={wet} duel={duel}/>
        {playing && <button className="dark" onClick={() => setGuide(true)}>Journal</button>}
        {playing && <button className="dark" onClick={() => sendLive({ t: "arena-enter" })}>Open Arena</button>}
        {playing && <button className="dark" onClick={() => setRankedOpen(true)}>Ranked</button>}
        <button className="dark server" onClick={() => setServer(true)}><i/>{ready?.host || "Server"}{playing && ` · ${frame.guests ?? frame.players.length}`} <span>⌄</span></button>
        {!playing && <a className="privacy-link" href="/privacy">Privacy</a>}
      </div>
    </header>
    {!playing && !hosts && (choosing ? <div id="expedition-main" tabIndex={-1}><Starter options={ready!.options} send={send}/></div> :
      <div className="loading" role="status" id="expedition-main" tabIndex={-1}>Joining the wilds…</div>)}
    {playing && <>
      <div className="controls" id="expedition-controls" tabIndex={-1}>
        {nearbyWilds.length > 0 && <ul className="nearby-wilds" aria-label="Nearby wilds">
          {nearbyWilds.slice(0, 6).map(wild => <li key={wild.id}>
            <b>{wild.name}</b> · <FamilyMark kind={wild.element}/> · Lv. {wild.level}
          </li>)}
        </ul>}
        <div className="row">
          {near && <button className="gold" onClick={meet}>Meet {near.name} · <FamilyMark kind={near.element}/> · Lv. {near.level} <kbd>E</kbd></button>}
          {near && !watching && <button type="button" className="dark" onClick={() => sendLive({ t: "packPreview", id: near.id })}>Pack encounter</button>}
          {forage && !watching && <button className="gold" onClick={gather}>Gather {forage.name} <kbd>G</kbd></button>}
          {rival && <button className="dark" onClick={() => sendLive({ t: "challenge", id: rival.id })}>Duel {rival.name}</button>}
          {busyRival && !spectating && <button className="dark" onClick={() => sendLive({ t: "spectate", id: busyRival.id })}>Watch {busyRival.name}</button>}
          <button className={frame.shore ? "gold" : "dark"} disabled={wet || watching} onClick={() => sendLive({ t: "swim" })}>
            {wet ? "Swimming" : frame.swimming ? "Swim ready ✓" : "Swim"} <kbd>Space</kbd>
          </button>
        </div>
        <small className="dark">{frame.shore ? "Swim to cross the shoreline" : "Move with WASD, arrows or hold on the map"}</small>
      </div>
      {invite && !duel && <div className="invite dark">{invite.name} wants to duel.
        <button onClick={() => { sendLive({ t: "accept", id: invite.from }); setInvite(undefined); }}>Accept</button>
        <button onClick={() => setInvite(undefined)}>Decline</button></div>}
      {duel?.result && !duel.wild && !spectating && <div className="invite dark">
        {duel.rematchThem ? "Rival wants a rematch." : "Friendly duel ended."}
        <button onClick={() => sendLive({ t: "rematch", id: duel.id })}>Rematch</button>
        <button onClick={() => sendLive({ t: "decline", id: duel.id })}>Decline</button>
      </div>}
      {guide && !duel && !watching && <FieldGuide data={journal} biome={frame.biome} close={() => setGuide(false)} send={sendLive} example={example} seed={ready.seed} x={me.x} y={me.y} explored={trail.seed === ready.seed ? trail.cells : new Set()} host={target?.url} onWatch={watchReplay} room={room}/>}
      {pack && !duel && !watching && <PackEncounter preview={pack} send={sendLive} close={() => { sendLive({ t: "packCancel", id: pack.id }); setPack(undefined); }} huntAlone={() => { if (near) sendLive({ t: "meet", id: near.id }); setPack(undefined); }}/>}
      {lineup && !duel && !watching && <TeamLineup lineup={lineup} send={sendLive} close={() => setLineup(undefined)}/>}
      {arena && !duel && !watching && <Modal label="Open Arena" close={() => sendLive({ t: "arena-leave" })}>
        <ArenaPanel arena={arena} send={sendLive} close={() => sendLive({ t: "arena-leave" })}/>
      </Modal>}
      {rankedOpen && !duel && !watching && <Modal label="Ranked queue" close={() => setRankedOpen(false)}>
        <RankedQueue playing={playing} worldUrl={target?.url} readyRanked={ready.ranked} readyRankedRequested={ready.rankedRequested}
          preview={queue} send={sendLive} onClear={() => setQueue(undefined)}/>
      </Modal>}
      {duel && !watching && <Battle key={duel.id} duel={duel} send={sendLive} close={() => setDuel(undefined)} onWatch={() => watchReplay(duel.id)}/>}
      {watching && target?.url && replayWatch && <ReplayViewer id={replayWatch} host={target.url} close={() => setReplayWatch(undefined)}/>}
      {liveWatch && !watching && <Battle key={`watch-${liveWatch.id}-${liveWatch.turn}-${liveWatch.result ?? ""}`} duel={liveWatch} send={sendLive} close={() => { sendLive({ t: "leaveWatch" }); setLiveWatch(undefined); }}/>}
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
        {!error && playing && <>
          <button type="button" className="dark" onClick={() => send({ t: "mint" })}>Create private invite</button>
          {privateUrl && <label>Private duel link
            <input readOnly value={privateUrl} onFocus={e => e.target.select()}/>
            <small>Expires in five minutes. The code starts a friendly duel after both join.</small>
          </label>}
        </>}
        <a href="/?classic=1">Account lobby & classic game</a>
      </form>
      <AccountLink worldUrl={target?.url} onLinked={() => { if (target) join(target.url); }}/>
      <GuestPrivacy worldUrl={target?.url}/>
      {!error && <ExpeditionModeration playing={playing} selfId={ready?.id} players={frame?.players ?? []} send={send}
        hostModeration={ready?.moderation} hostModerator={ready?.moderator} book={moderation}/>}
    </Modal>}
    {saveError && <div role="alert" className="invite dark">{saveError}
      <button type="button" onClick={retrySave}>Retry</button>
    </div>}
    {notice && <div role="status" className="toast dark">{notice}</div>}
  </main>;
}
