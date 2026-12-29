// E15 earned-unlock ledger. Marks are granted by play, never purchased.
// Cosmetics, E06 sidegrade unlocks and training respec spend those marks.
// A price-rules revision invalidates over-budget loadouts and refunds once.
// Marks never change combat stats, XP or loadout budget. An unlocked
// family-matching sidegrade may apply in live Expedition combat. When both
// family sidegrades are owned, a trainer may persist one chosen trait per
// companion. An unset choice keeps the first catalog entry.
import {
  EXPEDITION_BUILD_BUDGET, EXPEDITION_LATER_RESPEC_COST, EXPEDITION_PRICE_RULES,
  EXPEDITION_PURCHASE_COSMETICS, EXPEDITION_REWARD_COSMETICS, EXPEDITION_SIDEGRADE_CATALOG,
  EXPEDITION_SIDEGRADE_UNLOCK_COST, companionLoadoutKey,
  parseExpeditionMove, parseStoredLoadout, priceExpeditionBuild, readLoadoutBook,
  type ExpeditionLoadoutBook, type ExpeditionPurchaseCosmeticId,
  type ExpeditionRewardCosmeticId, type Kind,
} from "@wildloom/protocol";
import { type TraitId } from "./traits.js";
import { cloneLedger, defaultUnit, unitLegal, type TrainingLedger } from "./training.js";
import type { Identity } from "./ecology.js";

export const UNLOCK_SCHEMA = "expedition.unlocks.v1" as const;
export const UNLOCK_CURRENCY = "marks" as const;
export const REAL_MONEY_POWER = false;
export const MARKS_PER_WILD_WIN = 2;
export const SIDEGRADE_UNLOCK_COST = EXPEDITION_SIDEGRADE_UNLOCK_COST;
export const RESPEC_COST = EXPEDITION_LATER_RESPEC_COST;
export const PRICE_REVISION_REFUND = 8;
export const MAX_UNLOCK_TXS = 512;
export const MAX_UNLOCK_ID = 160;
export const MAX_TRAIT_CHOICES = 64;

export const REWARD_COSMETICS: readonly ExpeditionRewardCosmeticId[] =
  EXPEDITION_REWARD_COSMETICS.map(item => item.id);

export const PURCHASE_COSMETICS = Object.fromEntries(
  EXPEDITION_PURCHASE_COSMETICS.map(item => [item.id, item.cost]),
) as { readonly [K in ExpeditionPurchaseCosmeticId]: number };

export type RewardCosmeticId = ExpeditionRewardCosmeticId;
export type PurchaseCosmeticId = ExpeditionPurchaseCosmeticId;
export type CosmeticId = RewardCosmeticId | PurchaseCosmeticId;

export type UnlockTxKind = "grant" | "cosmetic" | "sidegrade" | "respec" | "refund";

export type UnlockTx = {
  id: string;
  kind: UnlockTxKind;
  marks: number;
  item?: string;
};

export type UnlockLedger = {
  schema: typeof UNLOCK_SCHEMA;
  currency: typeof UNLOCK_CURRENCY;
  priceRules: string;
  marks: number;
  cosmetics: string[];
  sidegrades: string[];
  /** Companion key `${seed}:${element}` → owned family-matching trait. */
  chosen: Record<string, string>;
  respecs: number;
  refunded: string[];
  txs: UnlockTx[];
};

export type PriceContext = {
  rules: string;
  budget: number;
};

export class UnlockError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnlockError";
  }
}

const TX_KINDS = new Set<UnlockTxKind>(["grant", "cosmetic", "sidegrade", "respec", "refund"]);
const REWARD_SET = new Set<string>(REWARD_COSMETICS);
const PURCHASE_SET = new Set<string>(Object.keys(PURCHASE_COSMETICS));
const COSMETIC_SET = new Set<string>([...REWARD_COSMETICS, ...Object.keys(PURCHASE_COSMETICS)]);
const SIDEGRADE_SET = new Set<string>(EXPEDITION_SIDEGRADE_CATALOG.map(item => item.id));
const FORBIDDEN = /purchase|iap|stripe|cash|premium|paid|usd|eur|real[-_ ]?money/i;

export const livePriceContext = (): PriceContext => ({
  rules: EXPEDITION_PRICE_RULES,
  budget: EXPEDITION_BUILD_BUDGET,
});

