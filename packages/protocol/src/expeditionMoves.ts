/** Versioned Expedition move draft (E09). Live battles still use
 * `Move = "strike" | "guard" | "setup" | "switch"` from expedition.ts.
 * E10 prices these drafts in `expeditionMovePricing.ts`. E11 equips them
 * through `expeditionLoadout.ts`. Custom Slam/Blast/Brace map onto the live
 * Strike/Guard resolver when `EXPEDITION_CUSTOM_MOVES_LIVE` is on. Status
 * templates map onto live Setup and apply the chosen family.
 *
 * V2 §§8–10 describe a full composer MoveInstance (eight frames, payload
 * split, outcome budget, twelve affinities). The old composer still authors
 * that shape. Live Expedition Strike auto-selects a physical or elemental
 * channel, then integrates a decaying pulse; Guard is a turn action, not a
 * V2 frame. Drafts cover physical slam, pulse blast, brace, and one status
 * template per live family. */

import { migrateAffinity, species, type Kind } from "./expeditionAffinity";

export const EXPEDITION_MOVE_SCHEMA = "expedition.move.v1" as const;

export const EXPEDITION_MOVE_KINDS = ["physical", "pulse", "guard", "status"] as const;
export type ExpeditionMoveKind = (typeof EXPEDITION_MOVE_KINDS)[number];

export const EXPEDITION_STATUS_FAMILIES = ["poison", "daze", "sap", "seal", "mend"] as const;
export type ExpeditionStatusFamily = (typeof EXPEDITION_STATUS_FAMILIES)[number];

export const EXPEDITION_MOVE_TEMPLATE_IDS = [
  "expedition.physical.slam",
  "expedition.pulse.blast",
  "expedition.guard.brace",
  "expedition.status.poison",
  "expedition.status.daze",
  "expedition.status.sap",
  "expedition.status.seal",
  "expedition.status.mend",
] as const;
export type ExpeditionMoveTemplateId = (typeof EXPEDITION_MOVE_TEMPLATE_IDS)[number];

export type ExpeditionModalities = {
  concussive: number;
  piercing: number;
  slashing: number;
};

export type ExpeditionMoveDraft = {
  schema: typeof EXPEDITION_MOVE_SCHEMA;
  move_id: string;
  template_id: ExpeditionMoveTemplateId;
  frame_id: string;
  kind: ExpeditionMoveKind;
  display_title: string;
  kinetic_share: number;
  strike_modalities: ExpeditionModalities;
  delivery_modalities: ExpeditionModalities;
  element: Kind | null;
  base_power: number;
  accuracy: number;
  pierce: number;
  contact: boolean;
  guard_value: number;
};

export class ExpeditionMoveSchemaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExpeditionMoveSchemaError";
  }
}

const MOVE_KEYS = [
  "schema",
  "move_id",
  "template_id",
  "frame_id",
  "kind",
  "display_title",
  "kinetic_share",
  "strike_modalities",
  "delivery_modalities",
  "element",
  "base_power",
  "accuracy",
  "pierce",
  "contact",
  "guard_value",
] as const;

const MODALITY_KEYS = ["concussive", "piercing", "slashing"] as const;
const KINDS = new Set<string>(Object.keys(species));
const TEMPLATE_IDS = new Set<string>(EXPEDITION_MOVE_TEMPLATE_IDS);
const MOVE_KINDS = new Set<string>(EXPEDITION_MOVE_KINDS);
const STATUS_FAMILIES = new Set<string>(EXPEDITION_STATUS_FAMILIES);
const ID_PATTERN = /^[a-z][a-z0-9._-]*$/;
const SUM_EPS = 1e-9;

const slamModalities = (): ExpeditionModalities => ({
  concussive: 0.8, piercing: 0.1, slashing: 0.1,
});
const blastDelivery = (): ExpeditionModalities => ({
  concussive: 0.3, piercing: 0.5, slashing: 0.2,
});
const idleModalities = (): ExpeditionModalities => ({
  concussive: 1 / 3, piercing: 1 / 3, slashing: 1 / 3,
});

const freezeMove = (move: ExpeditionMoveDraft): ExpeditionMoveDraft =>
  Object.freeze({
    ...move,
    strike_modalities: Object.freeze({ ...move.strike_modalities }),
    delivery_modalities: Object.freeze({ ...move.delivery_modalities }),
  });

