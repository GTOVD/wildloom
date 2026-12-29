"use client";

import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { species, type Companion, type Duel, type Kind, type Move } from "@wildloom/protocol";

/** Accent / wash pairs. Colour is never the only family cue. */
export const FAMILY_COLORS: Record<Kind, [string, string]> = {
  FL: ["#287548", "#b9e787"], TH: ["#ae4120", "#ffb879"], CY: ["#246b89", "#b6e7ff"],
  GA: ["#915713", "#ffdb76"], AE: ["#137669", "#94e7d2"], MI: ["#4a586d", "#c6d7eb"],
  VO: ["#614293", "#c7afe7"], LU: ["#986020", "#ffe192"], AQ: ["#176596", "#88d6f4"],
  SO: ["#6b3d8a", "#d7b6ef"], CR: ["#3d7a28", "#c6ef9a"], PL: ["#9a2858", "#ffb3d0"],
};

export const palette = (element: Kind) =>
  ({ "--accent": FAMILY_COLORS[element][0], "--wash": FAMILY_COLORS[element][1] } as CSSProperties);

export const FAMILIES = Object.keys(species) as Kind[];
export const STATUS_FAMILIES = ["poison", "daze", "sap", "seal", "mend"] as const;
export type StatusFamily = (typeof STATUS_FAMILIES)[number];

export function isKind(value: string): value is Kind {
  return Object.hasOwn(species, value) || ["TH","AQ","FL","GA","CY","MI","AE","VO","LU","MI"].includes(value);
}

export function isStatusFamily(value: string): value is StatusFamily {
  return (STATUS_FAMILIES as readonly string[]).includes(value);
}

const stroke = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

/** Original 24×24 marks. Distinct silhouettes, not franchise type icons. */
const FAMILY_GLYPH: Record<Kind, ReactNode> = {
  TH: <>
    <path {...stroke} d="M5 20V11.2C5 6.4 8.1 4 12 4s7 2.4 7 7.2V20"/>
    <path {...stroke} d="M9 20v-5.2c0-1.8 1.3-3 3-3s3 1.2 3 3V20"/>
    <path {...stroke} d="M8 8.2h8"/>
  </>,
  AQ: <>
    <path {...stroke} d="M3.5 8c2.2-2.4 4.2 2.4 6.5 0s4.3 2.4 6.5 0 4.2 2.4 6 0"/>
    <path {...stroke} d="M3.5 13c2.2-2.4 4.2 2.4 6.5 0s4.3 2.4 6.5 0 4.2 2.4 6 0"/>
    <path {...stroke} d="M3.5 18c2.2-2.4 4.2 2.4 6.5 0s4.3 2.4 6.5 0 4.2 2.4 6 0"/>
  </>,
  FL: <>
    <ellipse cx="12" cy="13.2" rx="3.1" ry="4.4" {...stroke}/>
    <path {...stroke} d="M7.2 18.4c0-7.2 2-11.2 4.8-12.6 2.8 1.4 4.8 5.4 4.8 12.6"/>
    <path {...stroke} d="M8.4 9.2c1.4-1.6 5.8-1.6 7.2 0"/>
  </>,
  GA: <>
    <path {...stroke} d="M8 4.2v15.6M16 4.2v15.6"/>
    <path {...stroke} d="M10.2 12h3.6"/>
    <circle cx="12" cy="12" r="1.7" {...stroke}/>
    <path {...stroke} d="M8 7.2h-2.2M18.2 16.8H16"/>
  </>,
  CY: <>
    <path {...stroke} d="M12 3.2 19.2 7.4v8.4L12 20.8 4.8 15.8V7.4Z"/>
    <path {...stroke} d="M12 7.2v9.2M8.2 10.2 15.6 14"/>
  </>,
  MI: <>
    <ellipse cx="12" cy="18.1" rx="7.6" ry="2.7" {...stroke}/>
    <ellipse cx="12.2" cy="13.1" rx="5.8" ry="2.5" {...stroke}/>
    <ellipse cx="11.6" cy="8.4" rx="3.8" ry="2.2" {...stroke}/>
  </>,
  AE: <>
    <path {...stroke} d="M3.8 8.2h6.4L13 5.4"/>
    <path {...stroke} d="M6.6 13h7.2L16.6 10"/>
    <path {...stroke} d="M9.4 17.8h8.2L20.4 15"/>
  </>,
  VO: <>
    <path {...stroke} d="M12 6.2v12.2"/>
    <path {...stroke} d="M12 10.2C6.4 6.4 3.2 10.2 5.2 16.2c2.6-1.8 4.6-2.6 6.8-2"/>
    <path {...stroke} d="M12 10.2c5.6-3.8 8.8 0 6.8 6-2.6-1.8-4.6-2.6-6.8-2"/>
  </>,
  LU: <>
    <circle cx="12" cy="12" r="3.1" {...stroke}/>
    <path {...stroke} d="M12 4.2v2.6M18.6 8.1 16.6 10M19.2 15.2 16.2 14.2M6.2 16.4 8.6 14.4M5.2 8.8 8.1 10.2"/>
  </>,
  SO: <>
    <path {...stroke} d="M5 12c2-4 4-4 6 0s4 4 6 0"/>
    <path {...stroke} d="M4 8c3-5 5-5 8 0s5 5 8 0"/>
    <path {...stroke} d="M4 16c3 5 5 5 8 0s5-5 8 0"/>
  </>,
  CR: <>
    <path {...stroke} d="M8 5h8l-1 6 3 8H6l3-8Z"/>
    <path {...stroke} d="M9 14h6"/>
  </>,
  PL: <>
    <circle cx="12" cy="12" r="3.2" {...stroke}/>
    <path {...stroke} d="M12 4.5v3M12 16.5v3M4.5 12h3M16.5 12h3"/>
    <path {...stroke} d="M6.4 6.4 8.5 8.5M15.5 15.5l2.1 2.1M17.6 6.4 15.5 8.5M8.5 15.5 6.4 17.6"/>
  </>,
};