export function emptyUnlocks(priceRules = EXPEDITION_PRICE_RULES): UnlockLedger {
  return {
    schema: UNLOCK_SCHEMA,
    currency: UNLOCK_CURRENCY,
    priceRules,
    marks: 0,
    cosmetics: [],
    sidegrades: [],
    chosen: {},
    respecs: 0,
    refunded: [],
    txs: [],
  };
}

export function cloneUnlocks(ledger: UnlockLedger | undefined): UnlockLedger {
  const source = ledger ?? emptyUnlocks();
  return {
    schema: UNLOCK_SCHEMA,
    currency: UNLOCK_CURRENCY,
    priceRules: source.priceRules || EXPEDITION_PRICE_RULES,
    marks: source.marks,
    cosmetics: [...source.cosmetics],
    sidegrades: [...source.sidegrades],
    chosen: { ...(source.chosen ?? {}) },
    respecs: source.respecs,
    refunded: [...source.refunded],
    txs: source.txs.map(tx => ({ id: tx.id, kind: tx.kind, marks: tx.marks, item: tx.item })),
  };
}

const RECRUIT_COSMETIC: Record<string, RewardCosmeticId> = {
  TH: "cosmetic.recruit.ember", Ember: "cosmetic.recruit.ember",
  AQ: "cosmetic.recruit.tide", Tide: "cosmetic.recruit.tide",
  FL: "cosmetic.recruit.bloom", Bloom: "cosmetic.recruit.bloom",
  GA: "cosmetic.recruit.volt", Volt: "cosmetic.recruit.volt",
  CY: "cosmetic.recruit.frost", Frost: "cosmetic.recruit.frost",
  MI: "cosmetic.recruit.stone", Stone: "cosmetic.recruit.stone", Ferro: "cosmetic.recruit.ferro",
  AE: "cosmetic.recruit.zephyr", Zephyr: "cosmetic.recruit.zephyr",
  VO: "cosmetic.recruit.umbra", Umbra: "cosmetic.recruit.umbra",
  LU: "cosmetic.recruit.lux", Lux: "cosmetic.recruit.lux",
  SO: "cosmetic.recruit.sonic", CR: "cosmetic.recruit.corrosive", PL: "cosmetic.recruit.plasmic",
};

export function recruitCosmetic(element: Kind | string): RewardCosmeticId {
  return RECRUIT_COSMETIC[String(element)] ?? "cosmetic.recruit.ember";
}

function txId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_UNLOCK_ID && !FORBIDDEN.test(value);
}

function parseTx(value: unknown): UnlockTx | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (!txId(raw.id) || typeof raw.kind !== "string" || !TX_KINDS.has(raw.kind as UnlockTxKind)) return null;
  if (FORBIDDEN.test(raw.kind) || (typeof raw.item === "string" && FORBIDDEN.test(raw.item))) return null;
  if (!Number.isInteger(raw.marks)) return null;
  const kind = raw.kind as UnlockTxKind;
  const marks = raw.marks as number;
  const item = raw.item === undefined ? undefined : raw.item;
  if (item !== undefined && (typeof item !== "string" || !item || item.length > MAX_UNLOCK_ID)) return null;
  if (kind === "grant" && marks <= 0) return null;
  if (kind === "refund" && (marks <= 0 || !item)) return null;
  if (kind === "cosmetic" && (!item || !COSMETIC_SET.has(item) || marks > 0)) return null;
  if (kind === "sidegrade" && (!item || !SIDEGRADE_SET.has(item) || marks >= 0)) return null;
  if (kind === "respec" && marks > 0) return null;
  return { id: raw.id as string, kind, marks, item: item as string | undefined };
}

