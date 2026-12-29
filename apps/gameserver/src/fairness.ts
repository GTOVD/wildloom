// F05 fairness protocol. Hash commitments for simultaneous hidden choices.
// Live Expedition remains a trusted-host prototype; this module does not
// change combat locks unless a later ticket wires it behind a flag.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { RULESET_ID } from "@wildloom/protocol";
import {
  actionMove, actionTarget, parseAction,
  type Action, type ActionChoice,
} from "./arcadeBattle.js";

export const FAIRNESS_SCHEME = "wildloom-commit-v1";
export const FAIRNESS_HASH = "sha256";
export const NONCE_BYTES = 32;
export const NONCE_HEX_LENGTH = NONCE_BYTES * 2;
/** Live combat still uses host-held pending locks. Do not flip this for ranked play. */
export const FAIRNESS_COMMIT_REVEAL_LIVE = false;

export type FairnessSeat = "p1" | "p2";

export type FairnessContext = {
  matchId: string;
  ruleset: string;
  turn: number;
  seat: FairnessSeat;
};

export type CanonicalChoice = {
  move: Action;
  target: number | null;
};

export type ChoiceOpening = CanonicalChoice & {
  nonce: string;
};

export type SeatCommitment = {
  seat: FairnessSeat;
  commitment: string;
};

export type PublicSeatView = {
  committed: boolean;
  commitment?: string;
  defaulted?: boolean;
  move?: Action;
  target?: number | null;
  nonce?: string;
};

export type PublicTurnView = {
  turn: number;
  phase: "commit" | "reveal" | "complete" | "rejected";
  p1: PublicSeatView;
  p2: PublicSeatView;
};

export type TranscriptSeat =
  | {
    kind: "commit-reveal";
    commitment: string;
    move: Action;
    target: number | null;
    nonce: string;
  }
  | {
    kind: "timeout-default";
    move: Action;
    target: number | null;
  };

export type FairnessTurnTranscript = {
  turn: number;
  p1: TranscriptSeat;
  p2: TranscriptSeat;
};

export type FairnessTranscript = {
  scheme: typeof FAIRNESS_SCHEME;
  hash: typeof FAIRNESS_HASH;
  matchId: string;
  ruleset: string;
  turns: FairnessTurnTranscript[];
  seed?: number;
  seedHash?: string;
};

export type FairnessReject = {
  ok: false;
  reason: string;
};

export type FairnessAccept<T> = {
  ok: true;
  value: T;
};

export type FairnessResult<T> = FairnessAccept<T> | FairnessReject;

const HEX64 = /^[0-9a-f]{64}$/;
const MATCH_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;
const RULESET = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

const reject = (reason: string): FairnessReject => ({ ok: false, reason });

function fail(reason: string): never {
  throw new Error(reason);
}

export function fairnessLiveFromEnv(raw = process.env.EXPEDITION_FAIRNESS_LIVE): boolean {
  if (!FAIRNESS_COMMIT_REVEAL_LIVE) return false;
  const value = raw?.trim().toLowerCase();
  return value === "1" || value === "true" || value === "on" || value === "yes";
}

/** Seed hashes and published seeds never prove that hidden choices were locked. */
export function seedPublicationProvesHiddenChoices(): false {
  return false;
}

export function freshNonce(): string {
  return randomBytes(NONCE_BYTES).toString("hex");
}

export function parseNonce(value: unknown): string | null {
  return typeof value === "string" && HEX64.test(value) ? value : null;
}

export function parseCommitment(value: unknown): string | null {
  return typeof value === "string" && HEX64.test(value) ? value : null;
}

export function canonicalChoice(choice: ActionChoice): CanonicalChoice {
  const move = actionMove(choice);
  const target = actionTarget(choice);
  if (move !== "switch") {
    if (target !== undefined) fail("Invalid fairness choice");
    return { move, target: null };
  }
  if (target === undefined) return { move, target: null };
  if (!Number.isInteger(target) || target < 0) fail("Invalid fairness choice");
  return { move, target };
}

