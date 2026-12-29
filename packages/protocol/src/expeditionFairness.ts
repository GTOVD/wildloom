/** Canonical commit-reveal encoding shared by host and browser.
 * Hashing stays in the gameserver (`fairness.ts`) and the web client.
 * This module does not enable ranked play. */
import type { Move } from "./expedition";
import { RULESET_ID } from "./expedition";

export const FAIRNESS_SCHEME = "wildloom-commit-v1";
export const FAIRNESS_HASH = "sha256";
export const NONCE_HEX_LENGTH = 64;
export type FairnessSeat = "p1" | "p2";
export type FairnessPhase = "commit" | "reveal" | "complete" | "rejected";

export type FairnessContext = {
  matchId: string;
  ruleset: string;
  turn: number;
  seat: FairnessSeat;
};

export type CanonicalChoice = {
  move: Move;
  target: number | null;
  /** Present only when a custom loadout pick was committed. */
  move_id?: string;
};

const HEX64 = /^[0-9a-f]{64}$/;
const MATCH_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;
const RULESET = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
/** Same stable-id shape as equipped Expedition `move_id` values. */
const MOVE_ID = /^[a-z][a-z0-9._-]*$/;

export type CanonicalValue = null | boolean | number | string | CanonicalValue[] | { [key: string]: CanonicalValue };

function fail(reason: string): never {
  throw new Error(reason);
}

export function parseNonce(value: unknown): string | null {
  return typeof value === "string" && HEX64.test(value) ? value : null;
}

export function parseCommitment(value: unknown): string | null {
  return typeof value === "string" && HEX64.test(value) ? value : null;
}

/** Omitted or null means a beginner encoding. Invalid ids return null. */
export function parseFairnessMoveId(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return undefined;
  return typeof value === "string" && MOVE_ID.test(value) ? value : null;
}

function attachMoveId(choice: CanonicalChoice, moveId: unknown): CanonicalChoice {
  const parsed = parseFairnessMoveId(moveId);
  if (parsed === null) fail("Invalid fairness choice");
  if (parsed === undefined) return choice;
  if (choice.move === "switch") fail("Invalid fairness choice");
  return { ...choice, move_id: parsed };
}

export function canonicalFairnessChoice(move: Move, target?: number | null, moveId?: string | null): CanonicalChoice {
  if (move !== "switch") {
    if (target !== undefined && target !== null) fail("Invalid fairness choice");
    return attachMoveId({ move, target: null }, moveId);
  }
  if (moveId !== undefined && moveId !== null) fail("Invalid fairness choice");
  if (target === undefined || target === null) return { move, target: null };
  if (!Number.isInteger(target) || target < 0) fail("Invalid fairness choice");
  return { move, target };
}

function assertContext(context: FairnessContext): void {
  if (!MATCH_ID.test(context.matchId)) fail("Invalid fairness context");
  if (!RULESET.test(context.ruleset)) fail("Invalid fairness context");
  if (!Number.isInteger(context.turn) || context.turn < 0) fail("Invalid fairness context");
  if (context.seat !== "p1" && context.seat !== "p2") fail("Invalid fairness context");
}

/** RFC 8785-style canonical JSON for this restricted payload: sorted keys, no extra space. */
export function canonicalJson(value: CanonicalValue): string {
  if (value === null) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) fail("Invalid fairness encoding");
    return String(value);
  }
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (typeof value === "object") {
    const keys = Object.keys(value).sort();
    return `{${keys.map(key => `${JSON.stringify(key)}:${canonicalJson(value[key]!)}`).join(",")}}`;
  }
  fail("Invalid fairness encoding");
}

export function commitmentPayload(
  context: FairnessContext,
  choice: CanonicalChoice,
  nonce: string,
): CanonicalValue {
  assertContext(context);
  const parsedNonce = parseNonce(nonce);
  if (!parsedNonce) fail("Invalid fairness nonce");
  const payload: { [key: string]: CanonicalValue } = {
    alg: FAIRNESS_HASH,
    matchId: context.matchId,
    move: choice.move,
    nonce: parsedNonce,
    ruleset: context.ruleset,
    scheme: FAIRNESS_SCHEME,
    seat: context.seat,
    target: choice.target,
    turn: context.turn,
  };
  if (choice.move_id) payload.move_id = choice.move_id;
  return payload;
}

export function encodeCommitment(
  context: FairnessContext,
  choice: CanonicalChoice,
  nonce: string,
): string {
  return canonicalJson(commitmentPayload(context, choice, nonce));
}

export function fairnessContext(
  matchId: string,
  turn: number,
  seat: FairnessSeat,
  ruleset = RULESET_ID,
): FairnessContext {
  return { matchId, ruleset, turn, seat };
}