function ownedFromTxs(txs: UnlockTx[]): { cosmetics: string[]; sidegrades: string[]; respecs: number; refunded: string[]; marks: number } {
  const cosmetics: string[] = [];
  const sidegrades: string[] = [];
  const refunded: string[] = [];
  const seenCosmetic = new Set<string>();
  const seenSidegrade = new Set<string>();
  const seenRefund = new Set<string>();
  const seenTx = new Set<string>();
  let marks = 0;
  let respecs = 0;
  for (const tx of txs) {
    if (seenTx.has(tx.id)) return { cosmetics: [], sidegrades: [], respecs: -1, refunded: [], marks: -1 };
    seenTx.add(tx.id);
    marks += tx.marks;
    if (marks < 0) return { cosmetics: [], sidegrades: [], respecs: -1, refunded: [], marks: -1 };
    if (tx.kind === "cosmetic" && tx.item && !seenCosmetic.has(tx.item)) {
      seenCosmetic.add(tx.item);
      cosmetics.push(tx.item);
    }
    if (tx.kind === "sidegrade" && tx.item && !seenSidegrade.has(tx.item)) {
      seenSidegrade.add(tx.item);
      sidegrades.push(tx.item);
    }
    if (tx.kind === "respec") respecs++;
    if (tx.kind === "refund" && tx.item && !seenRefund.has(tx.item)) {
      seenRefund.add(tx.item);
      refunded.push(tx.item);
    }
  }
  return { cosmetics, sidegrades, respecs, refunded, marks };
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, i) => value === b[i]);
}

const SIDEGRADE_FAMILY = new Map<string, string>(
  EXPEDITION_SIDEGRADE_CATALOG.map(item => [item.id, item.family]),
);

function readChosen(raw: unknown, owned: readonly string[]): Record<string, string> {
  if (raw === undefined) return {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const ownedSet = new Set(owned);
  const chosen: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (Object.keys(chosen).length >= MAX_TRAIT_CHOICES) break;
    if (typeof key !== "string" || !key || key.length > MAX_UNLOCK_ID || FORBIDDEN.test(key)) continue;
    if (typeof value !== "string" || !SIDEGRADE_SET.has(value) || !ownedSet.has(value)) continue;
    const family = key.includes(":") ? key.slice(key.indexOf(":") + 1) : "";
    if (family && SIDEGRADE_FAMILY.get(value) !== family) continue;
    chosen[key] = value;
  }
  return chosen;
}

/** Missing ledgers become empty. Present but illegal ledgers return null. */
export function readUnlocks(raw: unknown): UnlockLedger | null {
  if (raw === undefined) return emptyUnlocks();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  if (value.schema !== undefined && value.schema !== UNLOCK_SCHEMA) return null;
  if (value.currency !== undefined && value.currency !== UNLOCK_CURRENCY) return null;
  if (typeof value.priceRules !== "string" || !value.priceRules) return null;
  if (!Number.isInteger(value.marks) || (value.marks as number) < 0) return null;
  if (!Number.isInteger(value.respecs) || (value.respecs as number) < 0) return null;
  if (!Array.isArray(value.cosmetics) || !Array.isArray(value.sidegrades) ||
      !Array.isArray(value.refunded) || !Array.isArray(value.txs)) return null;
  if (value.txs.length > MAX_UNLOCK_TXS) return null;
  const txs: UnlockTx[] = [];
  for (const entry of value.txs) {
    const tx = parseTx(entry);
    if (!tx) return null;
    txs.push(tx);
  }
  const owned = ownedFromTxs(txs);
  if (owned.marks < 0 || owned.marks !== value.marks) return null;
  if (owned.respecs !== value.respecs) return null;
  if (!value.cosmetics.every(id => typeof id === "string" && COSMETIC_SET.has(id))) return null;
  if (!value.sidegrades.every(id => typeof id === "string" && SIDEGRADE_SET.has(id))) return null;
  if (!value.refunded.every(id => typeof id === "string" && id.length > 0 && id.length <= MAX_UNLOCK_ID)) return null;
  if (!sameList(value.cosmetics as string[], owned.cosmetics)) return null;
  if (!sameList(value.sidegrades as string[], owned.sidegrades)) return null;
  if (!sameList(value.refunded as string[], owned.refunded)) return null;
  return {
    schema: UNLOCK_SCHEMA,
    currency: UNLOCK_CURRENCY,
    priceRules: value.priceRules,
    marks: owned.marks,
    cosmetics: owned.cosmetics,
    sidegrades: owned.sidegrades,
    chosen: readChosen(value.chosen, owned.sidegrades),
    respecs: owned.respecs,
    refunded: owned.refunded,
    txs,
  };
}

