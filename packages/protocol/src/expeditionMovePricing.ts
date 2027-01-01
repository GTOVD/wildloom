/** Expedition move pricing (E10). Pure functions over E09 drafts.
 * E11 loadouts call these prices on the host. Equipped drafts scale the live
 * Strike/Guard amplitudes and status families; beginner Strike/Guard/Setup/Switch stay unchanged.
 *
 * Units
 * - `expected_swing`: expected HP change as a percent of level-reference HP
 *   `H = 30 + 4L`. Same scale as live `STRIKE_VALUE` (26) and `GUARD_VALUE`
 *   (38) in arcade battle math. Prices are level-invariant because both the
 *   live amplitude and H scale together.
 * - Budget points: 1 point equals 1 expected-swing unit at the linear base
 *   rate. Convex extreme costs, synergy penalties, a per-move slot cost and
 *   bounded drawback refunds then adjust the total. Totals round **up** to
 *   0.01 so rounding never underprices a move.
 * - `EXPEDITION_BUILD_BUDGET` is the E10 evaluation pool for a drafted
 *   loadout. E11 equips up to eight moves and recomputes this total on the host.
 *
 * Legal example
 *   Slam + Blast + Brace templates. Each template stays inside its comfort
 *   band, so convex and synergy terms are 0. The three-move total sits under
 *   `EXPEDITION_BUILD_BUDGET`. Status templates price from family swing.
 *
 * Rejection example
 *   A drafted Slam with `base_power` 160, `accuracy` 100 and `pierce` 0.95.
 *   Expected swing, convex extremes and synergy push the move over
 *   `EXPEDITION_MOVE_COST_CAP`, so the build is rejected.
 *
 * WP1 §6 — conversion layer (temporary)
 *   V3 points are the single economy: the per-move cap and the build budget
 *   are derived from the balance registry's `budget.ability_cap` through the
 *   documented display conversion `EXPEDITION_V3_TO_E10_RATE` (1 V3 point ≈
 *   0.8 E10 display points, chosen so the 100-point V3 cap ≈ the old
 *   80/move cap; D9.4). The expected-swing internals below stay as-is until
 *   WP5 ships the new composer and deletes this layer in that ticket — no
 *   second source of truth for the caps. Function signatures are unchanged.
 */

import { getBudget } from "@wildloom/data";
import {
  EXPEDITION_MOVE_TEMPLATES,
  cloneMove,
  parseExpeditionMove,
  statusFamilyForMove,
  type ExpeditionMoveDraft,
  type ExpeditionMoveKind,
  type ExpeditionStatusFamily,
} from "./expeditionMoves";

export const EXPEDITION_PRICE_RULES = "expedition.move.price.v1" as const;

/** Live arcade strike amplitude: percent of attacker level-reference HP. */
export const PRICE_STRIKE_VALUE = 26;
/** Live arcade guard amplitude: percent of defender level-reference HP. */
export const PRICE_GUARD_VALUE = 38;
/** Live elemental channel bonus versus physical. */
export const PRICE_PULSE_CHANNEL = 1.15;

export const PRICE_TEMPLATE_POWER = 55;
export const PRICE_TEMPLATE_ACCURACY = 90;
export const PRICE_TEMPLATE_GUARD = 38;
export const PRICE_MODALITY_BAND = 0.8;

/** Family swing in percent of H, from live status fractions and durations. */
export const PRICE_STATUS_SWING: Record<ExpeditionStatusFamily, number> = {
  poison: 9,
  daze: 5.72,
  sap: 7.28,
  seal: 10,
  mend: 6,
};

/** Extra expected swing at pierce = 1 and template power, in % of H. */
export const PRICE_PIERCE_SWING = 8;
/** Paid once per drafted move so splitting power across moves is not cheaper. */
export const PRICE_SLOT_COST = 8;

export const PRICE_CONVEX_ACCURACY = 10;
export const PRICE_CONVEX_PIERCE = 12;
export const PRICE_CONVEX_POWER = 6;
export const PRICE_CONVEX_GUARD = 12;
export const PRICE_CONVEX_MODALITY = 8;
export const PRICE_SYNERGY_K = 10;

/** Extra rebate on swing lost below the template band, as a fraction of that gap. */
export const PRICE_DRAWBACK_REFUND_RATE = 0.25;
/** Refunds cannot exceed this fraction of the positive subtotal. */
export const PRICE_REFUND_CAP_FRACTION = 0.35;
export const PRICE_MIN_POWERED_COST = 1;