const STATUS_GLYPH: Record<StatusFamily, ReactNode> = {
  poison: <>
    <circle cx="8" cy="9" r="1.5" fill="currentColor"/>
    <circle cx="15.4" cy="8.2" r="1.5" fill="currentColor"/>
    <circle cx="12" cy="15.2" r="1.5" fill="currentColor"/>
    <path {...stroke} d="M6.4 18.4h11.2"/>
  </>,
  daze: <>
    <circle cx="10.2" cy="12" r="5.2" {...stroke}/>
    <circle cx="14.4" cy="12.6" r="5.2" {...stroke}/>
  </>,
  sap: <>
    <path {...stroke} d="M6 16.8h12v2.4H6z"/>
    <path {...stroke} d="M12 4.6v8.4M8.8 10.2 12 13.6 15.2 10.2"/>
  </>,
  seal: <>
    <circle cx="12" cy="12" r="6.4" {...stroke}/>
    <path {...stroke} d="M7.2 12h9.6"/>
    <path {...stroke} d="M12 8.4v7.2"/>
  </>,
  mend: <>
    <path {...stroke} d="M7.2 8.2c3.4 0 3.4 7.6 6.8 7.6"/>
    <path {...stroke} d="M16.8 8.2c-3.4 0-3.4 7.6-6.8 7.6"/>
    <path {...stroke} d="M8.4 12h7.2"/>
  </>,
};

function Glyph({ children }: { children: ReactNode }) {
  return <svg className="family-glyph" viewBox="0 0 24 24" width="1em" height="1em" aria-hidden focusable="false">
    {children}
  </svg>;
}

export function FamilyGlyph({ kind }: { kind: Kind }) {
  return <Glyph>{FAMILY_GLYPH[kind]}</Glyph>;
}

export function FamilyMark({ kind, className }: { kind: Kind | string; className?: string }) {
  if (!isKind(kind)) return <span className={className}>{kind}</span>;
  return <span className={["family-mark", className].filter(Boolean).join(" ")} data-family={kind}>
    <FamilyGlyph kind={kind}/>
    <span className="family-label">{kind}</span>
  </span>;
}

export function StatusMark({ family, className }: { family: string; className?: string }) {
  if (!isStatusFamily(family)) return <span className={className}>{family}</span>;
  return <span className={["status-mark", className].filter(Boolean).join(" ")} data-status={family}>
    <Glyph>{STATUS_GLYPH[family]}</Glyph>
    <span className="family-label">{family}</span>
  </span>;
}

export function FamilyLegend() {
  return <section className="family-legend" aria-label="Family marks">
    <h3>Family marks</h3>
    <p>Each family has a symbol and a name. Colour is only a hint.</p>
    <ul>
      {FAMILIES.map(kind => <li key={kind}><FamilyMark kind={kind}/></li>)}
    </ul>
    <ul className="status-legend">
      {STATUS_FAMILIES.map(family => <li key={family}><StatusMark family={family}/></li>)}
    </ul>
  </section>;
}

export function HpMeter({ hp, maxHp, label }: { hp: number; maxHp: number; label: string }) {
  const now = Math.max(0, Math.round(hp));
  const cap = Math.max(1, maxHp);
  const ratio = Math.min(1, now / cap);
  return <div
    className="meter"
    role="meter"
    aria-label={label}
    aria-valuemin={0}
    aria-valuemax={cap}
    aria-valuenow={now}
    data-low={ratio <= 0.3 ? "1" : undefined}
  >
    <i style={{ width: `${ratio * 100}%` }}/>
  </div>;
}

function activeOf(units: Companion[]) {
  return units.find(unit => unit.active) ?? units[0];
}