function appendTx(ledger: UnlockLedger, tx: UnlockTx): UnlockLedger {
  if (ledger.txs.some(entry => entry.id === tx.id)) return cloneUnlocks(ledger);
  if (ledger.txs.length >= MAX_UNLOCK_TXS) throw new UnlockError("Unlock ledger is full");
  const next = cloneUnlocks(ledger);
  next.txs.push(tx);
  const owned = ownedFromTxs(next.txs);
  if (owned.marks < 0) throw new UnlockError("Not enough marks");
  next.marks = owned.marks;
  next.cosmetics = owned.cosmetics;
  next.sidegrades = owned.sidegrades;
  next.respecs = owned.respecs;
  next.refunded = owned.refunded;
  return next;
}

export function grantMarks(ledger: UnlockLedger, id: string, amount: number): UnlockLedger {
  if (!txId(id) || !Number.isInteger(amount) || amount <= 0) {
    throw new UnlockError("Invalid mark grant");
  }
  return appendTx(ledger, { id, kind: "grant", marks: amount });
}

export function grantCosmetic(ledger: UnlockLedger, id: string, cosmetic: string): UnlockLedger {
  if (!REWARD_SET.has(cosmetic)) throw new UnlockError("Unknown reward cosmetic");
  if (ledger.cosmetics.includes(cosmetic)) return cloneUnlocks(ledger);
  if (!txId(id)) throw new UnlockError("Invalid cosmetic reward");
  return appendTx(ledger, { id, kind: "cosmetic", marks: 0, item: cosmetic });
}

export function buyCosmetic(ledger: UnlockLedger, cosmetic: string): UnlockLedger {
  if (!PURCHASE_SET.has(cosmetic)) throw new UnlockError("Unknown cosmetic");
  if (ledger.cosmetics.includes(cosmetic)) return cloneUnlocks(ledger);
  const cost = PURCHASE_COSMETICS[cosmetic as PurchaseCosmeticId];
  if (ledger.marks < cost) throw new UnlockError("Not enough marks");
  return appendTx(ledger, {
    id: `buy:${cosmetic}`,
    kind: "cosmetic",
    marks: -cost,
    item: cosmetic,
  });
}

export function unlockSidegrade(ledger: UnlockLedger, trait: string): UnlockLedger {
  if (!SIDEGRADE_SET.has(trait)) throw new UnlockError("Unknown sidegrade");
  if (ledger.sidegrades.includes(trait)) return cloneUnlocks(ledger);
  if (ledger.marks < SIDEGRADE_UNLOCK_COST) throw new UnlockError("Not enough marks");
  return appendTx(ledger, {
    id: `sidegrade:${trait}`,
    kind: "sidegrade",
    marks: -SIDEGRADE_UNLOCK_COST,
    item: trait,
  });
}

export function companionTraitChoice(
  ledger: UnlockLedger | undefined,
  identity: Identity,
): string | null {
  const trait = ledger?.chosen?.[companionLoadoutKey(identity)];
  return typeof trait === "string" ? trait : null;
}

/** Persist one owned family-matching trait for a companion. Null restores the catalog default. */
export function chooseCompanionTrait(
  ledger: UnlockLedger,
  identity: Identity,
  trait: string | null,
): UnlockLedger {
  const next = cloneUnlocks(ledger);
  const key = companionLoadoutKey(identity);
  if (trait == null || trait === "") {
    delete next.chosen[key];
    return next;
  }
  if (!SIDEGRADE_SET.has(trait)) throw new UnlockError("Unknown sidegrade");
  if (!next.sidegrades.includes(trait)) throw new UnlockError("Sidegrade is locked");
  if (SIDEGRADE_FAMILY.get(trait) !== identity.element) {
    throw new UnlockError("That trait does not match this companion");
  }
  next.chosen[key] = trait;
  return next;
}

export function respecCost(ledger: UnlockLedger): number {
  return ledger.respecs === 0 ? 0 : RESPEC_COST;
}

/** Record a respec spend. Training Reset and Unlocks both use `respecTraining`. */
export function recordRespec(ledger: UnlockLedger, identity: Identity): UnlockLedger {
  const key = companionLoadoutKey(identity);
  const cost = respecCost(ledger);
  if (ledger.marks < cost) throw new UnlockError("Not enough marks");
  return appendTx(ledger, {
    id: `respec:${key}:${ledger.respecs + 1}`,
    kind: "respec",
    marks: -cost,
    item: key,
  });
}

