// F05 fairness protocol. Hash commitments for simultaneous hidden choices.
// Live Expedition stays trusted-host unless EXPEDITION_COMMIT_REVEAL is on.
// Ranked still requires an independent review; this module does not open it.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
  FAIRNESS_HASH, FAIRNESS_SCHEME, NONCE_HEX_LENGTH, RULESET_ID,
  canonicalJson as protocolCanonicalJson,
  commitmentPayload as protocolCommitmentPayload,
  encodeCommitment as protocolEncodeCommitment,
  parseCommitment, parseNonce,
  type CanonicalChoice, type CanonicalValue, type FairnessContext, type FairnessSeat,
} from "@wildloom/protocol";
import {
  actionCustom, parseAction,
  type Action, type ActionChoice,
} from "./arcadeBattle.js";

export { FAIRNESS_HASH, FAIRNESS_SCHEME, NONCE_HEX_LENGTH, parseCommitment, parseNonce };
export type { CanonicalChoice, FairnessContext, FairnessSeat };
export const NONCE_BYTES = 32;
/** Default remains trusted-host. Do not flip this for ranked play. */
export const FAIRNESS_COMMIT_REVEAL_LIVE = false;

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
  move_id?: string;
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
    move_id?: string;
    nonce: string;
  }
  | {
    kind: "timeout-default";
    move: Action;
    target: number | null;
  };

export type FairnessChoiceInput = ActionChoice | {
  move: Action;
  target?: number | null;
  move_id?: string | null;
};

export type FairnessTurnTranscript = {
  turn: number;
  p1: TranscriptSeat;
  p2: TranscriptSeat;
};

export type SendInIdleSeat = { kind: "idle" };

export type SendInTranscriptSeat = TranscriptSeat | SendInIdleSeat;

export type FairnessSendInTranscript = {
  turn: number;
  p1: SendInTranscriptSeat;
  p2: SendInTranscriptSeat;
};

