/** Expedition creature loadouts (E11). Equip up to eight E09 drafts priced
 * by E10. When `EXPEDITION_CUSTOM_MOVES_LIVE` is on, a chosen Slam, Blast or
 * Brace maps onto the simultaneous Strike/Guard resolver with that draft's
 * priced power, accuracy, pierce and guard values. A chosen status draft
 * maps onto live Setup and applies that template's family. The host
 * recomputes every price and looks up combat stats from the saved draft;
 * client totals and client combat numbers are ignored.
 *
 * Beginner preset keeps the current simple controls. A custom loadout must
 * leave a legal default when Seal locks the previous action.
 */

import type { Move } from "./expedition";
import {
  EXPEDITION_BUILD_BUDGET,
  EXPEDITION_BUILD_MAX_MOVES,
  EXPEDITION_MOVE_COST_CAP,
  EXPEDITION_ABSORB_HEAL_LIVE,
  PRICE_ABSORB_HEAL,
  PRICE_TEMPLATE_GUARD,
  PRICE_TEMPLATE_POWER,
  priceAbsorbHealAddon,
  priceExpeditionBuild,
  priceExpeditionMove,
  type ExpeditionBuildPrice,
  type ExpeditionMovePrice,
} from "./expeditionMovePricing";
import {
  ExpeditionMoveSchemaError,
  cloneMove,
  getExpeditionMoveTemplate,
  parseExpeditionMove,
  statusFamilyForMove,
  EXPEDITION_MOVE_TEMPLATE_IDS,
  type ExpeditionMoveDraft,
  type ExpeditionMoveKind,
  type ExpeditionMoveTemplateId,
  type ExpeditionStatusFamily,
} from "./expeditionMoves";

export const EXPEDITION_LOADOUT_SCHEMA = "expedition.loadout.v1" as const;
/** Equipped Slam/Blast/Brace/status drafts resolve on the live simultaneous turn. */
export const EXPEDITION_CUSTOM_MOVES_LIVE = true;
/** Loadout intents carry compact drafts and may exceed the 1024-byte default. */
export const EXPEDITION_LOADOUT_MESSAGE_BYTES = 4096;
export const EXPEDITION_LOADOUT_MAX_MOVES = EXPEDITION_BUILD_MAX_MOVES;
export const EXPEDITION_LOADOUT_BUDGET = EXPEDITION_BUILD_BUDGET;

export const BEGINNER_LOADOUT_ACTIONS: readonly Move[] = ["strike", "guard", "setup", "switch"];

export type ExpeditionLoadoutPreset = "beginner" | "custom";

export type ExpeditionLoadoutMoveInput = {
  move_id: string;
  template_id: ExpeditionMoveTemplateId;
  display_title?: string;
  base_power?: number;
  accuracy?: number;
  pierce?: number;
  guard_value?: number;
  element?: ExpeditionMoveDraft["element"];
};

export type ExpeditionStoredLoadout = {
  schema: typeof EXPEDITION_LOADOUT_SCHEMA;
  preset: ExpeditionLoadoutPreset;
  moves: ExpeditionMoveDraft[];
  /** Paid E12 option. Omitted or false keeps Guard from healing. */
  absorbHeal?: boolean;
};

export type ExpeditionLoadoutMoveView = ExpeditionMoveDraft & {
  cost: number;
  liveAction: Move;
  price: ExpeditionMovePrice;
};

export type ExpeditionLoadoutView = {
  schema: typeof EXPEDITION_LOADOUT_SCHEMA;
  preset: ExpeditionLoadoutPreset;
  moves: ExpeditionLoadoutMoveView[];
  total: number;
  budget: number;
  customMovesLive: boolean;
  absorbHeal: boolean;
  absorbHealLive: boolean;
  absorbHealCost: number;
  liveActions: Move[];
  sealDefault: Move;
};

export type ExpeditionLoadoutBook = Record<string, ExpeditionStoredLoadout>;

/** Combat scales the host attaches after looking up a saved draft. */
export type ExpeditionLiveMove = {
  move_id: string;
  title: string;
  liveAction: Move;
  channel: "physical" | "elemental" | null;
  strikeScale: number;
  pierce: number;
  powerRatio: number;
  hit: number;
  guardScale: number;
  /** Present on status drafts. Replay must keep this so HP ticks match. */
  statusFamily?: ExpeditionStatusFamily | null;
};

export class ExpeditionLoadoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExpeditionLoadoutError";
  }
}

const TEMPLATE_IDS = new Set<string>(EXPEDITION_MOVE_TEMPLATE_IDS);