function parseCanonicalChoice(move: unknown, target: unknown): CanonicalChoice | null {
  const act = parseAction(move);
  if (!act) return null;
  if (act !== "switch") {
    if (target !== undefined && target !== null) return null;
    return { move: act, target: null };
  }
  if (target === undefined || target === null) return { move: act, target: null };
  if (!Number.isInteger(target) || (target as number) < 0) return null;
  return { move: act, target: target as number };
}

function assertContext(context: FairnessContext): void {
  if (!MATCH_ID.test(context.matchId)) fail("Invalid fairness context");
  if (!RULESET.test(context.ruleset)) fail("Invalid fairness context");
  if (!Number.isInteger(context.turn) || context.turn < 0) fail("Invalid fairness context");
  if (context.seat !== "p1" && context.seat !== "p2") fail("Invalid fairness context");
}

type CanonicalValue = null | boolean | number | string | CanonicalValue[] | { [key: string]: CanonicalValue };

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
  return {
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
}

export function encodeCommitment(
  context: FairnessContext,
  choice: CanonicalChoice,
  nonce: string,
): string {
  return canonicalJson(commitmentPayload(context, choice, nonce));
}

export function hashCommitment(encoded: string): string {
  return createHash(FAIRNESS_HASH).update(encoded, "utf8").digest("hex");
}

export function commitChoice(
  context: FairnessContext,
  choice: ActionChoice,
  nonce = freshNonce(),
): { commitment: string; opening: ChoiceOpening } {
  const canonical = canonicalChoice(choice);
  const parsedNonce = parseNonce(nonce);
  if (!parsedNonce) fail("Invalid fairness nonce");
  const commitment = hashCommitment(encodeCommitment(context, canonical, parsedNonce));
  return { commitment, opening: { ...canonical, nonce: parsedNonce } };
}

function digestBytes(hex: string): Buffer | null {
  if (!HEX64.test(hex)) return null;
  return Buffer.from(hex, "hex");
}