export type FairnessTranscript = {
  scheme: typeof FAIRNESS_SCHEME;
  hash: typeof FAIRNESS_HASH;
  matchId: string;
  ruleset: string;
  turns: FairnessTurnTranscript[];
  sendIns?: FairnessSendInTranscript[];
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

export function commitRevealFromEnv(raw = process.env.EXPEDITION_COMMIT_REVEAL): boolean {
  const value = raw?.trim().toLowerCase();
  return value === "1" || value === "true" || value === "on" || value === "yes";
}

/** Live path is off unless the compile-time default or host flag asks for it. */
export function fairnessLiveFromEnv(raw = process.env.EXPEDITION_COMMIT_REVEAL): boolean {
  return FAIRNESS_COMMIT_REVEAL_LIVE || commitRevealFromEnv(raw);
}

/** Seed hashes and published seeds never prove that hidden choices were locked. */
export function seedPublicationProvesHiddenChoices(): false {
  return false;
}

export function freshNonce(): string {
  return randomBytes(NONCE_BYTES).toString("hex");
}

function choiceMoveId(choice: FairnessChoiceInput): unknown {
  if (typeof choice === "string") return undefined;
  if ("move_id" in choice && choice.move_id !== undefined) return choice.move_id;
  return actionCustom(choice as ActionChoice)?.move_id;
}

function withMoveId(choice: CanonicalChoice, moveId: unknown): CanonicalChoice {
  if (moveId === undefined || moveId === null) return choice;
  if (typeof moveId !== "string" || !/^[a-z][a-z0-9._-]*$/.test(moveId)) fail("Invalid fairness choice");
  if (choice.move === "switch") fail("Invalid fairness choice");
  return { ...choice, move_id: moveId };
}

export function canonicalChoice(choice: FairnessChoiceInput): CanonicalChoice {
  const move = typeof choice === "string" ? choice : choice.move;
  const target = typeof choice === "string" ? undefined : choice.target ?? undefined;
  const moveId = choiceMoveId(choice);
  if (move !== "switch") {
    if (target !== undefined) fail("Invalid fairness choice");
    return withMoveId({ move, target: null }, moveId);
  }
  if (moveId !== undefined && moveId !== null) fail("Invalid fairness choice");
  if (target === undefined) return { move, target: null };
  if (!Number.isInteger(target) || target < 0) fail("Invalid fairness choice");
  return { move, target };
}

function parseCanonicalChoice(move: unknown, target: unknown, moveId?: unknown): CanonicalChoice | null {
  const act = parseAction(move);
  if (!act) return null;
  if (act !== "switch") {
    if (target !== undefined && target !== null) return null;
    if (moveId === undefined || moveId === null) return { move: act, target: null };
    if (typeof moveId !== "string" || !/^[a-z][a-z0-9._-]*$/.test(moveId)) return null;
    return { move: act, target: null, move_id: moveId };
  }
  if (moveId !== undefined && moveId !== null) return null;
  if (target === undefined || target === null) return { move: act, target: null };
  if (!Number.isInteger(target) || (target as number) < 0) return null;
  return { move: act, target: target as number };
}

function assertContext(context: FairnessContext): void {
  try {
    protocolEncodeCommitment(context, { move: "strike", target: null }, "00".repeat(32));
  } catch {
    fail("Invalid fairness context");
  }
}

/** RFC 8785-style canonical JSON for this restricted payload: sorted keys, no extra space. */
export function canonicalJson(value: CanonicalValue): string {
  return protocolCanonicalJson(value);
}

export function commitmentPayload(
  context: FairnessContext,
  choice: CanonicalChoice,
  nonce: string,
): CanonicalValue {
  return protocolCommitmentPayload(context, choice, nonce);
}

export function encodeCommitment(
  context: FairnessContext,
  choice: CanonicalChoice,
  nonce: string,
): string {
  return protocolEncodeCommitment(context, choice, nonce);
}

export function hashCommitment(encoded: string): string {
  return createHash(FAIRNESS_HASH).update(encoded, "utf8").digest("hex");
}

export function commitChoice(
  context: FairnessContext,
  choice: FairnessChoiceInput,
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
  opening: { move: unknown; target?: unknown; move_id?: unknown; nonce: unknown },
): FairnessResult<ChoiceOpening> {
  try {
    assertContext(context);
  } catch {
    return reject("Invalid fairness context");
  }
  const parsedCommitment = parseCommitment(commitment);
  if (!parsedCommitment) return reject("Invalid fairness commitment");
  const choice = parseCanonicalChoice(opening.move, opening.target, opening.move_id);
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
  reveal: (seat: FairnessSeat, opening: { move: unknown; target?: unknown; move_id?: unknown; nonce: unknown }) => FairnessResult<PublicTurnView>;
  timeoutDefault: (seat: FairnessSeat, move?: Action, target?: number | null) => FairnessResult<PublicTurnView>;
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
        ...(opening.move_id ? { move_id: opening.move_id } : {}),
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
    timeoutDefault(seat, move: Action = "strike", target: number | null = null) {
      if (rejected) return reject("Turn already rejected");
      if (seat !== "p1" && seat !== "p2") return reject("Invalid fairness context");
      if (commits[seat] || openings[seat] || defaults[seat]) return reject("Seat already locked");
      const choice = parseCanonicalChoice(move, target);
      if (!choice) return reject("Invalid fairness choice");
      defaults[seat] = choice;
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
          ...(opening.move_id ? { move_id: opening.move_id } : {}),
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
    if (!choice) return null;
    if (seat.commitment !== undefined || seat.nonce !== undefined) return null;
    return { kind: "timeout-default", move: choice.move, target: choice.target };
  }
  if (seat.kind !== "commit-reveal") return null;
  const commitment = parseCommitment(seat.commitment);
  const choice = parseCanonicalChoice(seat.move, seat.target, seat.move_id);
  const nonce = parseNonce(seat.nonce);
  if (!commitment || !choice || !nonce) return null;
  return {
    kind: "commit-reveal",
    commitment,
    move: choice.move,
    target: choice.target,
    ...(choice.move_id ? { move_id: choice.move_id } : {}),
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
  const sendIns = parseSendInTranscripts(value.sendIns, value.matchId, value.ruleset, usedNonces);
  if (!sendIns.ok) return sendIns;
  return {
    ok: true,
    value: {
      scheme: FAIRNESS_SCHEME,
      hash: FAIRNESS_HASH,
      matchId: value.matchId,
      ruleset: value.ruleset,
      turns,
      ...(sendIns.value.length ? { sendIns: sendIns.value } : {}),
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
  const turnsBound = verified.value.turns.every(turn =>
    (turn.p1.kind === "commit-reveal" || turn.p1.kind === "timeout-default") &&
    (turn.p2.kind === "commit-reveal" || turn.p2.kind === "timeout-default"),
  );
  const sendInsBound = (verified.value.sendIns ?? []).every(window =>
    sendInSeatBound(window.p1) && sendInSeatBound(window.p2),
  );
  return turnsBound && sendInsBound;
}

function sendInSeatBound(seat: SendInTranscriptSeat): boolean {
  return seat.kind === "idle" || seat.kind === "commit-reveal" || seat.kind === "timeout-default";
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

export type SendInNeed = { p1: boolean; p2: boolean };

export type PublicSendInView = PublicTurnView & {
  needed: SendInNeed;
};

export type SendInSession = {
  context: { matchId: string; ruleset: string; turn: number };
  needed: SendInNeed;
  commit: (seat: FairnessSeat, commitment: string) => FairnessResult<PublicSendInView>;
  reveal: (seat: FairnessSeat, opening: { move: unknown; target?: unknown; move_id?: unknown; nonce: unknown }) => FairnessResult<PublicSendInView>;
  timeoutDefault: (seat: FairnessSeat, target?: number | null) => FairnessResult<PublicSendInView>;
  publicView: () => PublicSendInView;
  transcript: () => FairnessResult<FairnessSendInTranscript>;
};

function sendInSwitch(choice: CanonicalChoice | null): CanonicalChoice | null {
  if (!choice || choice.move !== "switch") return null;
  return choice;
}

function parseSendInSeat(value: unknown): SendInTranscriptSeat | null {
  if (!value || typeof value !== "object") return null;
  const seat = value as Record<string, unknown>;
  if (seat.kind === "idle") {
    if (seat.commitment !== undefined || seat.nonce !== undefined || seat.move !== undefined) return null;
    return { kind: "idle" };
  }
  const parsed = parseTranscriptSeat(value);
  if (!parsed || parsed.move !== "switch") return null;
  return parsed;
}

function parseSendInTranscripts(
  raw: unknown,
  matchId: string,
  ruleset: string,
  usedNonces: Set<string>,
): FairnessResult<FairnessSendInTranscript[]> {
  if (raw === undefined) return { ok: true, value: [] };
  if (!Array.isArray(raw)) return reject("Invalid fairness transcript");
  const sendIns: FairnessSendInTranscript[] = [];
  const seenTurns = new Set<number>();
  for (const item of raw) {
    if (!item || typeof item !== "object") return reject("Invalid fairness transcript");
    const window = item as Record<string, unknown>;
    if (!Number.isInteger(window.turn) || (window.turn as number) < 0) return reject("Invalid fairness transcript");
    const turn = window.turn as number;
    if (seenTurns.has(turn)) return reject("Invalid fairness transcript");
    seenTurns.add(turn);
    const p1 = parseSendInSeat(window.p1);
    const p2 = parseSendInSeat(window.p2);
    if (!p1 || !p2) return reject("Invalid fairness transcript");
    if (p1.kind === "idle" && p2.kind === "idle") return reject("Invalid fairness transcript");
    for (const [seat, record] of [["p1", p1], ["p2", p2]] as const) {
      if (record.kind !== "commit-reveal") continue;
      const verified = verifyOpening(
        { matchId, ruleset, turn, seat },
        record.commitment,
        record,
      );
      if (!verified.ok) return verified;
      if (usedNonces.has(record.nonce)) return reject("Nonce already used");
      usedNonces.add(record.nonce);
    }
    sendIns.push({ turn, p1, p2 });
  }
  return { ok: true, value: sendIns };
}

/** KO send-in window. Only seats that must replace commit; timeout is a public switch. */
export function createSendInSession(
  matchId: string,
  turn: number,
  needed: SendInNeed,
  ruleset = RULESET_ID,
  usedNonces: Set<string> = new Set(),
): SendInSession {
  if (!needed.p1 && !needed.p2) fail("Invalid fairness context");
  const commits: Partial<Record<FairnessSeat, string>> = {};
  const openings: Partial<Record<FairnessSeat, HeldOpening>> = {};
  const defaults: Partial<Record<FairnessSeat, CanonicalChoice>> = {};
  let rejected = false;

  const required = (seat: FairnessSeat) => needed[seat];

  const seatSettled = (seat: FairnessSeat) =>
    !required(seat) || !!defaults[seat] || !!commits[seat];

  const allSettled = () => seatSettled("p1") && seatSettled("p2");

  const seatReady = (seat: FairnessSeat) =>
    !required(seat) || !!defaults[seat] || (!!commits[seat] && !!openings[seat]);

  const seatView = (seat: FairnessSeat, complete: boolean): PublicSeatView => {
    if (!required(seat)) return emptySeat();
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

  const view = (): PublicSendInView => {
    const complete = !rejected && seatReady("p1") && seatReady("p2");
    const phase: PublicTurnView["phase"] = rejected
      ? "rejected"
      : complete
        ? "complete"
        : allSettled()
          ? "reveal"
          : "commit";
    return {
      turn,
      phase,
      needed: { p1: needed.p1, p2: needed.p2 },
      p1: seatView("p1", phase === "complete"),
      p2: seatView("p2", phase === "complete"),
    };
  };

  const snapshot = (): FairnessResult<PublicSendInView> => ({ ok: true, value: view() });

  return {
    context: { matchId, ruleset, turn },
    needed: { p1: needed.p1, p2: needed.p2 },
    commit(seat, commitment) {
      if (rejected) return reject("Turn already rejected");
      if (seat !== "p1" && seat !== "p2") return reject("Invalid fairness context");
      if (!required(seat)) return reject("Seat is not sending in");
      if (defaults[seat] || commits[seat] || openings[seat]) return reject("Seat already locked");
      const parsed = parseCommitment(commitment);
      if (!parsed) return reject("Invalid fairness commitment");
      commits[seat] = parsed;
      return snapshot();
    },
    reveal(seat, opening) {
      if (rejected) return reject("Turn already rejected");
      if (seat !== "p1" && seat !== "p2") return reject("Invalid fairness context");
      if (!required(seat)) return reject("Seat is not sending in");
      if (defaults[seat]) return reject("Seat already locked");
      if (!commits[seat]) return reject("Seat has not committed");
      if (!allSettled()) return reject("Reveal before both commitments");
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
      if (!sendInSwitch(verified.value)) {
        rejected = true;
        openings.p1 = undefined;
        openings.p2 = undefined;
        return reject("Commitment mismatch");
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
    timeoutDefault(seat, target: number | null = null) {
      if (rejected) return reject("Turn already rejected");
      if (seat !== "p1" && seat !== "p2") return reject("Invalid fairness context");
      if (!required(seat)) return reject("Seat is not sending in");
      if (commits[seat] || openings[seat] || defaults[seat]) return reject("Seat already locked");
      const choice = sendInSwitch(parseCanonicalChoice("switch", target));
      if (!choice) return reject("Invalid fairness choice");
      defaults[seat] = choice;
      return snapshot();
    },
    publicView: view,
    transcript() {
      const current = view();
      if (current.phase !== "complete") return reject("Turn transcript is incomplete");
      const seatTranscript = (seat: FairnessSeat): SendInTranscriptSeat => {
        if (!required(seat)) return { kind: "idle" };
        if (defaults[seat]) {
          return { kind: "timeout-default", move: "switch", target: defaults[seat]!.target };
        }
        const opening = openings[seat]!;
        return {
          kind: "commit-reveal",
          commitment: commits[seat]!,
          move: "switch",
          target: opening.target,
          nonce: opening.nonce,
        };
      };
      return { ok: true, value: { turn, p1: seatTranscript("p1"), p2: seatTranscript("p2") } };
    },
  };
}