export function companionLoadoutKey(unit: { seed: number; element: string }): string {
  return `${unit.seed}:${unit.element}`;
}

export function beginnerLoadout(): ExpeditionStoredLoadout {
  return { schema: EXPEDITION_LOADOUT_SCHEMA, preset: "beginner", moves: [] };
}

export function cloneStoredLoadout(loadout: ExpeditionStoredLoadout): ExpeditionStoredLoadout {
  return {
    schema: EXPEDITION_LOADOUT_SCHEMA,
    preset: loadout.preset,
    moves: loadout.moves.map(cloneMove),
    ...(loadout.absorbHeal ? { absorbHeal: true } : {}),
  };
}

export function cloneLoadoutBook(book: ExpeditionLoadoutBook | undefined): ExpeditionLoadoutBook {
  const next: ExpeditionLoadoutBook = {};
  if (!book) return next;
  for (const [key, loadout] of Object.entries(book)) next[key] = cloneStoredLoadout(loadout);
  return next;
}

/** Map an E09 kind onto the live arcade action used until custom combat is on. */
export function liveActionForMove(kind: ExpeditionMoveKind): Move {
  if (kind === "guard") return "guard";
  if (kind === "status") return "setup";
  return "strike";
}

export function beginnerSealDefault(last: Move | null | undefined): Move {
  if (last === "guard") return "setup";
  return "guard";
}

export function sealDefaultAction(
  loadout: ExpeditionStoredLoadout,
  lastLive: Move | null | undefined,
  lastMoveId?: string | null,
): Move {
  if (loadout.preset === "beginner") return beginnerSealDefault(lastLive);
  const sealed = lastMoveId
    ? loadout.moves.find(move => move.move_id === lastMoveId)
    : loadout.moves.find(move => liveActionForMove(move.kind) === lastLive);
  const fallback = loadout.moves.find(move => move.move_id !== sealed?.move_id);
  if (!fallback) {
    throw new ExpeditionLoadoutError("Seal has no legal default in this loadout");
  }
  return liveActionForMove(fallback.kind);
}

export function timeoutDefaultAction(loadout: ExpeditionStoredLoadout): Move {
  if (loadout.preset === "beginner" || !EXPEDITION_CUSTOM_MOVES_LIVE) return "strike";
  const strike = loadout.moves.find(move => liveActionForMove(move.kind) === "strike");
  return liveActionForMove((strike ?? loadout.moves[0]!).kind);
}

export function findLoadoutMove(
  loadout: ExpeditionStoredLoadout,
  moveId: string | null | undefined,
): ExpeditionMoveDraft | undefined {
  if (!moveId) return undefined;
  return loadout.moves.find(move => move.move_id === moveId);
}

export function defaultLoadoutMove(
  loadout: ExpeditionStoredLoadout,
  live: Move = "strike",
): ExpeditionMoveDraft | undefined {
  if (loadout.preset !== "custom") return undefined;
  return loadout.moves.find(move => liveActionForMove(move.kind) === live);
}

export function sealDefaultMove(
  loadout: ExpeditionStoredLoadout,
  lastMoveId?: string | null,
): ExpeditionMoveDraft {
  if (loadout.preset !== "custom" || loadout.moves.length < 2) {
    throw new ExpeditionLoadoutError("Seal has no legal default in this loadout");
  }
  const sealed = lastMoveId
    ? loadout.moves.find(move => move.move_id === lastMoveId)
    : loadout.moves[0];
  const fallback = loadout.moves.find(move => move.move_id !== sealed?.move_id);
  if (!fallback) {
    throw new ExpeditionLoadoutError("Seal has no legal default in this loadout");
  }
  return cloneMove(fallback);
}

/** Map a priced draft onto Strike/Guard/Setup scales. Accuracy is a deterministic hit factor. */
export function liveMoveFromDraft(move: ExpeditionMoveDraft): ExpeditionLiveMove {
  const hit = move.accuracy / 100;
  if (move.kind === "guard") {
    return {
      move_id: move.move_id,
      title: move.display_title,
      liveAction: "guard",
      channel: null,
      strikeScale: 1,
      pierce: 0,
      powerRatio: 0,
      hit,
      guardScale: (move.guard_value / PRICE_TEMPLATE_GUARD) * hit,
    };
  }
  if (move.kind === "status") {
    return {
      move_id: move.move_id,
      title: move.display_title,
      liveAction: "setup",
      channel: null,
      strikeScale: 0,
      pierce: 0,
      powerRatio: 0,
      hit,
      guardScale: 1,
      statusFamily: statusFamilyForMove(move),
    };
  }
  const powerRatio = move.base_power / PRICE_TEMPLATE_POWER;
  return {
    move_id: move.move_id,
    title: move.display_title,
    liveAction: "strike",
    channel: move.kind === "pulse" ? "elemental" : "physical",
    strikeScale: powerRatio * hit,
    pierce: move.pierce,
    powerRatio,
    hit,
    guardScale: 1,
  };
}