/** Physical contact draft from V2 strike frame `slam`. W_k = 1. */
export const PHYSICAL_SLAM_TEMPLATE: ExpeditionMoveDraft = freezeMove({
  schema: EXPEDITION_MOVE_SCHEMA,
  move_id: "expedition.physical.slam",
  template_id: "expedition.physical.slam",
  frame_id: "slam",
  kind: "physical",
  display_title: "Slam",
  kinetic_share: 1,
  strike_modalities: slamModalities(),
  delivery_modalities: idleModalities(),
  element: null,
  base_power: 55,
  accuracy: 90,
  pierce: 0.1,
  contact: true,
  guard_value: 0,
});

/** Elemental pulse draft from V2 surge frame `blast`. W_k = 0; element
 * stays null so resolve time can inherit the creature's Expedition kind. */
export const PULSE_BLAST_TEMPLATE: ExpeditionMoveDraft = freezeMove({
  schema: EXPEDITION_MOVE_SCHEMA,
  move_id: "expedition.pulse.blast",
  template_id: "expedition.pulse.blast",
  frame_id: "blast",
  kind: "pulse",
  display_title: "Blast",
  kinetic_share: 0,
  strike_modalities: idleModalities(),
  delivery_modalities: blastDelivery(),
  element: null,
  base_power: 55,
  accuracy: 90,
  pierce: 0.2,
  contact: false,
  guard_value: 0,
});

/** Guard draft. V2 has no guard frame; `guard_value` matches live GUARD_VALUE
 * as a percent of level-reference HP. */
export const GUARD_BRACE_TEMPLATE: ExpeditionMoveDraft = freezeMove({
  schema: EXPEDITION_MOVE_SCHEMA,
  move_id: "expedition.guard.brace",
  template_id: "expedition.guard.brace",
  frame_id: "brace",
  kind: "guard",
  display_title: "Brace",
  kinetic_share: 0,
  strike_modalities: idleModalities(),
  delivery_modalities: idleModalities(),
  element: null,
  base_power: 0,
  accuracy: 100,
  pierce: 0,
  contact: false,
  guard_value: 38,
});

const statusTemplate = (
  family: ExpeditionStatusFamily,
  title: string,
): ExpeditionMoveDraft => freezeMove({
  schema: EXPEDITION_MOVE_SCHEMA,
  move_id: `expedition.status.${family}`,
  template_id: `expedition.status.${family}`,
  frame_id: family,
  kind: "status",
  display_title: title,
  kinetic_share: 0,
  strike_modalities: idleModalities(),
  delivery_modalities: idleModalities(),
  element: null,
  base_power: 0,
  accuracy: 90,
  pierce: 0,
  contact: false,
  guard_value: 0,
});

/** Status drafts apply one live family. Accuracy is a price knob; land uses
 * the existing S/(S+R+W) threshold after the turn is uninterrupted. */
export const STATUS_POISON_TEMPLATE = statusTemplate("poison", "Poison");
export const STATUS_DAZE_TEMPLATE = statusTemplate("daze", "Daze");
export const STATUS_SAP_TEMPLATE = statusTemplate("sap", "Sap");
export const STATUS_SEAL_TEMPLATE = statusTemplate("seal", "Seal");
export const STATUS_MEND_TEMPLATE = statusTemplate("mend", "Mend");

export const EXPEDITION_MOVE_TEMPLATES: Record<ExpeditionMoveTemplateId, ExpeditionMoveDraft> = {
  "expedition.physical.slam": PHYSICAL_SLAM_TEMPLATE,
  "expedition.pulse.blast": PULSE_BLAST_TEMPLATE,
  "expedition.guard.brace": GUARD_BRACE_TEMPLATE,
  "expedition.status.poison": STATUS_POISON_TEMPLATE,
  "expedition.status.daze": STATUS_DAZE_TEMPLATE,
  "expedition.status.sap": STATUS_SAP_TEMPLATE,
  "expedition.status.seal": STATUS_SEAL_TEMPLATE,
  "expedition.status.mend": STATUS_MEND_TEMPLATE,
};

export function statusFamilyForTemplate(id: string): ExpeditionStatusFamily | null {
  if (!id.startsWith("expedition.status.")) return null;
  const family = id.slice("expedition.status.".length);
  return STATUS_FAMILIES.has(family) ? family as ExpeditionStatusFamily : null;
}

export function statusFamilyForMove(move: Pick<ExpeditionMoveDraft, "kind" | "template_id">): ExpeditionStatusFamily | null {
  if (move.kind !== "status") return null;
  return statusFamilyForTemplate(move.template_id);
}

export function getExpeditionMoveTemplate(id: string): ExpeditionMoveDraft {
  if (!TEMPLATE_IDS.has(id)) {
    throw new ExpeditionMoveSchemaError(`unknown template_id ${id}`);
  }
  return cloneMove(EXPEDITION_MOVE_TEMPLATES[id as ExpeditionMoveTemplateId]);
}

