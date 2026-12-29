"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  EXPEDITION_ABSORB_HEAL_LIVE, EXPEDITION_CUSTOM_MOVES_LIVE, EXPEDITION_LOADOUT_BUDGET, EXPEDITION_LOADOUT_MAX_MOVES,
  EXPEDITION_MOVE_TEMPLATES, PRICE_ABSORB_HEAL, beginnerLoadout, liveActionForMove, priceExpeditionBuild,
  priceExpeditionMove, statusFamilyForMove, viewLoadout,
  type Companion, type Duel, type ExpeditionLoadoutMoveInput, type ExpeditionLoadoutView,
  type ExpeditionMoveDraft, type ExpeditionMoveTemplateId, type Intent, type Move,
} from "@wildloom/protocol";

type Send = (msg: Intent) => void;

const TEMPLATES = Object.values(EXPEDITION_MOVE_TEMPLATES);

const compactFromView = (loadout: ExpeditionLoadoutView | undefined): ExpeditionLoadoutMoveInput[] =>
  (loadout?.preset === "custom" ? loadout.moves : []).map(move => ({
    move_id: move.move_id,
    template_id: move.template_id,
    display_title: move.display_title,
    base_power: move.base_power,
    accuracy: move.accuracy,
    pierce: move.pierce,
    guard_value: move.guard_value,
    element: move.element,
  }));

function draftsFrom(moves: ExpeditionLoadoutMoveInput[]): ExpeditionMoveDraft[] {
  return moves.map((move, slot) => {
    const template = EXPEDITION_MOVE_TEMPLATES[move.template_id];
    return {
      ...template,
      move_id: move.move_id || `${move.template_id}.slot${slot + 1}`,
      display_title: move.display_title || template.display_title,
      base_power: move.base_power ?? template.base_power,
      accuracy: move.accuracy ?? template.accuracy,
      pierce: move.pierce ?? template.pierce,
      guard_value: move.guard_value ?? template.guard_value,
      element: move.element ?? template.element,
    };
  });
}

function hasGuardMove(moves: ExpeditionLoadoutMoveInput[]): boolean {
  return moves.some(move => EXPEDITION_MOVE_TEMPLATES[move.template_id]?.kind === "guard");
}

function estimate(moves: ExpeditionLoadoutMoveInput[], absorbHeal = false) {
  try {
    const priced = priceExpeditionBuild(draftsFrom(moves));
    if (absorbHeal && !hasGuardMove(moves)) {
      return { total: priced.total, error: "absorb-heal needs a Guard move in the loadout" };
    }
    const total = absorbHeal
      ? Math.ceil((priced.total + PRICE_ABSORB_HEAL) * 100 - 1e-9) / 100
      : priced.total;
    if (!priced.legal) return { total, error: priced.reason ?? "Illegal draft" };
    if (total > EXPEDITION_LOADOUT_BUDGET) {
      return { total, error: `build costs ${total} which exceeds budget ${EXPEDITION_LOADOUT_BUDGET}` };
    }
    return { total, error: "" };
  } catch (err) {
    return { total: 0, error: err instanceof Error ? err.message : "Illegal draft" };
  }
}