export function respecTraining(
  ledger: UnlockLedger,
  training: TrainingLedger,
  identity: Identity,
  level: number,
): { unlocks: UnlockLedger; training: TrainingLedger } {
  const nextTraining = cloneLedger(training);
  nextTraining.units = nextTraining.units.map(unit => {
    if (unit.seed !== identity.seed) return unit;
    const reset = defaultUnit(identity, level);
    reset.undo = { trained: { ...unit.trained }, unspent: unit.unspent };
    return reset;
  });
  nextTraining.revision = (training.revision ?? 0) + 1;
  const unit = nextTraining.units.find(entry => entry.seed === identity.seed);
  if (!unit || !unitLegal(unit, level)) throw new UnlockError("Respec could not restore training");
  return { unlocks: recordRespec(ledger, identity), training: nextTraining };
}

export function grantWildWin(
  ledger: UnlockLedger,
  matchId: string,
  wild: { element: Kind | string; seed: number },
  recruited: boolean,
): UnlockLedger {
  let next = grantMarks(ledger, `grant:wild:${matchId}`, MARKS_PER_WILD_WIN);
  if (recruited) {
    next = grantCosmetic(next, `reward:recruit:${wild.seed}:${wild.element}`, recruitCosmetic(wild.element));
  }
  return next;
}

function parseMoves(raw: unknown): ReturnType<typeof parseExpeditionMove>[] | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (obj.preset === "beginner") return [];
  if (obj.preset !== undefined && obj.preset !== "custom") return null;
  if (!Array.isArray(obj.moves)) return null;
  try {
    return obj.moves.map(move => parseExpeditionMove(move));
  } catch {
    return null;
  }
}

function refundKey(fromRules: string, toRules: string, companion: string): string {
  return `refund:${fromRules}->${toRules}:${companion}`;
}

function cloneRawLoadouts(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return { ...(value as Record<string, unknown>) };
}

/** Reprice stored builds when E10 rules change. Illegal builds drop and refund once. */
export function applyPriceRevision(
  ledger: UnlockLedger,
  rawLoadouts: unknown,
  team: readonly Identity[],
  current: PriceContext = livePriceContext(),
): { ledger: UnlockLedger; loadouts: ExpeditionLoadoutBook; changed: boolean } {
  const source = cloneUnlocks(ledger);
  if (source.priceRules === current.rules) {
    return { ledger: source, loadouts: readLoadoutBook(rawLoadouts, team), changed: false };
  }
  const raw = cloneRawLoadouts(rawLoadouts);
  let next = source;
  for (const unit of team) {
    const key = companionLoadoutKey(unit);
    if (!Object.hasOwn(raw, key)) continue;
    const moves = parseMoves(raw[key]);
    if (!moves) {
      delete raw[key];
      continue;
    }
    if (!moves.length) {
      delete raw[key];
      continue;
    }
    const priced = priceExpeditionBuild(moves, current.budget);
    let legal = priced.legal && moves.length >= 2;
    if (legal && current.budget === EXPEDITION_BUILD_BUDGET) {
      try {
        parseStoredLoadout(raw[key]);
      } catch {
        legal = false;
      }
    }
    if (legal) continue;
    delete raw[key];
    const id = refundKey(source.priceRules, current.rules, key);
    if (!next.refunded.includes(id)) {
      next = appendTx(next, { id, kind: "refund", marks: PRICE_REVISION_REFUND, item: id });
    }
  }
  next.priceRules = current.rules;
  return {
    ledger: next,
    loadouts: current.budget === EXPEDITION_BUILD_BUDGET
      ? readLoadoutBook(raw, team)
      : keepUnderBudget(raw, team, current.budget),
    changed: true,
  };
}

function keepUnderBudget(
  raw: Record<string, unknown>,
  team: readonly Identity[],
  budget: number,
): ExpeditionLoadoutBook {
  const book: ExpeditionLoadoutBook = {};
  for (const unit of team) {
    const key = companionLoadoutKey(unit);
    if (!Object.hasOwn(raw, key)) continue;
    const moves = parseMoves(raw[key]);
    if (!moves || moves.length < 2) continue;
    if (!priceExpeditionBuild(moves, budget).legal) continue;
    book[key] = { schema: "expedition.loadout.v1", preset: "custom", moves };
  }
  return book;
}

export function sidegradeUnlocked(ledger: UnlockLedger | undefined, trait: TraitId | string): boolean {
  return !!ledger?.sidegrades.includes(trait);
}