function unitSpeech(unit: Companion, who: string) {
  const hp = Math.max(0, Math.round(unit.hp));
  const statuses = unit.statuses.length
    ? unit.statuses.map(status => `${status.kind} ${status.turnsLeft} turns`).join(", ")
    : "no statuses";
  const boost = unit.boosts > 0 ? `, boost ${unit.boosts}` : "";
  return `${who} ${unit.name}, ${unit.element} family, ${hp} of ${unit.maxHp} health, ${statuses}${boost}`;
}

/** Spoken battle state. Keep this on a stable aria-live node. */
export function battleAnnouncement(duel: Duel, picking = false): string {
  const mine = activeOf(duel.mine);
  const theirs = activeOf(duel.theirs);
  if (!mine || !theirs) return "";
  const rival = duel.wild ? "Wild" : "Rival";
  let head: string;
  if (duel.result) head = `Battle over after ${duel.turn} turns. ${duel.result.replace(/\.+$/, "")}.`;
  else if (duel.paused) head = `Turn ${duel.turn + 1} paused.`;
  else if (duel.waiting) head = `Turn ${duel.turn + 1}. Move locked. Waiting for rival.`;
  else if (duel.replacing) head = `Turn ${duel.turn + 1}. Choose who comes in after the faint. Timeout sends the next living ally.`;
  else if (picking) head = `Turn ${duel.turn + 1}. Choose a bench ally, or cancel switch.`;
  else head = `Turn ${duel.turn + 1}. Choose strike, guard, setup, or switch. Keys 1 to 4.`;
  const last = duel.last.length >= 2 ? ` Last actions: you ${duel.last[0]}, rival ${duel.last[1]}.` : "";
  const lines = duel.lines.length ? ` ${duel.lines.join(" ")}` : "";
  return `${head} ${unitSpeech(mine, "You")}. ${unitSpeech(theirs, rival)}.${last}${lines}`;
}

const HOTKEYS: Record<string, Move> = { "1": "strike", "2": "guard", "3": "setup", "4": "switch" };
const LOADOUT_KEYS: Record<string, "strike" | "guard" | "status"> = { "1": "strike", "2": "guard", "3": "status" };

export function useBattleHotkeys(opts: {
  enabled: boolean;
  canSwitch: boolean;
  picking?: boolean;
  benchCount?: number;
  custom?: boolean;
  menuOpen?: boolean;
  menuCount?: number;
  onMove: (move: Move) => void;
  onPick?: (slot: number) => void;
  onCancel?: () => void;
  onCategory?: (category: "strike" | "guard" | "status") => void;
  onMenuPick?: (slot: number) => void;
  onMenuCancel?: () => void;
}) {
  const latest = useRef(opts);
  latest.current = opts;
  useEffect(() => {
    if (!opts.enabled) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
      const target = event.target;
      if (target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement) return;
      if (latest.current.picking) {
        if (event.key === "Escape") {
          event.preventDefault();
          latest.current.onCancel?.();
          return;
        }
        const slot = Number(event.key) - 1;
        if (slot >= 0 && slot < (latest.current.benchCount ?? 0)) {
          event.preventDefault();
          latest.current.onPick?.(slot);
        }
        return;
      }
      if (latest.current.menuOpen) {
        if (event.key === "Escape") {
          event.preventDefault();
          latest.current.onMenuCancel?.();
          return;
        }
        const slot = Number(event.key) - 1;
        if (slot >= 0 && slot < (latest.current.menuCount ?? 0)) {
          event.preventDefault();
          latest.current.onMenuPick?.(slot);
        }
        return;
      }
      if (latest.current.custom) {
        const category = LOADOUT_KEYS[event.key];
        if (category) {
          event.preventDefault();
          latest.current.onCategory?.(category);
          return;
        }
      }
      const move = HOTKEYS[event.key];
      if (!move) return;
      if (move === "switch" && !latest.current.canSwitch) return;
      event.preventDefault();
      latest.current.onMove(move);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [opts.enabled]);
}

/** After a turn unlocks, put keyboard focus back on the first legal action. */
export function useBattleActionFocus(ready: boolean, turn: number, picking = false, menuOpen = false) {
  useEffect(() => {
    if (!ready) return;
    if (picking) {
      document.querySelector<HTMLButtonElement>(".battle .bench[aria-label='Switch to a bench ally'] button:not(:disabled)")?.focus();
      return;
    }
    if (menuOpen) {
      document.querySelector<HTMLButtonElement>(".battle .loadout-menu button:not(:disabled)")?.focus();
      return;
    }
    const active = document.activeElement;
    if (active instanceof HTMLElement && active.closest(".battle") && !active.closest(".moves") && active !== document.body) {
      if (!(active instanceof HTMLButtonElement && active.disabled)) return;
    }
    const next = document.querySelector<HTMLButtonElement>(".battle .moves button:not(:disabled)");
    next?.focus();
  }, [ready, turn, picking, menuOpen]);
}