/** Documented V3→E10 display conversion (WP1 §6, D9.4): 1 V3 point ≈ 0.8 E10
 * display points, so the 100-point V3 ability cap ≈ the old 80/move cap. */
export const EXPEDITION_V3_TO_E10_RATE = 0.8;
/** Per-move cap: registry `budget.ability_cap` × the display rate (no second
 * source of truth — WP1 §6). The 1e-9 epsilon strips binary float dust
 * (0.8 is not exact) so integer caps don't inflate by +0.01 on conversion
 * (milestone review fix); the round-up-underpricing policy is preserved. */
export const EXPEDITION_MOVE_COST_CAP =
  Math.ceil(getBudget().ability_cap * EXPEDITION_V3_TO_E10_RATE * 100 - 1e-9) / 100;
/** Drafted-loadout evaluation pool: two move-caps' worth (E11 equips ≤ 8). */
export const EXPEDITION_BUILD_BUDGET = EXPEDITION_MOVE_COST_CAP * 2;
export const EXPEDITION_BUILD_MAX_MOVES = 8;

/** E12 paid absorb-heal add-on. Live Guard still does not heal.
 * Cost is extra budget on a custom loadout that already includes a Guard.
 * Combat applies the heal only when a caller opts into absorbHeal. */
export const EXPEDITION_ABSORB_HEAL_LIVE = false;
export const PRICE_ABSORB_HEAL = 24;

export type ExpeditionAbsorbHealPrice = {
  rules: typeof EXPEDITION_PRICE_RULES;
  option: "absorb-heal";
  cost: number;
  live: typeof EXPEDITION_ABSORB_HEAL_LIVE;
};

export function priceAbsorbHealAddon(): ExpeditionAbsorbHealPrice {
  return {
    rules: EXPEDITION_PRICE_RULES,
    option: "absorb-heal",
    cost: PRICE_ABSORB_HEAL,
    live: EXPEDITION_ABSORB_HEAL_LIVE,
  };
}

export const EXPEDITION_PRICE_UNITS = {
  expected_swing: "percent of level-reference HP (H = 30 + 4L)",
  budget_points: "1 point = 1 expected-swing unit before convex, synergy, slot and refund",
  strike_value: PRICE_STRIKE_VALUE,
  guard_value: PRICE_GUARD_VALUE,
  pulse_channel: PRICE_PULSE_CHANNEL,
} as const;

export type ExpeditionMovePrice = {
  rules: typeof EXPEDITION_PRICE_RULES;
  move_id: string;
  template_id: ExpeditionMoveDraft["template_id"];
  kind: ExpeditionMoveKind;
  expected_swing: number;
  slot_cost: number;
  swing_cost: number;
  convex_cost: number;
  synergy_cost: number;
  drawback_refund: number;
  total: number;
  units: typeof EXPEDITION_PRICE_UNITS;
};

export type ExpeditionBuildPrice = {
  rules: typeof EXPEDITION_PRICE_RULES;
  budget: number;
  cap: number;
  moves: ExpeditionMovePrice[];
  total: number;
  legal: boolean;
  reason: string | null;
};

export class ExpeditionMovePriceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExpeditionMovePriceError";
  }
}

const templateFor = (move: ExpeditionMoveDraft): ExpeditionMoveDraft =>
  EXPEDITION_MOVE_TEMPLATES[move.template_id];

const ceilCents = (n: number): number => Math.ceil(n * 100 - 1e-9) / 100;
const roundCents = (n: number): number => Math.round(n * 100) / 100;

const maxModality = (move: ExpeditionMoveDraft): number => {
  const weights = move.kind === "pulse" ? move.delivery_modalities : move.strike_modalities;
  return Math.max(weights.concussive, weights.piercing, weights.slashing);
};

/** Expected HP swing in percent of level-reference HP. */
export function expectedExpeditionMoveSwing(move: ExpeditionMoveDraft): number {
  const hit = move.accuracy / 100;
  if (move.kind === "guard") {
    return hit * move.guard_value;
  }
  if (move.kind === "status") {
    const family = statusFamilyForMove(move);
    return family ? hit * PRICE_STATUS_SWING[family] : 0;
  }
  const powerRatio = move.base_power / PRICE_TEMPLATE_POWER;
  const channel = move.kind === "pulse" ? PRICE_PULSE_CHANNEL : 1;
  const pierceSwing = move.pierce * PRICE_PIERCE_SWING * powerRatio;
  return hit * (PRICE_STRIKE_VALUE * powerRatio * channel + pierceSwing);
}