export function commitmentsEqual(left: string, right: string): boolean {
  const a = digestBytes(left);
  const b = digestBytes(right);
  if (!a || !b || a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function verifyOpening(
  context: FairnessContext,
  commitment: string,
  opening: { move: unknown; target?: unknown; nonce: unknown },
): FairnessResult<ChoiceOpening> {
  try {
    assertContext(context);
  } catch {
    return reject("Invalid fairness context");
  }
  const parsedCommitment = parseCommitment(commitment);
  if (!parsedCommitment) return reject("Invalid fairness commitment");
  const choice = parseCanonicalChoice(opening.move, opening.target);
  const nonce = parseNonce(opening.nonce);
  if (!choice || !nonce) return reject("Invalid fairness opening");
  const expected = hashCommitment(encodeCommitment(context, choice, nonce));
  if (!commitmentsEqual(parsedCommitment, expected)) return reject("Commitment mismatch");
  return { ok: true, value: { ...choice, nonce } };
}

export function publicCommitView(commitment: string): PublicSeatView {
  const parsed = parseCommitment(commitment);
  if (!parsed) fail("Invalid fairness commitment");
  return { committed: true, commitment: parsed };
}

function emptySeat(): PublicSeatView {
  return { committed: false };
}

type HeldOpening = ChoiceOpening;

export type TurnSession = {
  context: { matchId: string; ruleset: string; turn: number };
  commit: (seat: FairnessSeat, commitment: string) => FairnessResult<PublicTurnView>;
  reveal: (seat: FairnessSeat, opening: { move: unknown; target?: unknown; nonce: unknown }) => FairnessResult<PublicTurnView>;
  timeoutDefault: (seat: FairnessSeat, move?: Action) => FairnessResult<PublicTurnView>;
  publicView: () => PublicTurnView;
  transcript: () => FairnessResult<FairnessTurnTranscript>;
};

export function createTurnSession(
  matchId: string,
  turn: number,
  ruleset = RULESET_ID,
  usedNonces: Set<string> = new Set(),
): TurnSession {
  const commits: Partial<Record<FairnessSeat, string>> = {};
  const openings: Partial<Record<FairnessSeat, HeldOpening>> = {};
  const defaults: Partial<Record<FairnessSeat, CanonicalChoice>> = {};
  let rejected = false;

  const bothCommittedOrDefaulted = () =>
    (commits.p1 || defaults.p1) && (commits.p2 || defaults.p2);

  const seatView = (seat: FairnessSeat, complete: boolean): PublicSeatView => {
    if (defaults[seat]) {
      return {
        committed: false,
        defaulted: true,
        move: defaults[seat]!.move,
        target: defaults[seat]!.target,
      };
    }
    const commitment = commits[seat];
    if (!commitment) return emptySeat();
    if (complete && openings[seat]) {
      const opening = openings[seat]!;
      return {
        committed: true,
        commitment,
        move: opening.move,
        target: opening.target,
        nonce: opening.nonce,
      };
    }
    return publicCommitView(commitment);
  };

  const seatReady = (seat: FairnessSeat) =>
    !!defaults[seat] || (!!commits[seat] && !!openings[seat]);

  const view = (): PublicTurnView => {
    const complete = !rejected && seatReady("p1") && seatReady("p2");
    const phase: PublicTurnView["phase"] = rejected
      ? "rejected"
      : complete
        ? "complete"
        : bothCommittedOrDefaulted()
          ? "reveal"
          : "commit";
    return {
      turn,
      phase,
      p1: seatView("p1", phase === "complete"),
      p2: seatView("p2", phase === "complete"),
    };
  };

  const snapshot = (): FairnessResult<PublicTurnView> => ({ ok: true, value: view() });

  return {
    context: { matchId, ruleset, turn },
    commit(seat, commitment) {
      if (rejected) return reject("Turn already rejected");
      if (seat !== "p1" && seat !== "p2") return reject("Invalid fairness context");
      if (defaults[seat] || commits[seat] || openings[seat]) return reject("Seat already locked");
      const parsed = parseCommitment(commitment);
      if (!parsed) return reject("Invalid fairness commitment");
      commits[seat] = parsed;
      return snapshot();
    },
    reveal(seat, opening) {
      if (rejected) return reject("Turn already rejected");
      if (seat !== "p1" && seat !== "p2") return reject("Invalid fairness context");
      if (defaults[seat]) return reject("Seat already locked");
      if (!commits[seat]) return reject("Seat has not committed");
      if (!bothCommittedOrDefaulted()) return reject("Reveal before both commitments");
      if (openings[seat]) return reject("Seat already revealed");
      const verified = verifyOpening(
        { matchId, ruleset, turn, seat },
        commits[seat]!,
        opening,
      );
      if (!verified.ok) {
        rejected = true;
        openings.p1 = undefined;
        openings.p2 = undefined;
        return verified;
      }
      if (usedNonces.has(verified.value.nonce)) {
        rejected = true;
        openings.p1 = undefined;
        openings.p2 = undefined;
        return reject("Nonce already used");
      }
      usedNonces.add(verified.value.nonce);
      openings[seat] = verified.value;
      return snapshot();
    },
    timeoutDefault(seat, move = "strike") {
      if (rejected) return reject("Turn already rejected");
      if (seat !== "p1" && seat !== "p2") return reject("Invalid fairness context");
      if (commits[seat] || openings[seat] || defaults[seat]) return reject("Seat already locked");
      if (move !== "strike") return reject("Invalid fairness choice");
      defaults[seat] = { move: "strike", target: null };
      return snapshot();
    },
    publicView: view,
    transcript() {
      const current = view();
      if (current.phase !== "complete") return reject("Turn transcript is incomplete");
      const seatTranscript = (seat: FairnessSeat): TranscriptSeat => {
        if (defaults[seat]) {
          return { kind: "timeout-default", move: defaults[seat]!.move, target: defaults[seat]!.target };
        }
        const opening = openings[seat]!;
        return {
          kind: "commit-reveal",
          commitment: commits[seat]!,
          move: opening.move,
          target: opening.target,
          nonce: opening.nonce,
        };
      };
      return { ok: true, value: { turn, p1: seatTranscript("p1"), p2: seatTranscript("p2") } };
    },
  };
}

function parseTranscriptSeat(value: unknown): TranscriptSeat | null {
  if (!value || typeof value !== "object") return null;
  const seat = value as Record<string, unknown>;
  if (seat.kind === "timeout-default") {
    const choice = parseCanonicalChoice(seat.move, seat.target);
    if (!choice || choice.move !== "strike" || choice.target !== null) return null;
    if (seat.commitment !== undefined || seat.nonce !== undefined) return null;
    return { kind: "timeout-default", move: "strike", target: null };
  }
  if (seat.kind !== "commit-reveal") return null;
  const commitment = parseCommitment(seat.commitment);
  const choice = parseCanonicalChoice(seat.move, seat.target);
  const nonce = parseNonce(seat.nonce);
  if (!commitment || !choice || !nonce) return null;
  return {
    kind: "commit-reveal",
    commitment,
    move: choice.move,
    target: choice.target,
    nonce,
  };
}

export function verifyTranscript(raw: unknown): FairnessResult<FairnessTranscript> {
  if (!raw || typeof raw !== "object") return reject("Invalid fairness transcript");
  const value = raw as Record<string, unknown>;
  if (value.scheme !== FAIRNESS_SCHEME || value.hash !== FAIRNESS_HASH) {
    return reject("Unsupported fairness scheme");
  }
  if (typeof value.matchId !== "string" || !MATCH_ID.test(value.matchId)) {
    return reject("Invalid fairness transcript");
  }
  if (typeof value.ruleset !== "string" || !RULESET.test(value.ruleset)) {
    return reject("Invalid fairness transcript");
  }
  if (!Array.isArray(value.turns)) return reject("Invalid fairness transcript");
  if (value.seed !== undefined && !Number.isInteger(value.seed)) return reject("Invalid fairness transcript");
  if (value.seedHash !== undefined && typeof value.seedHash !== "string") {
    return reject("Invalid fairness transcript");
  }
  const usedNonces = new Set<string>();
  const turns: FairnessTurnTranscript[] = [];
  for (let i = 0; i < value.turns.length; i++) {
    const item = value.turns[i];
    if (!item || typeof item !== "object") return reject("Invalid fairness transcript");
    const turn = item as Record<string, unknown>;
    if (turn.turn !== i) return reject("Invalid fairness transcript");
    const p1 = parseTranscriptSeat(turn.p1);
    const p2 = parseTranscriptSeat(turn.p2);
    if (!p1 || !p2) return reject("Invalid fairness transcript");
    for (const [seat, record] of [["p1", p1], ["p2", p2]] as const) {
      if (record.kind !== "commit-reveal") continue;
      const verified = verifyOpening(
        { matchId: value.matchId, ruleset: value.ruleset, turn: i, seat },
        record.commitment,
        record,
      );
      if (!verified.ok) return verified;
      if (usedNonces.has(record.nonce)) return reject("Nonce already used");
      usedNonces.add(record.nonce);
    }
    turns.push({ turn: i, p1, p2 });
  }
  return {
    ok: true,
    value: {
      scheme: FAIRNESS_SCHEME,
      hash: FAIRNESS_HASH,
      matchId: value.matchId,
      ruleset: value.ruleset,
      turns,
      ...(typeof value.seed === "number" ? { seed: value.seed } : {}),
      ...(typeof value.seedHash === "string" ? { seedHash: value.seedHash } : {}),
    },
  };
}

/** True only when every hidden choice is bound by a verified commitment. */
export function provesHiddenSimultaneousChoices(raw: unknown): boolean {
  if (seedPublicationProvesHiddenChoices()) return true;
  const verified = verifyTranscript(raw);
  if (!verified.ok) return false;
  return verified.value.turns.every(turn =>
    (turn.p1.kind === "commit-reveal" || turn.p1.kind === "timeout-default") &&
    (turn.p2.kind === "commit-reveal" || turn.p2.kind === "timeout-default"),
  );
}

export function publicTranscriptJson(transcript: FairnessTranscript): string {
  const verified = verifyTranscript(transcript);
  if (!verified.ok) fail(verified.reason);
  return JSON.stringify(verified.value);
}

export function viewContainsSecret(view: unknown, secret: string): boolean {
  if (!secret) return false;
  return JSON.stringify(view).includes(secret);
}