export function LoadoutEditor({
  unit, index, loadout, send, close,
}: {
  unit: Companion; index: number; loadout?: ExpeditionLoadoutView; send: Send; close: () => void;
}) {
  const [preset, setPreset] = useState<"beginner" | "custom">(loadout?.preset ?? "beginner");
  const [moves, setMoves] = useState<ExpeditionLoadoutMoveInput[]>(() => compactFromView(loadout));
  const [absorbHeal, setAbsorbHeal] = useState(loadout?.preset === "custom" && loadout.absorbHeal === true);
  const [templateId, setTemplateId] = useState<ExpeditionMoveTemplateId>("expedition.physical.slam");
  const [title, setTitle] = useState("Slam");
  const [power, setPower] = useState(55);
  const [accuracy, setAccuracy] = useState(90);
  const [pierce, setPierce] = useState(0.1);
  const [guard, setGuard] = useState(38);
  const template = EXPEDITION_MOVE_TEMPLATES[templateId];
  const powered = template.kind === "physical" || template.kind === "pulse";
  const preview = useMemo(() => {
    try {
      return priceExpeditionMove({
        ...template,
        move_id: `${templateId}.draft`,
        display_title: title || template.display_title,
        base_power: powered ? power : 0,
        accuracy,
        pierce: powered ? pierce : 0,
        guard_value: template.kind === "guard" ? guard : 0,
      });
    } catch {
      return undefined;
    }
  }, [template, templateId, title, power, accuracy, pierce, guard, powered]);
  const hasGuard = hasGuardMove(moves);
  const paidAbsorbHeal = absorbHeal && hasGuard;
  const absorbHealLive = loadout?.absorbHealLive ?? EXPEDITION_ABSORB_HEAL_LIVE;
  const local = preset === "custom" ? estimate(moves, paidAbsorbHeal) : { total: 0, error: "" };
  const hostTotal = loadout?.preset === "custom" ? loadout.total : 0;
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    root.current?.querySelector<HTMLButtonElement>("button")?.focus();
  }, []);

  const pickTemplate = (id: ExpeditionMoveTemplateId) => {
    const next = EXPEDITION_MOVE_TEMPLATES[id];
    setTemplateId(id);
    setTitle(next.display_title);
    setPower(next.base_power);
    setAccuracy(next.accuracy);
    setPierce(next.pierce);
    setGuard(next.guard_value);
  };

  const addMove = () => {
    if (moves.length >= EXPEDITION_LOADOUT_MAX_MOVES) return;
    const slot = moves.length + 1;
    setMoves(current => [...current, {
      move_id: `${templateId}.slot${slot}.${Date.now().toString(36)}`,
      template_id: templateId,
      display_title: title.trim() || template.display_title,
      base_power: powered ? power : 0,
      accuracy,
      pierce: powered ? pierce : 0,
      guard_value: template.kind === "guard" ? guard : 0,
    }]);
    setPreset("custom");
  };

  const save = () => {
    if (preset === "beginner") {
      send({ t: "loadout", index, preset: "beginner" });
      close();
      return;
    }
    send({ t: "loadout", index, preset: "custom", moves, total: local.total, absorbHeal: paidAbsorbHeal });
    close();
  };

  return <div className="loadout" ref={root}>
    <h2>Loadout · {unit.name}</h2>
    <p>Equip up to {EXPEDITION_LOADOUT_MAX_MOVES} priced moves. The host recomputes every cost from the draft; a client total is ignored. Classic composer stays at /app/composer.</p>
    <p>Beginner preset keeps Strike, Guard, Setup and Switch. {EXPEDITION_CUSTOM_MOVES_LIVE ? "Custom moves resolve in battle." : "Custom moves are saved and listed in battle; live turns still use Strike, Guard, Setup and Switch."}</p>
    <p className="battle-keys">Keyboard: Tab through presets and fields, Enter to activate, Escape to return to the journal.</p>
    <div className="row loadout-presets">
      <button type="button" className={preset === "beginner" ? "gold" : "dark"} onClick={() => setPreset("beginner")}>Beginner preset</button>
      <button type="button" className={preset === "custom" ? "gold" : "dark"} onClick={() => setPreset("custom")}>Custom loadout</button>
    </div>
    {preset === "beginner" ? <p>Strike, Guard, Setup and Switch. Seal falls back to Guard, or Setup if Guard is locked.</p> : <>
      <p>Host budget {loadout?.budget ?? EXPEDITION_LOADOUT_BUDGET}. Last saved host total {hostTotal}. Local estimate {local.total}{local.error ? ` · ${local.error}` : ""}.</p>
      <ol className="loadout-list">{moves.map((move, i) =>
        <li key={move.move_id}>
          <b>{move.display_title}</b> · {move.template_id} · maps to {liveActionForMove(EXPEDITION_MOVE_TEMPLATES[move.template_id].kind)}
          <button type="button" onClick={() => setMoves(current => {
            const next = current.filter((_, n) => n !== i);
            if (!hasGuardMove(next)) setAbsorbHeal(false);
            return next;
          })}>Remove</button>
        </li>)}</ol>
      {moves.length < 2 && <p role="status">Custom loadouts need at least two moves so Seal has a legal default.</p>}
      <fieldset className="loadout-create">
        <legend>Create ability</legend>
        <label>Template
          <select value={templateId} onChange={e => pickTemplate(e.target.value as ExpeditionMoveTemplateId)}>
            {TEMPLATES.map(item => <option key={item.template_id} value={item.template_id}>{item.display_title}</option>)}
          </select>
        </label>
        <label>Title<input value={title} maxLength={24} onChange={e => setTitle(e.target.value)}/></label>
        {template.kind === "guard"
          ? <label>Guard value<input type="number" min={1} max={80} value={guard} onChange={e => setGuard(Number(e.target.value))}/></label>
          : powered
            ? <>
              <label>Power<input type="number" min={0} max={160} value={power} onChange={e => setPower(Number(e.target.value))}/></label>
              <label>Pierce<input type="number" min={0} max={1} step={0.05} value={pierce} onChange={e => setPierce(Number(e.target.value))}/></label>
            </>
            : <p>Status applies {statusFamilyForMove(template) ?? "the chosen family"} with the live resist and Ward rules.</p>}
        <label>Accuracy<input type="number" min={0} max={100} value={accuracy} onChange={e => setAccuracy(Number(e.target.value))}/></label>
        <p>Draft estimate {preview ? `${preview.total} points` : "invalid"} · slot {moves.length}/{EXPEDITION_LOADOUT_MAX_MOVES}</p>
        <button type="button" className="dark" disabled={moves.length >= EXPEDITION_LOADOUT_MAX_MOVES} onClick={addMove}>Add to loadout</button>
      </fieldset>
      <fieldset className="loadout-absorb">
        <legend>Absorb-heal</legend>
        <p>Costs {PRICE_ABSORB_HEAL} extra points if this loadout includes a Guard. The host recomputes the add-on and ignores a client total. {absorbHealLive ? "Paid Guard converts prevented HP into healing, never more than Guard actually prevented." : "Live Guard does not heal yet."}</p>
        <label>
          <input type="checkbox" checked={paidAbsorbHeal} disabled={!hasGuard} onChange={e => setAbsorbHeal(e.target.checked)}/>
          Buy absorb-heal for {PRICE_ABSORB_HEAL} points
        </label>
        {!hasGuard && <p role="status">Add a Guard move before buying absorb-heal.</p>}
      </fieldset>
    </>}
    <button type="button" className="primary" onClick={save}>Save loadout</button>
    <button type="button" className="flee" onClick={close}>Back to journal</button>
  </div>;
}

