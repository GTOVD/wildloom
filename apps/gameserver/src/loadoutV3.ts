// WP4 §Step 3 — pillar loadout edit validation (host-side, pure).
//
// `applyLoadoutV3Edit` is the single validation path for the `loadout_v3`
// intent: slot bounds, ownership, cross-pillar duplicates, pillar cap, and
// (for moves carrying a WP3 point_buy snapshot) the WP1 registry budget cap.
// Battle USE of the loadout stays gated by EXPEDITION_CUSTOM_MOVES_LIVE
// until WP6 — this module only edits the save.

import {
  PILLAR_NAMES,
  PILLAR_SLOT_CAP,
  type PillarLoadout,
} from "@wildloom/types";
import { ABILITY_POINT_BUDGET, priceAbilityBuild, type PointBuyInput } from "@wildloom/combat";

export class LoadoutV3Error extends Error {}

export interface LoadoutV3EditOptions {
  /** Move ids the companion may equip (composed ∪ E11 book entry). */
  owned: Set<string>;
  /** move_id → point-buy snapshot for composed moves carrying one (WP3). */
  carriers?: Map<string, PointBuyInput>;
  /** Registry ability cap override (default: registry budget). */
  budget?: number;
}

export function applyLoadoutV3Edit(
  current: PillarLoadout | undefined,
  pillar: "strike" | "guard" | "status",
  slot: number,
  moveId: string | null,
  opts: LoadoutV3EditOptions,
): PillarLoadout {
  if (pillar !== "strike" && pillar !== "guard" && pillar !== "status") {
    throw new LoadoutV3Error("Unknown pillar.");
  }
  if (!Number.isInteger(slot) || slot < 0 || slot > PILLAR_SLOT_CAP - 1) {
    throw new LoadoutV3Error("Loadout slot must be 0-3.");
  }
  const next: PillarLoadout = current
    ? { strike: [...current.strike], guard: [...current.guard], status: [...current.status] }
    : { strike: [], guard: [], status: [] };
  const arr = next[pillar];

  if (moveId === null) {
    if (slot >= arr.length) throw new LoadoutV3Error("Nothing to unequip in that slot.");
    arr.splice(slot, 1);
    return next;
  }

  if (typeof moveId !== "string" || moveId.length === 0) {
    throw new LoadoutV3Error("Move id must be a non-empty string.");
  }
  if (!opts.owned.has(moveId)) throw new LoadoutV3Error("You do not own that move.");

  for (const p of PILLAR_NAMES) {
    if (p === pillar) {
      const at = arr.indexOf(moveId);
      if (at !== -1 && at !== slot) {
        throw new LoadoutV3Error("That move is already equipped in this pillar.");
      }
    } else if (next[p].includes(moveId)) {
      throw new LoadoutV3Error("That move is already equipped in another pillar.");
    }
  }

  if (slot > arr.length) throw new LoadoutV3Error("Loadout slot is beyond the pillar length.");
  if (arr.length >= PILLAR_SLOT_CAP) {
    throw new LoadoutV3Error(`Pillar is full (${PILLAR_SLOT_CAP} slots).`);
  }
  if (slot === arr.length) arr.push(moveId);
  else arr[slot] = moveId;

  // WP1 registry budget cap — priced only when the move carries a WP3
  // point_buy snapshot (deviation D-logged in WP4-PLAN: legacy carrier-less
  // moves have no price to check).
  const carrier = opts.carriers?.get(moveId);
  if (carrier) {
    const breakdown = priceAbilityBuild(carrier);
    const budget = opts.budget ?? ABILITY_POINT_BUDGET;
    if (!breakdown.ok) {
      throw new LoadoutV3Error(
        `Equipped move is illegal or over the ${budget}-point cap: ${breakdown.errors.join(" ")}`,
      );
    }
  }

  return next;
}