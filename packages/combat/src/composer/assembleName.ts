// Deterministic display-title assembly per §8.4 and Unified Design V3 §5.2.
//
// Names assemble live from the player's build choices:
//   Slam + 100% Physical + Thermal      -> "Heavy Thermal Slam"
//   Thrust + 100% Special + Cryo        -> "Arcane Cryo Thrust"
//   Blast + 50/50 + Galvanic + Stun 1   -> "Galvanic Blast (Stun 1)"
// Frame words carry zero element identity; an explicit nickname wins.

import { AFFINITY_DISPLAY_NAME, type AffinityID, type MoveInstance } from "@wildloom/types";
import { getFrame } from "@wildloom/data";
import { potencyToTier } from "./roundTrip";

const MODALITY_PREFIX: Record<string, string> = {
  concussive: "Crushing",
  piercing: "Piercing",
  slashing: "Rending",
};

const CATEGORY_SUFFIX: Record<string, string> = {
  strike: "",
  surge: "Surge",
  true: "True",
  field: "Field",
  reactive: "Counter",
  channel: "Channel",
  resonance: "Resonance",
  catalyst: "Brand",
};

/// V3 §5.2 payload descriptor from the physical/special split.
function payloadDescriptor(move: MoveInstance): string {
  if (move.kinetic_share >= 0.8) return "Heavy";
  if (move.kinetic_share <= 0.2) return "Arcane";
  return "";
}

/// V3 §4/§5.2 status tier suffix from the strongest carried payload,
/// e.g. "(Freeze 2)". Tier derives deterministically from potency.
function statusSuffix(move: MoveInstance): string {
  const top = [...move.status_payloads].sort(
    (a, b) => b.potency - a.potency || a.status_id.localeCompare(b.status_id),
  )[0];
  if (!top) return "";
  // WP3 §Step 4: tier = potency band (Lv.1 ≤0.33, Lv.2 ≤0.66, Lv.3 >0.66)
  // via the shared roundTrip helper — names, prices and effects now agree.
  const tier = potencyToTier(top.potency);
  const name = top.status_id
    .split(/[_\s]+/)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
  return `(${name} ${tier})`;
}

export function assembleDisplayName(move: MoveInstance): string {
  // An explicit player nickname replaces the assembled title entirely.
  if (move.move_nickname && move.move_nickname.trim()) {
    return move.move_nickname.trim();
  }

  const frame = getFrame(move.frame_id);

  const parts: string[] = [];

  // 1. Affinity tag (unless non-elemental)
  if (move.primary_affinity) {
    let aff = AFFINITY_DISPLAY_NAME[move.primary_affinity];
    if (move.secondary_affinity && move.blend_eta >= 0.20) {
      aff = `${aff}-${AFFINITY_DISPLAY_NAME[move.secondary_affinity]}`;
    }
    parts.push(aff);
  }

  // 2. Physical/Special descriptor (V3 §5.2): Heavy / Arcane / (balanced: none)
  const descriptor = payloadDescriptor(move);
  if (descriptor) parts.push(descriptor);

  // 3. Dominant modality prefix (if very lopsided)
  const omega = move.kinetic_share > 0.5 ? move.strike_modalities : move.delivery_modalities;
  let domKey: string | null = null;
  let domVal = 0;
  for (const k of ["concussive", "piercing", "slashing"] as const) {
    if (omega[k] > domVal) {
      domVal = omega[k];
      domKey = k;
    }
  }
  if (domKey && domVal > 0.7) {
    parts.push(MODALITY_PREFIX[domKey] ?? "");
  }

  // 4. Frame display seed
  parts.push(frame.display_seed);

  // 5. Category suffix
  const suffix = CATEGORY_SUFFIX[move.category];
  if (suffix) parts.push(suffix);

  const title = parts.filter(Boolean).join(" ").replace(/\s+/g, " ").trim();

  // 6. Status tier suffix (V3 §5.2), e.g. "Arcane Cryo Thrust (Freeze 2)"
  const status = statusSuffix(move);
  return status ? `${title} ${status}` : title;
}