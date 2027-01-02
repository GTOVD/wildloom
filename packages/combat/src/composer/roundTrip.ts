// WP3 §Step 3 — build ↔ MoveInstance round-trip conversion.
//
// The composer UI edits a `PointBuyInput` (the V3 ability spec); the host
// stores a `MoveInstance`. `composer.point_buy` carries a verbatim snapshot
// of the spec on the MoveInstance, so build→move→build is lossless. Legacy
// E10 moves (no composer) fall back to a best-effort derivation — the
// defaults are D-logged in WP3-PLAN.md.

import type { MoveInstance, StatusPayload } from "@wildloom/types";
import { statusConditions } from "@wildloom/data";
import type { DotCurveShape } from "../kernels/dot";
import type { PointBuyInput } from "./pointBuy";

// ---------------------------------------------------------------------------
// Tier ↔ potency bands (V3 §4 semantics fix: tier = potency band)
// ---------------------------------------------------------------------------

/// Lv.1 ≤ 0.33, Lv.2 ≤ 0.66, Lv.3 > 0.66.
export function potencyToTier(potency: number): 1 | 2 | 3 {
  if (potency <= 0.33) return 1;
  if (potency <= 0.66) return 2;
  return 3;
}

/// Canonical tier → potency representative (band midpoints: 0.25 / 0.50 /
/// 0.80). Each midpoint lands inside its band, so tier→potency→tier is the
/// identity — that is what makes the status round-trip lossless.
export function tierToPotency(tier: number): number {
  if (tier <= 1) return 0.25;
  if (tier === 2) return 0.5;
  return 0.8;
}

// ---------------------------------------------------------------------------
// Context for synthesizing a full MoveInstance from a point-buy spec
// ---------------------------------------------------------------------------

/// Everything `buildToMoveInstance` cannot derive from the spec: the frame
/// identity, display fields, and battle-structural fields the V3 composer
/// screen supplies. Kinetic/pierce/modalities/status_payloads/composer are
/// derived and omitted from the context.
export type MoveInstanceContext = Omit<
  MoveInstance,
  | "kinetic_share"
  | "pierce"
  | "strike_modalities"
  | "delivery_modalities"
  | "status_payloads"
  | "composer"
>;

const UNIFORM_MODALITIES = { concussive: 1 / 3, piercing: 1 / 3, slashing: 1 / 3 };

function statusDuration(statusId: string): number {
  const st = (statusConditions as Record<string, any>)[statusId];
  const d = st?.duration_turns;
  return typeof d === "number" && d > 0 ? d : 1;
}

/// Derive battle-consumable status payloads from a point-buy spec's tiers
/// (band midpoints + registry durations, proc_chance 1.0). Shared by the
/// round-trip converter and the gameserver host composer (WP3 §Step 5).
export function statusPayloadsFromSpec(
  statuses?: Array<{ status_id: string; tier: number }>,
): StatusPayload[] {
  return (statuses ?? []).map((s) => ({
    status_id: s.status_id,
    proc_chance: 1,
    potency: tierToPotency(s.tier),
    duration: statusDuration(s.status_id),
  }));
}

// ---------------------------------------------------------------------------
// build → move
// ---------------------------------------------------------------------------

export function buildToMoveInstance(input: PointBuyInput, ctx: MoveInstanceContext): MoveInstance {
  const modalities = input.omega ?? UNIFORM_MODALITIES;
  const status_payloads: StatusPayload[] = statusPayloadsFromSpec(input.statuses);
  // Verbatim spec snapshot — structuredClone keeps it detached from the
  // caller's object (deterministic, lossless).
  const composer = { point_buy: structuredClone(input) } as MoveInstance["composer"];
  return {
    ...ctx,
    kinetic_share: input.kinetic_share,
    pierce: input.pierce ?? 0,
    strike_modalities: { ...modalities },
    delivery_modalities: { ...modalities },
    status_payloads,
    composer,
  };
}

// ---------------------------------------------------------------------------
// move → build
// ---------------------------------------------------------------------------

/// Legacy fallback defaults (D-logged in WP3-PLAN.md Step 3): curve "decay",
/// stress_per_turn := base_power (the E10 damage scalar is the only area-like
/// number a legacy move carries), statuses via potency bands, no
/// specials/drawbacks/kernel (legacy moves cannot express them).
export function moveInstanceToBuild(move: MoveInstance): PointBuyInput {
  const carrier = move.composer?.point_buy;
  if (carrier) {
    const copy = structuredClone(carrier) as PointBuyInput;
    return copy;
  }
  return {
    stress_per_turn: move.base_power,
    curve: "decay" as DotCurveShape,
    kinetic_share: move.kinetic_share,
    omega: move.strike_modalities
      ? { ...move.strike_modalities }
      : { ...UNIFORM_MODALITIES },
    pierce: move.pierce,
    statuses: (move.status_payloads ?? []).map((p) => ({
      status_id: p.status_id,
      tier: potencyToTier(p.potency),
    })),
  };
}