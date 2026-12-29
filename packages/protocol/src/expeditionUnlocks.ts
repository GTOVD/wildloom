/** E15 earned-unlock catalog. Host `unlocks.ts` remains the spend authority.
 * Marks are granted by play, never purchased, and never change combat stats.
 * The browser and host both read these names and prices. */

import type { Kind } from "./expedition";

export const EXPEDITION_SIDEGRADE_UNLOCK_COST = 8;
/** First respec is free. Later respecs spend this many marks. */
export const EXPEDITION_LATER_RESPEC_COST = 5;

export const EXPEDITION_REWARD_COSMETICS = [
  { id: "cosmetic.starter.ribbon", name: "Starter ribbon" },
  { id: "cosmetic.recruit.ember", name: "Thermal recruit mark" },
  { id: "cosmetic.recruit.tide", name: "Aqueous recruit mark" },
  { id: "cosmetic.recruit.bloom", name: "Flora recruit mark" },
  { id: "cosmetic.recruit.volt", name: "Galvanic recruit mark" },
  { id: "cosmetic.recruit.frost", name: "Cryo recruit mark" },
  { id: "cosmetic.recruit.stone", name: "Mineral recruit mark" },
  { id: "cosmetic.recruit.zephyr", name: "Aero recruit mark" },
  { id: "cosmetic.recruit.umbra", name: "Void recruit mark" },
  { id: "cosmetic.recruit.lux", name: "Luminous recruit mark" },
  { id: "cosmetic.recruit.ferro", name: "Mineral recruit mark" },
  { id: "cosmetic.recruit.sonic", name: "Sonic recruit mark" },
  { id: "cosmetic.recruit.corrosive", name: "Corrosive recruit mark" },
  { id: "cosmetic.recruit.plasmic", name: "Plasmic recruit mark" },
] as const;

export const EXPEDITION_PURCHASE_COSMETICS = [
  { id: "cosmetic.journal.seal", name: "Journal seal", cost: 4 },
  { id: "cosmetic.camp.lantern", name: "Camp lantern", cost: 6 },
] as const;

export const EXPEDITION_SIDEGRADE_CATALOG = [
  { id: "ember.kindling", family: "TH", name: "Kindling" },
  { id: "ember.flare", family: "TH", name: "Flare" },
  { id: "tide.undertow", family: "AQ", name: "Undertow" },
  { id: "tide.breakwater", family: "AQ", name: "Breakwater" },
  { id: "bloom.rootbind", family: "FL", name: "Rootbind" },
  { id: "bloom.canopy", family: "FL", name: "Canopy" },
  { id: "volt.arc", family: "GA", name: "Arc" },
  { id: "volt.capacitor", family: "GA", name: "Capacitor" },
  { id: "frost.rime", family: "CY", name: "Rime" },
  { id: "frost.hoarfrost", family: "CY", name: "Hoarfrost" },
  { id: "stone.bulwark", family: "MI", name: "Bulwark" },
  { id: "stone.masonry", family: "MI", name: "Masonry" },
  { id: "zephyr.gale", family: "AE", name: "Gale" },
  { id: "zephyr.slipstream", family: "AE", name: "Slipstream" },
  { id: "umbra.veil", family: "VO", name: "Veil" },
  { id: "umbra.eclipse", family: "VO", name: "Eclipse" },
  { id: "lux.beacon", family: "LU", name: "Beacon" },
  { id: "lux.afterimage", family: "LU", name: "Afterimage" },
  { id: "ferro.temper", family: "MI", name: "Temper" },
  { id: "ferro.plate", family: "MI", name: "Plate" },
  { id: "sonic.echo", family: "SO", name: "Echo" },
  { id: "sonic.dampen", family: "SO", name: "Dampen" },
  { id: "corrosive.etch", family: "CR", name: "Etch" },
  { id: "corrosive.ward", family: "CR", name: "Ward" },
  { id: "plasmic.arc", family: "PL", name: "Arc" },
  { id: "plasmic.screen", family: "PL", name: "Screen" },
] as const satisfies readonly { id: string; family: Kind; name: string }[];

export type ExpeditionRewardCosmeticId = (typeof EXPEDITION_REWARD_COSMETICS)[number]["id"];
export type ExpeditionPurchaseCosmeticId = (typeof EXPEDITION_PURCHASE_COSMETICS)[number]["id"];
export type ExpeditionSidegradeId = (typeof EXPEDITION_SIDEGRADE_CATALOG)[number]["id"];

export function expeditionCosmeticName(id: string): string {
  const reward = EXPEDITION_REWARD_COSMETICS.find(entry => entry.id === id);
  if (reward) return reward.name;
  const purchase = EXPEDITION_PURCHASE_COSMETICS.find(entry => entry.id === id);
  if (purchase) return purchase.name;
  return id;
}

export function expeditionSidegradeName(id: string): string {
  const spec = EXPEDITION_SIDEGRADE_CATALOG.find(entry => entry.id === id);
  return spec ? `${spec.family} · ${spec.name}` : id;
}

export function expeditionPurchaseCosmeticCost(id: string): number | undefined {
  return EXPEDITION_PURCHASE_COSMETICS.find(entry => entry.id === id)?.cost;
}

/** Shared Training Reset and Unlocks respec intent. Host `respecTraining` is the spend path. */
export function expeditionRespecIntent(index: number): { t: "respec"; index: number } {
  return { t: "respec", index };
}