export type LoadoutCategory = "strike" | "guard" | "status";

export type LoadoutMenuChoice = {
  id: string;
  title: string;
  live: Move;
  detail: string;
  moveId?: string;
};

const CATEGORIES: { id: LoadoutCategory; label: string; live: Move; hint: string }[] = [
  { id: "strike", label: "strike", live: "strike", hint: "Known strikes" },
  { id: "guard", label: "guard", live: "guard", hint: "Known guards" },
  { id: "status", label: "status", live: "setup", hint: "Known status" },
];

export function customLoadoutChoices(
  duel: Duel,
  category: LoadoutCategory,
  hints: Record<Move, string>,
): LoadoutMenuChoice[] {
  const loadout = duel.loadout ?? viewLoadout(beginnerLoadout());
  const live: Move = category === "status" ? "setup" : category;
  const listed = loadout.moves.filter(move => move.liveAction === live);
  const equipped = listed.map(move => ({
    id: move.move_id,
    title: move.display_title,
    live: move.liveAction,
    detail: duel.customMovesLive
      ? `${move.cost} pts · ${move.kind === "guard"
        ? `guard ${move.guard_value}`
        : move.kind === "status"
          ? `status ${statusFamilyForMove(move) ?? "family"}`
          : `power ${move.base_power}`}`
      : `${move.cost} pts · resolves as ${move.liveAction} for now`,
    moveId: duel.customMovesLive ? move.move_id : undefined,
  }));
  if (duel.customMovesLive && (category !== "status" || equipped.length > 0)) return equipped;
  return [
    ...equipped,
    { id: `live-${live}`, title: category === "status" ? "Setup" : `Use live ${live}`, live, detail: hints[live] },
  ];
}