export function cloneMove(move: ExpeditionMoveDraft): ExpeditionMoveDraft {
  return {
    schema: move.schema,
    move_id: move.move_id,
    template_id: move.template_id,
    frame_id: move.frame_id,
    kind: move.kind,
    display_title: move.display_title,
    kinetic_share: move.kinetic_share,
    strike_modalities: { ...move.strike_modalities },
    delivery_modalities: { ...move.delivery_modalities },
    element: move.element,
    base_power: move.base_power,
    accuracy: move.accuracy,
    pierce: move.pierce,
    contact: move.contact,
    guard_value: move.guard_value,
  };
}

/** Canonical object with a stable key order for JSON round-trips. */
export function encodeExpeditionMove(move: ExpeditionMoveDraft): ExpeditionMoveDraft {
  return cloneMove(parseExpeditionMove(move));
}

export function serializeExpeditionMove(move: ExpeditionMoveDraft): string {
  return JSON.stringify(encodeExpeditionMove(move));
}

export function parseExpeditionMoveJson(text: string): ExpeditionMoveDraft {
  let value: unknown;
  try {
    value = JSON.parse(text) as unknown;
  } catch {
    throw new ExpeditionMoveSchemaError("move JSON is not valid");
  }
  return parseExpeditionMove(value);
}

export function parseExpeditionMove(value: unknown): ExpeditionMoveDraft {
  const obj = asObject(value, "move");
  rejectUnknown(obj, MOVE_KEYS, "move");
  requireKeys(obj, MOVE_KEYS, "move");

  const schema = obj.schema;
  if (schema !== EXPEDITION_MOVE_SCHEMA) {
    throw new ExpeditionMoveSchemaError(`unsupported schema ${String(schema)}`);
  }

  const move_id = asId(obj.move_id, "move_id");
  const template_id = asId(obj.template_id, "template_id");
  if (!TEMPLATE_IDS.has(template_id)) {
    throw new ExpeditionMoveSchemaError(`unknown template_id ${template_id}`);
  }

  const frame_id = asId(obj.frame_id, "frame_id");
  const kind = obj.kind;
  if (typeof kind !== "string" || !MOVE_KINDS.has(kind)) {
    throw new ExpeditionMoveSchemaError(`invalid kind ${String(kind)}`);
  }

  const display_title = obj.display_title;
  if (typeof display_title !== "string" || display_title.length === 0) {
    throw new ExpeditionMoveSchemaError("display_title must be a non-empty string");
  }

  const kinetic_share = asUnit(obj.kinetic_share, "kinetic_share");
  const strike_modalities = parseModalities(obj.strike_modalities, "move.strike_modalities");
  const delivery_modalities = parseModalities(obj.delivery_modalities, "move.delivery_modalities");
  const element = parseElement(obj.element);
  const base_power = asFinite(obj.base_power, "base_power");
  const accuracy = asFinite(obj.accuracy, "accuracy");
  const pierce = asUnit(obj.pierce, "pierce");
  if (typeof obj.contact !== "boolean") {
    throw new ExpeditionMoveSchemaError("contact must be a boolean");
  }
  const guard_value = asFinite(obj.guard_value, "guard_value");

  if (accuracy < 0 || accuracy > 100) {
    throw new ExpeditionMoveSchemaError("accuracy must be in [0, 100]");
  }
  if (base_power < 0) {
    throw new ExpeditionMoveSchemaError("base_power must be >= 0");
  }
  if (guard_value < 0) {
    throw new ExpeditionMoveSchemaError("guard_value must be >= 0");
  }

  assertKindShape(kind as ExpeditionMoveKind, {
    kinetic_share, contact: obj.contact, base_power, guard_value, frame_id,
    template_id: template_id as ExpeditionMoveTemplateId,
  });

  return {
    schema: EXPEDITION_MOVE_SCHEMA,
    move_id,
    template_id: template_id as ExpeditionMoveTemplateId,
    frame_id,
    kind: kind as ExpeditionMoveKind,
    display_title,
    kinetic_share,
    strike_modalities,
    delivery_modalities,
    element,
    base_power,
    accuracy,
    pierce,
    contact: obj.contact,
    guard_value,
  };
}