function asObject(value: unknown, path: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new ExpeditionLoadoutError(`${path} must be an object`);
  }
  return value as Record<string, unknown>;
}

function expandMoveInput(value: unknown, slot: number): ExpeditionMoveDraft {
  if (value && typeof value === "object" && !Array.isArray(value) && "schema" in value) {
    try {
      return parseExpeditionMove(value);
    } catch (err) {
      const message = err instanceof ExpeditionMoveSchemaError ? err.message : "invalid move";
      throw new ExpeditionLoadoutError(message);
    }
  }
  const obj = asObject(value, `moves[${slot}]`);
  const template_id = obj.template_id;
  if (typeof template_id !== "string" || !TEMPLATE_IDS.has(template_id)) {
    throw new ExpeditionLoadoutError(`moves[${slot}] has an unknown template_id`);
  }
  const draft = getExpeditionMoveTemplate(template_id);
  if (typeof obj.move_id === "string") draft.move_id = obj.move_id;
  else draft.move_id = `${template_id}.slot${slot + 1}`;
  if (typeof obj.display_title === "string" && obj.display_title.trim()) {
    draft.display_title = obj.display_title.trim().slice(0, 24);
  }
  if (typeof obj.base_power === "number") draft.base_power = obj.base_power;
  if (typeof obj.accuracy === "number") draft.accuracy = obj.accuracy;
  if (typeof obj.pierce === "number") draft.pierce = obj.pierce;
  if (typeof obj.guard_value === "number") draft.guard_value = obj.guard_value;
  if (obj.element === null || typeof obj.element === "string") {
    draft.element = obj.element as ExpeditionMoveDraft["element"];
  }
  try {
    return parseExpeditionMove(draft);
  } catch (err) {
    const message = err instanceof ExpeditionMoveSchemaError ? err.message : "invalid move";
    throw new ExpeditionLoadoutError(message);
  }
}

function uniqueMoveIds(moves: ExpeditionMoveDraft[]): void {
  const seen = new Set<string>();
  for (const move of moves) {
    if (seen.has(move.move_id)) {
      throw new ExpeditionLoadoutError(`duplicate move_id ${move.move_id}`);
    }
    seen.add(move.move_id);
  }
}

function requireSealDefault(loadout: ExpeditionStoredLoadout): void {
  if (loadout.preset === "beginner") {
    const fallback = beginnerSealDefault("strike");
    if (!BEGINNER_LOADOUT_ACTIONS.includes(fallback) || fallback === "strike") {
      throw new ExpeditionLoadoutError("beginner preset is missing a Seal default");
    }
    return;
  }
  if (loadout.moves.length < 2) {
    throw new ExpeditionLoadoutError("custom loadout needs at least two moves so Seal has a default");
  }
  for (const move of loadout.moves) {
    sealDefaultAction({ ...loadout, preset: "custom" }, liveActionForMove(move.kind), move.move_id);
  }
}

export function parseStoredLoadout(value: unknown): ExpeditionStoredLoadout {
  const obj = asObject(value, "loadout");
  if (obj.schema !== undefined && obj.schema !== EXPEDITION_LOADOUT_SCHEMA) {
    throw new ExpeditionLoadoutError(`unsupported loadout schema ${String(obj.schema)}`);
  }
  const preset = obj.preset;
  if (preset !== "beginner" && preset !== "custom") {
    throw new ExpeditionLoadoutError("loadout preset must be beginner or custom");
  }
  if (preset === "beginner") {
    if (obj.absorbHeal === true) {
      throw new ExpeditionLoadoutError("beginner preset cannot buy absorb-heal");
    }
    return beginnerLoadout();
  }
  if (!Array.isArray(obj.moves)) {
    throw new ExpeditionLoadoutError("custom loadout moves must be an array");
  }
  if (obj.moves.length > EXPEDITION_LOADOUT_MAX_MOVES) {
    throw new ExpeditionLoadoutError(
      `loadout has ${obj.moves.length} moves; max is ${EXPEDITION_LOADOUT_MAX_MOVES}`,
    );
  }
  const moves = obj.moves.map((move, slot) => expandMoveInput(move, slot));
  uniqueMoveIds(moves);
  const absorbHeal = obj.absorbHeal === true;
  if (absorbHeal && !moves.some(move => move.kind === "guard")) {
    throw new ExpeditionLoadoutError("absorb-heal needs a Guard move in the loadout");
  }
  const priced = priceStoredLoadout({
    schema: EXPEDITION_LOADOUT_SCHEMA,
    preset: "custom",
    moves,
    ...(absorbHeal ? { absorbHeal: true } : {}),
  });
  if (!priced.legal) {
    throw new ExpeditionLoadoutError(priced.reason ?? "illegal loadout");
  }
  const loadout: ExpeditionStoredLoadout = {
    schema: EXPEDITION_LOADOUT_SCHEMA,
    preset: "custom",
    moves,
    ...(absorbHeal ? { absorbHeal: true } : {}),
  };
  requireSealDefault(loadout);
  return loadout;
}

