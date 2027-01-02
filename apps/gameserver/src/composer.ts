import {
  assembleDisplayName,
  priceAbilityBuild,
  statusPayloadsFromSpec,
  type PointBuyInput,
} from "@wildloom/combat";
import { getFrame } from "@wildloom/data";
import { AFFINITY_IDS, isAffinityId, type Kind } from "@wildloom/protocol";
import type { MoveInstance } from "@wildloom/types";
import { generatedMoves, type Identity } from "./ecology.js";

function clamp(value: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, value));
}

function num(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export function acceptComposedMove(identity: Identity, slot: number, raw: unknown): MoveInstance[] {
  if (!Number.isInteger(slot) || slot < 0 || slot > 7) throw new Error("Choose a move slot.");
  if (!raw || typeof raw !== "object") throw new Error("Move rejected.");
  const draft = raw as Record<string, unknown>;
  // WP3 §Step 5 — V3 point-buy spec: validate with the registry calculator
  // (reject over-budget / illegal statuses / bad kernels with clear errors)
  // instead of silently clamping. Legacy drafts (no spec fields) keep the
  // clamp-only path untouched (beginner preset + E11 flow).
  const spec =
    draft.point_buy && typeof draft.point_buy === "object"
      ? (draft.point_buy as PointBuyInput)
      : typeof draft.stress_per_turn === "number"
        ? (draft as unknown as PointBuyInput)
        : undefined;
  if (spec) {
    const breakdown = priceAbilityBuild(spec);
    if (!breakdown.ok) {
      throw new Error(`Composed move rejected: ${breakdown.errors.join(" ")}`);
    }
  }
  const frameId = typeof draft.frame_id === "string" ? draft.frame_id : "slam";
  const frame = getFrame(frameId);
  const primary = isAffinityId(draft.primary_affinity) ? draft.primary_affinity : identity.element;
  const secondary = isAffinityId(draft.secondary_affinity) ? draft.secondary_affinity : undefined;
  const kinetic = clamp(num(draft.kinetic_share, frame.kinetic_share_band[0]!), frame.kinetic_share_band[0]!, frame.kinetic_share_band[1]!);
  const power = Math.round(clamp(num(draft.base_power, frame.base_power_band[0]!), frame.base_power_band[0]!, frame.base_power_band[1]!));
  const accuracy = clamp(num(draft.accuracy, frame.accuracy_band[0]!), frame.accuracy_band[0]!, frame.accuracy_band[1]!);
  const pierce = clamp(num(draft.pierce, frame.pierce_band[0]!), frame.pierce_band[0]!, frame.pierce_band[1]!);
  const eta = clamp(num(draft.blend_eta, 0), 0, frame.frame_max_eta);
  const omega = draft.strike_modalities && typeof draft.strike_modalities === "object"
    ? draft.strike_modalities as MoveInstance["strike_modalities"]
    : frame.default_omega ?? { concussive: 1 / 3, piercing: 1 / 3, slashing: 1 / 3 };
  const sum = omega.concussive + omega.piercing + omega.slashing;
  if (!(sum > 0.99 && sum < 1.01)) throw new Error("Strike modalities must sum to 1.");
  const alpha = clamp(num(draft.endurance_share, frame.outcome_default.alpha), 0, 1);
  const beta = clamp(num(draft.status_guard_shred_share, frame.outcome_default.beta), 0, 1);
  const gamma = clamp(num(draft.status_delivery_share, frame.outcome_default.gamma), 0, 1);
  const phi = clamp(num(draft.utility_field_share, frame.outcome_default.phi), 0, 1);
  const psi = clamp(num(draft.utility_pressure_share, frame.outcome_default.psi), 0, 1);
  const budget = alpha + beta + gamma + phi + psi;
  if (!(budget > 0.99 && budget < 1.01)) throw new Error("Outcome budget must sum to 1.");

  const move: MoveInstance = {
    move_id: `${identity.speciesId ?? "003"}:${identity.seed}:slot${slot}`,
    frame_id: frameId,
    system_display_title: "",
    category: frame.category as MoveInstance["category"],
    kinetic_share: kinetic,
    strike_modalities: omega,
    delivery_modalities: frame.default_omega ?? omega,
    primary_affinity: primary as Kind,
    secondary_affinity: secondary,
    blend_eta: eta,
    base_power: power,
    accuracy,
    cooldown_turns: Math.max(1, Math.round(frame.cooldown_formula.a + frame.cooldown_formula.b * power)),
    pierce,
    endurance_share: alpha,
    status_guard_shred_share: beta,
    status_delivery_share: gamma,
    utility_field_share: phi,
    utility_pressure_share: psi,
    status_payloads: statusPayloadsFromSpec(spec?.statuses),
    accumulator_impulses: {},
    passive_hooks: [],
    infusion_coeffs: {},
    priority_tier: frame.priority_tier,
    contact: frame.contact,
    tags: frame.tags,
    patch_hash: "expedition-compose",
  };
  move.system_display_title = assembleDisplayName(move);
  if (spec) {
    // Verbatim spec snapshot — the V3 carrier that makes the stored move
    // round-trippable back to a point-buy build (WP3 §Step 3).
    move.composer = { point_buy: structuredClone(spec) };
  }

  const current = identity.composed?.length
    ? [...identity.composed]
    : generatedMoves(identity).map(entry => entry.instance);
  while (current.length <= slot) current.push(current[0]!);
  current[slot] = move;
  return current;
}

export const COMPOSE_AFFINITIES = AFFINITY_IDS;