function assertKindShape(
  kind: ExpeditionMoveKind,
  fields: {
    kinetic_share: number;
    contact: boolean;
    base_power: number;
    guard_value: number;
    frame_id: string;
    template_id: ExpeditionMoveTemplateId;
  },
): void {
  const expected = EXPEDITION_MOVE_TEMPLATES[fields.template_id];
  if (expected.kind !== kind) {
    throw new ExpeditionMoveSchemaError(
      `template ${fields.template_id} requires kind ${expected.kind}`,
    );
  }
  if (expected.frame_id !== fields.frame_id) {
    throw new ExpeditionMoveSchemaError(
      `template ${fields.template_id} requires frame_id ${expected.frame_id}`,
    );
  }
  if (kind === "physical") {
    if (fields.kinetic_share < 0.85) {
      throw new ExpeditionMoveSchemaError("physical kinetic_share must be in [0.85, 1]");
    }
    if (!fields.contact) {
      throw new ExpeditionMoveSchemaError("physical moves require contact");
    }
    if (fields.guard_value !== 0) {
      throw new ExpeditionMoveSchemaError("physical guard_value must be 0");
    }
  } else if (kind === "pulse") {
    if (fields.kinetic_share > 0.15) {
      throw new ExpeditionMoveSchemaError("pulse kinetic_share must be in [0, 0.15]");
    }
    if (fields.contact) {
      throw new ExpeditionMoveSchemaError("pulse moves are not contact");
    }
    if (fields.guard_value !== 0) {
      throw new ExpeditionMoveSchemaError("pulse guard_value must be 0");
    }
  } else if (kind === "guard") {
    if (fields.base_power !== 0) {
      throw new ExpeditionMoveSchemaError("guard base_power must be 0");
    }
    if (fields.guard_value <= 0) {
      throw new ExpeditionMoveSchemaError("guard_value must be > 0");
    }
    if (fields.contact) {
      throw new ExpeditionMoveSchemaError("guard is not contact");
    }
  } else {
    if (fields.kinetic_share !== 0) {
      throw new ExpeditionMoveSchemaError("status kinetic_share must be 0");
    }
    if (fields.base_power !== 0) {
      throw new ExpeditionMoveSchemaError("status base_power must be 0");
    }
    if (fields.guard_value !== 0) {
      throw new ExpeditionMoveSchemaError("status guard_value must be 0");
    }
    if (fields.contact) {
      throw new ExpeditionMoveSchemaError("status is not contact");
    }
    if (!statusFamilyForTemplate(fields.template_id)) {
      throw new ExpeditionMoveSchemaError("status template must name a live family");
    }
  }
}

function parseModalities(value: unknown, path: string): ExpeditionModalities {
  const obj = asObject(value, path);
  rejectUnknown(obj, MODALITY_KEYS, path);
  requireKeys(obj, MODALITY_KEYS, path);
  const concussive = asUnit(obj.concussive, `${path}.concussive`);
  const piercing = asUnit(obj.piercing, `${path}.piercing`);
  const slashing = asUnit(obj.slashing, `${path}.slashing`);
  const sum = concussive + piercing + slashing;
  if (Math.abs(sum - 1) > SUM_EPS) {
    throw new ExpeditionMoveSchemaError(`${path} must sum to 1`);
  }
  return { concussive, piercing, slashing };
}

function parseElement(value: unknown): Kind | null {
  if (value === null) return null;
  const migrated = migrateAffinity(value);
  if (migrated) return migrated;
  throw new ExpeditionMoveSchemaError(`invalid element ${String(value)}`);
}

function asObject(value: unknown, path: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new ExpeditionMoveSchemaError(`${path} must be an object`);
  }
  return value as Record<string, unknown>;
}

function rejectUnknown(
  obj: Record<string, unknown>,
  allowed: readonly string[],
  path: string,
): void {
  const allow = new Set(allowed);
  for (const key of Object.keys(obj)) {
    if (!allow.has(key)) {
      throw new ExpeditionMoveSchemaError(`unknown field ${path}.${key}`);
    }
  }
}

function requireKeys(
  obj: Record<string, unknown>,
  keys: readonly string[],
  path: string,
): void {
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(obj, key)) {
      throw new ExpeditionMoveSchemaError(`missing field ${path}.${key}`);
    }
  }
}

function asId(value: unknown, field: string): string {
  if (typeof value !== "string" || !ID_PATTERN.test(value)) {
    throw new ExpeditionMoveSchemaError(`${field} must be a stable string id`);
  }
  return value;
}

function asFinite(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new ExpeditionMoveSchemaError(`${field} must be a finite number`);
  }
  return value;
}

function asUnit(value: unknown, field: string): number {
  const n = asFinite(value, field);
  if (n < 0 || n > 1) {
    throw new ExpeditionMoveSchemaError(`${field} must be in [0, 1]`);
  }
  return n;
}