function convexCost(move: ExpeditionMoveDraft): number {
  const template = templateFor(move);
  let cost = 0;

  if (move.kind !== "guard" && move.accuracy > PRICE_TEMPLATE_ACCURACY) {
    const x = (move.accuracy - PRICE_TEMPLATE_ACCURACY) / (100 - PRICE_TEMPLATE_ACCURACY);
    cost += PRICE_CONVEX_ACCURACY * x * x;
  }
  if (move.kind !== "guard" && move.kind !== "status" && move.pierce > template.pierce) {
    const span = 1 - template.pierce;
    const x = span > 0 ? (move.pierce - template.pierce) / span : 0;
    cost += PRICE_CONVEX_PIERCE * x * x;
  }
  if (move.kind !== "guard" && move.kind !== "status" && move.base_power > PRICE_TEMPLATE_POWER) {
    const x = (move.base_power - PRICE_TEMPLATE_POWER) / PRICE_TEMPLATE_POWER;
    cost += PRICE_CONVEX_POWER * x * x;
  }
  if (move.kind === "guard" && move.guard_value > PRICE_TEMPLATE_GUARD) {
    const x = (move.guard_value - PRICE_TEMPLATE_GUARD) / PRICE_TEMPLATE_GUARD;
    cost += PRICE_CONVEX_GUARD * x * x;
  }
  const peak = maxModality(move);
  if (peak > PRICE_MODALITY_BAND) {
    const x = (peak - PRICE_MODALITY_BAND) / (1 - PRICE_MODALITY_BAND);
    cost += PRICE_CONVEX_MODALITY * x * x;
  }
  return cost;
}

function synergyCost(move: ExpeditionMoveDraft): number {
  const template = templateFor(move);
  const powered = move.kind === "physical" || move.kind === "pulse";
  const exPower = powered
    ? Math.max(0, (move.base_power - PRICE_TEMPLATE_POWER) / PRICE_TEMPLATE_POWER)
    : 0;
  const exAcc = move.kind === "guard"
    ? 0
    : Math.max(0, (move.accuracy - PRICE_TEMPLATE_ACCURACY) / (100 - PRICE_TEMPLATE_ACCURACY));
  const pierceSpan = 1 - template.pierce;
  const exPierce = !powered || pierceSpan <= 0
    ? 0
    : Math.max(0, (move.pierce - template.pierce) / pierceSpan);
  const exGuard = move.kind === "guard"
    ? Math.max(0, (move.guard_value - PRICE_TEMPLATE_GUARD) / PRICE_TEMPLATE_GUARD)
    : 0;
  const exGuardAcc = move.kind === "guard"
    ? Math.max(0, (move.accuracy - 100) / 100)
    : 0;

  return PRICE_SYNERGY_K * (
    exPower * exAcc
    + exPower * exPierce
    + exAcc * exPierce
    + exGuard * Math.max(exAcc, move.kind === "guard" && move.accuracy >= 100 ? 0.1 : 0)
    + exGuard * exGuardAcc
  );
}

function drawbackRefund(move: ExpeditionMoveDraft, actualSwing: number, positive: number): number {
  const template = templateFor(move);
  // Extra rebate is only for accuracy below the template. Lower power, pierce
  // or guard_value already reduce expected swing, so splitting those knobs
  // cannot mint a fresh refund.
  if (move.accuracy >= template.accuracy) return 0;
  const banded = cloneMove(move);
  banded.accuracy = template.accuracy;
  const bandSwing = expectedExpeditionMoveSwing(parseExpeditionMove(banded));
  const gap = Math.max(0, bandSwing - actualSwing);
  if (gap <= 0) return 0;
  const raw = gap * PRICE_DRAWBACK_REFUND_RATE;
  const cap = Math.min(
    PRICE_REFUND_CAP_FRACTION * positive,
    Math.max(0, positive - (actualSwing > 0 ? PRICE_MIN_POWERED_COST : 0)),
  );
  return Math.min(raw, cap);
}