export function BattleMoves({
  duel, locked, canSwitch, moves, onAct, onSwitch, menu, onMenu, onPreview,
}: {
  duel: Duel; locked: boolean; canSwitch: boolean;
  moves: Record<Move, string>;
  onAct: (move: Move, moveId?: string) => void;
  onSwitch: () => void;
  menu?: LoadoutCategory;
  onMenu?: (next: LoadoutCategory | undefined) => void;
  onPreview?: (move: Move, moveId?: string) => void;
}) {
  const loadout = duel.loadout ?? viewLoadout(beginnerLoadout());
  const custom = loadout.preset === "custom";
  const [localOpen, setLocalOpen] = useState<LoadoutCategory>();
  const open = onMenu ? menu : localOpen;
  const setOpen = onMenu ?? setLocalOpen;
  if (!custom) {
    return <div className="moves" id="battle-actions">{(Object.keys(moves) as Move[]).map((move, index) =>
      <button type="button" key={move} aria-keyshortcuts={String(index + 1)} disabled={locked || (move === "switch" && !canSwitch)} onClick={() => move === "switch" ? onSwitch() : onAct(move)}>
        {move}<small>{moves[move]} · {index + 1}</small>
      </button>)}</div>;
  }
  const choices = open ? customLoadoutChoices(duel, open, moves) : [];
  return <>
    {!duel.customMovesLive && <p className="loadout-note">Equipped moves are listed here. Live combat still resolves Strike, Guard, Setup and Switch.</p>}
    {loadout.absorbHeal && !loadout.absorbHealLive && <p className="loadout-note">Absorb-heal is equipped. Live Guard does not heal yet.</p>}
    <div className="moves" id="battle-actions">
      {CATEGORIES.map((category, index) =>
        <button type="button" key={category.id} aria-keyshortcuts={String(index + 1)} disabled={locked} onClick={() => setOpen(open === category.id ? undefined : category.id)}>
          {category.label}<small>{category.hint} · {index + 1}</small>
        </button>)}
      <button type="button" aria-keyshortcuts="4" disabled={locked || !canSwitch} onClick={onSwitch}>
        switch<small>{moves.switch} · 4</small>
      </button>
    </div>
    {open && !locked && <div className="bench loadout-menu" role="group" aria-label={`${open} abilities`}>
      <p>{open === "status" && choices.some(choice => choice.moveId)
        ? "Choose a known status."
        : open === "status"
          ? "No status move is equipped. Setup boosts instead."
          : `Choose a known ${open}.`} Keys 1–{choices.length} choose, Escape cancels.</p>
      {choices.map((choice, slot) =>
        <button key={choice.id} type="button" aria-keyshortcuts={String(slot + 1)}
          onMouseEnter={() => onPreview?.(choice.live, duel.customMovesLive ? choice.moveId : undefined)}
          onFocus={() => onPreview?.(choice.live, duel.customMovesLive ? choice.moveId : undefined)}
          onClick={() => { onPreview?.(choice.live, duel.customMovesLive ? choice.moveId : undefined); setOpen(undefined); onAct(choice.live, choice.moveId); }}>
          {choice.title}<small>{choice.detail} · {slot + 1}</small>
        </button>)}
      <button type="button" className="flee" onClick={() => setOpen(undefined)}>Cancel</button>
    </div>}
  </>;
}
