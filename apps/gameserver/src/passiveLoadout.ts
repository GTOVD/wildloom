// WP0-B — passive equipment validation + deterministic wild-capture rolls.
//
// Player picks come from the full non-legacy catalog: species pools govern
// wild rolls only, and pool membership is NOT a player constraint (Thomas's
// "make almost anything" direction). The retired §18 sixteen can never be
// newly equipped. Free respec = send a new list (or [] for none).

import { TRAINER_PASSIVE_IDS, getPassive, listCatalogPassives } from "@wildloom/data";
import { MARKS_PER_WILD_WIN } from "./unlocks.js";

export class ExpeditionPassiveError extends Error {}

/** Flat 5 slots by default; slot_add effects (Boundless) raise the cap. */
export const PASSIVE_SLOT_BASE = 5;

/** WP0-F: trainer loadout cap is flat 5 — slot_add is creature-only. */
export const TRAINER_PASSIVE_CAP = 5;

function effectList(def: { effect?: unknown; effects?: unknown[] }): Array<Record<string, unknown>> {
  if (Array.isArray(def.effects)) return def.effects as Array<Record<string, unknown>>;
  if (def.effect) return [def.effect as Record<string, unknown>];
  return [];
}

/** Open slot count for a selection: base 5 plus any slot_add (Boundless). */
export function passiveSlotCap(ids: string[]): number {
  let cap = PASSIVE_SLOT_BASE;
  for (const id of ids) {
    const def = getPassive(id);
    if (!def) continue;
    for (const eff of effectList(def)) {
      if (eff.kind === "slot_add") cap += Number(eff.value ?? 0);
    }
  }
  return cap;
}

/** Validate a player's passive selection. Throws ExpeditionPassiveError.
 *  `roomSlotCap` (WP0-G) tightens the cap when the room allows fewer slots;
 *  absent = flat catalog cap (5 + Boundless). */
export function validatePassiveSelection(ids: unknown, roomSlotCap?: number): string[] {
  if (!Array.isArray(ids)) throw new ExpeditionPassiveError("Passive picks must be a list.");
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of ids) {
    if (typeof raw !== "string" || !raw) throw new ExpeditionPassiveError("Unknown passive.");
    const def = getPassive(raw);
    if (!def) throw new ExpeditionPassiveError(`Unknown passive "${raw}".`);
    if (def.legacy) throw new ExpeditionPassiveError("That passive was retired — pick from the new catalog.");
    if ((def.owner ?? "creature") === "trainer") {
      throw new ExpeditionPassiveError(`"${raw}" belongs to your trainer, not your companion.`);
    }
    if (seen.has(raw)) throw new ExpeditionPassiveError("No duplicate passives.");
    seen.add(raw);
    out.push(raw);
  }
  const cap = Math.min(passiveSlotCap(out), roomSlotCap ?? Infinity);
  if (out.length > cap) {
    throw new ExpeditionPassiveError(
      roomSlotCap !== undefined
        ? `This room allows only ${roomSlotCap} passive slots per companion.`
        : `Only ${cap} passive slots are open for that build.`,
    );
  }
  return out;
}

/** WP0-F trainer loadout: trainer-owned ids only. Flat cap 5 — no slot_add
 *  for trainers (lg_boundless is a creature legend). Throws ExpeditionPassiveError. */
export function validateTrainerPassiveSelection(ids: unknown): string[] {
  if (!Array.isArray(ids)) throw new ExpeditionPassiveError("Trainer picks must be a list.");
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of ids) {
    if (typeof raw !== "string" || !raw) throw new ExpeditionPassiveError("Unknown passive.");
    const def = getPassive(raw);
    if (!def) throw new ExpeditionPassiveError(`Unknown passive "${raw}".`);
    if (!TRAINER_PASSIVE_IDS.includes(raw as (typeof TRAINER_PASSIVE_IDS)[number])) {
      throw new ExpeditionPassiveError(`"${raw}" is not a trainer passive.`);
    }
    if (seen.has(raw)) throw new ExpeditionPassiveError("No duplicate passives.");
    seen.add(raw);
    out.push(raw);
  }
  if (out.length > TRAINER_PASSIVE_CAP) {
    throw new ExpeditionPassiveError(`Trainers carry at most ${TRAINER_PASSIVE_CAP} passives.`);
  }
  return out;
}

/** WP0-F (D5): trainer-passive settlement math for a wild win. Pure —
 *  baseGain is the pre-bonus XP (0 at max level), baseMarks the standard
 *  wild-win marks. Returns XP/marks to grant plus the payout-line suffix. */
export function applyTrainerBonuses(
  baseGain: number, baseMarks: number, trainerPassives: string[] | undefined, recruited: boolean,
): { xp: number; marks: number; line: string } {
  const ids = trainerPassives ?? [];
  const has = (id: string) => ids.includes(id);
  const xpPct = (has("ut_scholar") ? 10 : 0) + (has("lg_enlightened") ? 25 : 0);
  const xp = Math.round(baseGain * (1 + xpPct / 100));
  let marks = baseMarks;
  let mentorLine = "";
  if (has("ut_mentor") && recruited) {
    const bonus = Math.round(baseMarks * 0.1);
    if (bonus > 0) {
      marks += bonus;
      mentorLine = ` +${bonus} (Mentor)`;
    }
  }
  if (has("ut_scav")) marks += 2;
  if (has("lg_enlightened")) marks = Math.round(marks * 1.25);
  const line = `${xp ? `+${xp} XP` : "Max level"} · +${marks} marks${mentorLine}`;
  return { xp, marks, line };
}

/** Wild-capture roll pool: the catalog minus world perks, legend capstones and trainer perks. */
const WILD_POOL = listCatalogPassives()
  .filter(p => p.family !== "world" && p.family !== "legend" && (p.owner ?? "creature") === "creature")
  .map(p => p.id)
  .sort();

/** Deterministic LCG — no external RNG dependency, stable across processes. */
function lcg(seed: number): () => number {
  let s = (seed >>> 0) || 0x9e3779b9;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

/** Deterministic random picks for a freshly captured wild creature.
 * Wild picks spawn random but are fully changeable (respec via the
 * `passives` intent). Stage scales the roll: 2 / 3 / 4 picks. */
export function rolledWildPassives(seed: number, stage: 1 | 2 | 3 = 1): string[] {
  const count = Math.min(PASSIVE_SLOT_BASE, stage === 1 ? 2 : stage === 2 ? 3 : 4);
  const rng = lcg((seed ^ (stage * 0x51ab3)) >>> 0);
  const idx = WILD_POOL.map((_, i) => i);
  for (let i = idx.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = idx[i]!;
    idx[i] = idx[j]!;
    idx[j] = tmp;
  }
  return idx.slice(0, count).map(i => WILD_POOL[i]!);
}