export function priceExpeditionMove(value: unknown): ExpeditionMovePrice {
  const move = parseExpeditionMove(value);
  const expected_swing = expectedExpeditionMoveSwing(move);
  const slot_cost = PRICE_SLOT_COST;
  const swing_cost = expected_swing;
  const convex_cost = convexCost(move);
  const synergy_cost = synergyCost(move);
  const positive = slot_cost + swing_cost + convex_cost + synergy_cost;
  const drawback_refund = drawbackRefund(move, expected_swing, positive);
  const rawTotal = Math.max(
    expected_swing > 0 ? PRICE_MIN_POWERED_COST : 0,
    positive - drawback_refund,
  );
  return {
    rules: EXPEDITION_PRICE_RULES,
    move_id: move.move_id,
    template_id: move.template_id,
    kind: move.kind,
    expected_swing: roundCents(expected_swing),
    slot_cost,
    swing_cost: roundCents(swing_cost),
    convex_cost: roundCents(convex_cost),
    synergy_cost: roundCents(synergy_cost),
    drawback_refund: roundCents(drawback_refund),
    total: ceilCents(rawTotal),
    units: EXPEDITION_PRICE_UNITS,
  };
}

export function priceExpeditionBuild(
  values: readonly unknown[],
  budget = EXPEDITION_BUILD_BUDGET,
): ExpeditionBuildPrice {
  if (!Number.isFinite(budget) || budget < 0) {
    throw new ExpeditionMovePriceError("budget must be a finite number >= 0");
  }
  if (values.length > EXPEDITION_BUILD_MAX_MOVES) {
    return {
      rules: EXPEDITION_PRICE_RULES,
      budget,
      cap: EXPEDITION_MOVE_COST_CAP,
      moves: [],
      total: 0,
      legal: false,
      reason: `build has ${values.length} moves; max is ${EXPEDITION_BUILD_MAX_MOVES}`,
    };
  }

  const moves = values.map((value) => priceExpeditionMove(value));
  const total = ceilCents(moves.reduce((sum, price) => sum + price.total, 0));
  const overCap = moves.find((price) => price.total > EXPEDITION_MOVE_COST_CAP);
  let reason: string | null = null;
  if (overCap) {
    reason = `move ${overCap.move_id} costs ${overCap.total} which exceeds cap ${EXPEDITION_MOVE_COST_CAP}`;
  } else if (total > budget) {
    reason = `build costs ${total} which exceeds budget ${budget}`;
  } else if (moves.some((price) => price.total < 0)) {
    reason = "build produced a negative move cost";
  }

  return {
    rules: EXPEDITION_PRICE_RULES,
    budget,
    cap: EXPEDITION_MOVE_COST_CAP,
    moves,
    total,
    legal: reason === null,
    reason,
  };
}

/** Partition base_power or guard_value across `parts` legal drafts. */
export function splitExpeditionMoveComponents(
  value: unknown,
  parts: number,
): ExpeditionMoveDraft[] {
  const move = parseExpeditionMove(value);
  if (!Number.isInteger(parts) || parts < 2) {
    throw new ExpeditionMovePriceError("parts must be an integer >= 2");
  }

  if (move.kind === "status") {
    throw new ExpeditionMovePriceError("cannot split a status move");
  }
  const field = move.kind === "guard" ? "guard_value" : "base_power";
  const amount = move[field];
  if (amount <= 0) {
    throw new ExpeditionMovePriceError(`cannot split ${field} of ${amount}`);
  }

  const slice = amount / parts;
  const drafts: ExpeditionMoveDraft[] = [];
  let remaining = amount;
  for (let i = 0; i < parts; i++) {
    const draft = cloneMove(move);
    draft.move_id = `${move.move_id}.part${i + 1}`;
    const piece = i === parts - 1 ? remaining : slice;
    remaining -= piece;
    if (move.kind === "guard") {
      if (piece <= 0) {
        throw new ExpeditionMovePriceError("guard split produced a non-positive guard_value");
      }
      draft.guard_value = piece;
    } else {
      draft.base_power = piece;
    }
    drafts.push(parseExpeditionMove(draft));
  }
  return drafts;
}

/** Zero-power coupon that keeps a drawback accuracy; used to audit refunds. */
export function expeditionMoveDrawbackCoupon(value: unknown): ExpeditionMoveDraft {
  const move = parseExpeditionMove(value);
  const draft = cloneMove(move);
  draft.move_id = `${move.move_id}.drawback`;
  if (move.kind === "guard") {
    draft.guard_value = Math.min(move.guard_value, 1);
  } else if (move.kind === "status") {
    draft.accuracy = 0;
  } else {
    draft.base_power = 0;
    draft.pierce = 0;
  }
  return parseExpeditionMove(draft);
}
