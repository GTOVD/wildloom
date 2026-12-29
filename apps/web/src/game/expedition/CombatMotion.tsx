"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Companion, Duel, Move } from "@wildloom/protocol";

const CUE_MS = 520;

export type SideCue = {
  impulse: boolean;
  shield: boolean;
  boost: boolean;
  hpDelta: number;
};

export type CombatCue = {
  turn: number;
  mine: SideCue;
  theirs: SideCue;
};

function rosterHpDelta(prev: Companion[], next: Companion[]): number {
  const n = Math.min(prev.length, next.length);
  let delta = 0;
  for (let i = 0; i < n; i++) delta += Math.round(next[i]!.hp) - Math.round(prev[i]!.hp);
  return delta;
}

function activeOf(units: Companion[]): Companion | undefined {
  return units.find(unit => unit.active) ?? units[0];
}

function successfulBoost(prev: Companion[], next: Companion[], lines: string[]): boolean {
  const before = activeOf(prev);
  const after = activeOf(next);
  if (before && after && before.name === after.name && after.boosts > before.boosts) return true;
  const actor = after?.name ?? before?.name;
  return !!actor && lines.some(line => line.startsWith(`${actor} sets up`));
}

/** Derive motion from the host snapshot after a turn resolves. Preview and lock updates keep the same turn. */
export function cueFromResolvedDuel(prev: Duel, next: Duel): CombatCue | null {
  if (prev.id !== next.id || next.turn <= prev.turn || next.last.length < 2) return null;
  const mine = next.last[0] as Move;
  const theirs = next.last[1] as Move;
  return {
    turn: next.turn,
    mine: {
      impulse: mine === "strike",
      shield: mine === "guard",
      boost: successfulBoost(prev.mine, next.mine, next.lines),
      hpDelta: rosterHpDelta(prev.mine, next.mine),
    },
    theirs: {
      impulse: theirs === "strike",
      shield: theirs === "guard",
      boost: successfulBoost(prev.theirs, next.theirs, next.lines),
      hpDelta: rosterHpDelta(prev.theirs, next.theirs),
    },
  };
}

export function motionSkipped(): boolean {
  if (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches) return true;
  if (typeof document !== "undefined") {
    const root = document.documentElement;
    if (root.dataset.lowMotion === "1" || root.classList.contains("low-motion")) return true;
  }
  try {
    if (typeof localStorage !== "undefined" && localStorage.getItem("wildloom.lowMotion") === "1") return true;
  } catch { /* private mode can block storage */ }
  return false;
}

function useSkipMotion() {
  const [skip, setSkip] = useState(false);
  useEffect(() => {
    const sync = () => setSkip(motionSkipped());
    sync();
    if (typeof matchMedia !== "function") return;
    const media = matchMedia("(prefers-reduced-motion: reduce)");
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);
  return skip;
}

function useResolvedCue(duel: Duel, skip: boolean): CombatCue | null {
  const previous = useRef<Duel>();
  const [cue, setCue] = useState<CombatCue | null>(null);
  useEffect(() => {
    const before = previous.current;
    previous.current = duel;
    if (skip) {
      setCue(null);
      return;
    }
    if (!before) return;
    const next = cueFromResolvedDuel(before, duel);
    if (next) setCue(next);
  }, [duel, skip]);
  useEffect(() => {
    if (!cue || skip) return;
    const timer = window.setTimeout(() => setCue(current => current?.turn === cue.turn ? null : current), CUE_MS);
    return () => window.clearTimeout(timer);
  }, [cue, skip]);
  return skip ? null : cue;
}

function SideMotion({ side, cue, children }: { side: "mine" | "theirs"; cue: SideCue | null; children: ReactNode }) {
  const impulse = !!cue?.impulse;
  const classes = [
    "combat-side",
    side,
    impulse ? "impulse" : "",
    cue?.shield ? "shielded" : "",
    cue?.boost ? "boosted" : "",
  ].filter(Boolean).join(" ");
  return <div className={classes}>
    {children}
    {cue?.shield && <i className="combat-shield" aria-hidden />}
    {cue?.boost && <i className="combat-boost" aria-hidden />}
    {!!cue?.hpDelta && <b className={`combat-delta ${cue.hpDelta < 0 ? "hurt" : "heal"}`} aria-hidden>
      {cue.hpDelta > 0 ? `+${cue.hpDelta}` : cue.hpDelta}
    </b>}
  </div>;
}

/** Overlay resolved strike, guard, setup and HP change. Never gates input or the turn clock. */
export function CombatMotion({ duel, mine, theirs }: { duel: Duel; mine: ReactNode; theirs: ReactNode }) {
  const skip = useSkipMotion();
  const cue = useResolvedCue(duel, skip);
  return <div className="fighters">
    <SideMotion side="mine" cue={cue?.mine ?? null}>{mine}</SideMotion>
    <SideMotion side="theirs" cue={cue?.theirs ?? null}>{theirs}</SideMotion>
  </div>;
}