/** Host path: ignore any client `total` and recompute from E10. */
export function acceptLoadoutIntent(value: unknown): ExpeditionStoredLoadout {
  const obj = asObject(value, "loadout intent");
  return parseStoredLoadout({
    schema: EXPEDITION_LOADOUT_SCHEMA,
    preset: obj.preset,
    moves: obj.moves,
    absorbHeal: obj.absorbHeal === true,
  });
}

export function priceStoredLoadout(loadout: ExpeditionStoredLoadout): ExpeditionBuildPrice {
  if (loadout.preset === "beginner") {
    return {
      rules: "expedition.move.price.v1",
      budget: EXPEDITION_LOADOUT_BUDGET,
      cap: EXPEDITION_MOVE_COST_CAP,
      moves: [],
      total: 0,
      legal: true,
      reason: null,
    };
  }
  const priced = priceExpeditionBuild(loadout.moves);
  if (!loadout.absorbHeal) return priced;
  const addon = priceAbsorbHealAddon();
  const total = Math.ceil((priced.total + addon.cost) * 100 - 1e-9) / 100;
  const reason = priced.reason
    ?? (total > priced.budget ? `build costs ${total} which exceeds budget ${priced.budget}` : null);
  return { ...priced, total, legal: reason === null, reason };
}

export function viewLoadout(loadout: ExpeditionStoredLoadout | undefined): ExpeditionLoadoutView {
  const stored = loadout ? cloneStoredLoadout(loadout) : beginnerLoadout();
  const priced = priceStoredLoadout(stored);
  const moves = stored.moves.map((move, i) => {
    const price = priced.moves[i] ?? priceExpeditionMove(move);
    return {
      ...cloneMove(move),
      cost: price.total,
      liveAction: liveActionForMove(move.kind),
      price,
    };
  });
  return {
    schema: EXPEDITION_LOADOUT_SCHEMA,
    preset: stored.preset,
    moves,
    total: priced.total,
    budget: EXPEDITION_LOADOUT_BUDGET,
    customMovesLive: EXPEDITION_CUSTOM_MOVES_LIVE,
    absorbHeal: stored.absorbHeal === true,
    absorbHealLive: EXPEDITION_ABSORB_HEAL_LIVE,
    absorbHealCost: stored.absorbHeal === true ? PRICE_ABSORB_HEAL : 0,
    liveActions: stored.preset === "beginner"
      ? [...BEGINNER_LOADOUT_ACTIONS]
      : [...new Set(moves.map(move => move.liveAction))],
    sealDefault: stored.preset === "beginner"
      ? beginnerSealDefault("strike")
      : sealDefaultAction(stored, liveActionForMove(stored.moves[0]!.kind), stored.moves[0]!.move_id),
  };
}

export function readLoadoutBook(
  value: unknown,
  team: readonly { seed: number; element: string }[],
): ExpeditionLoadoutBook {
  const book: ExpeditionLoadoutBook = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return book;
  const raw = value as Record<string, unknown>;
  for (const unit of team) {
    const key = companionLoadoutKey(unit);
    if (!Object.hasOwn(raw, key)) continue;
    try {
      const parsed = parseStoredLoadout(raw[key]);
      if (parsed.preset === "custom") book[key] = parsed;
    } catch {
      /* Tampered or stale loadouts fall back to the beginner preset. */
    }
  }
  return book;
}

export function loadoutForCompanion(
  book: ExpeditionLoadoutBook | undefined,
  unit: { seed: number; element: string } | undefined,
): ExpeditionStoredLoadout {
  if (!unit) return beginnerLoadout();
  return book?.[companionLoadoutKey(unit)] ?? beginnerLoadout();
}
