// F05 — commit-reveal commitments, honest transcripts, mismatch rejection.
// Run from apps/gameserver: node --import tsx --test test-fairness.mts
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { RULESET_ID } from "@wildloom/protocol";
import { battleSeedHash } from "./src/arcadeBattle.js";
import {
  FAIRNESS_COMMIT_REVEAL_LIVE, FAIRNESS_HASH, FAIRNESS_SCHEME, NONCE_HEX_LENGTH,
  canonicalChoice, canonicalJson, commitChoice, commitmentsEqual, createSendInSession, createTurnSession,
  encodeCommitment, fairnessLiveFromEnv, freshNonce, hashCommitment, provesHiddenSimultaneousChoices,
  publicTranscriptJson, seedPublicationProvesHiddenChoices, verifyOpening, verifyTranscript,
  viewContainsSecret, type FairnessContext, type FairnessTranscript,
} from "./src/fairness.js";

const MATCH = "match-f05-1";

function ctx(seat: "p1" | "p2", turn = 0): FairnessContext {
  return { matchId: MATCH, ruleset: RULESET_ID, turn, seat };
}

function nonce(byte: number): string {
  return byte.toString(16).padStart(2, "0").repeat(32);
}

/** Independent reimplementation of the documented SHA-256 commitment. */
function independentCommit(
  context: FairnessContext,
  move: string,
  target: number | null,
  open: string,
  moveId?: string,
): string {
  const payload = {
    alg: "sha256",
    matchId: context.matchId,
    move,
    ...(moveId ? { move_id: moveId } : {}),
    nonce: open,
    ruleset: context.ruleset,
    scheme: "wildloom-commit-v1",
    seat: context.seat,
    target,
    turn: context.turn,
  };
  const keys = Object.keys(payload).sort();
  const encoded = `{${keys.map(key => `${JSON.stringify(key)}:${JSON.stringify((payload as Record<string, unknown>)[key])}`).join(",")}}`;
  return createHash("sha256").update(encoded, "utf8").digest("hex");
}

function honestTurn(turn: number, p1Move: "strike" | "guard" | "setup" | "switch", p2Move: "strike" | "guard" | "setup" | "switch") {
  const session = createTurnSession(MATCH, turn);
  const left = commitChoice(ctx("p1", turn), p1Move, nonce(turn * 2 + 1));
  const right = commitChoice(ctx("p2", turn), p2Move, nonce(turn * 2 + 2));
  assert.equal(session.commit("p1", left.commitment).ok, true);
  assert.equal(session.commit("p2", right.commitment).ok, true);
  assert.equal(session.reveal("p1", left.opening).ok, true);
  const opened = session.reveal("p2", right.opening);
  assert.equal(opened.ok, true);
  const transcript = session.transcript();
  assert.equal(transcript.ok, true);
  if (!transcript.ok) throw new Error("expected transcript");
  return { session, left, right, turn: transcript.value };
}

test("live commit-reveal stays off by default and the host flag does not open ranked", () => {
  assert.equal(FAIRNESS_COMMIT_REVEAL_LIVE, false);
  assert.equal(fairnessLiveFromEnv(undefined), false);
  assert.equal(fairnessLiveFromEnv("0"), false);
  assert.equal(fairnessLiveFromEnv("1"), true);
  assert.equal(fairnessLiveFromEnv("true"), true);
  assert.equal(seedPublicationProvesHiddenChoices(), false);
});

test("fresh nonces are 32-byte hex and unique", () => {
  const seen = new Set<string>();
  for (let i = 0; i < 32; i++) {
    const value = freshNonce();
    assert.equal(value.length, NONCE_HEX_LENGTH);
    assert.match(value, /^[0-9a-f]{64}$/);
    assert.equal(seen.has(value), false);
    seen.add(value);
  }
});

test("canonical encoding is stable and independently hashable", () => {
  const opening = nonce(7);
  const encoded = encodeCommitment(ctx("p1"), canonicalChoice("guard"), opening);
  assert.equal(encoded, canonicalJson({
    alg: FAIRNESS_HASH,
    matchId: MATCH,
    move: "guard",
    nonce: opening,
    ruleset: RULESET_ID,
    scheme: FAIRNESS_SCHEME,
    seat: "p1",
    target: null,
    turn: 0,
  }));
  assert.equal(encoded.includes(" "), false);
  const committed = commitChoice(ctx("p1"), "guard", opening);
  assert.equal(committed.commitment, hashCommitment(encoded));
  assert.equal(committed.commitment, independentCommit(ctx("p1"), "guard", null, opening));
  const directed = commitChoice(ctx("p2"), { move: "switch", target: 2 }, nonce(8));
  assert.equal(directed.commitment, independentCommit(ctx("p2"), "switch", 2, nonce(8)));
  assert.notEqual(
    commitChoice(ctx("p1"), "switch", nonce(9)).commitment,
    commitChoice(ctx("p1"), { move: "switch", target: 0 }, nonce(9)).commitment,
  );
});

test("honest openings verify and a flipped move is a mismatch", () => {
  const committed = commitChoice(ctx("p1"), "setup", nonce(3));
  const honest = verifyOpening(ctx("p1"), committed.commitment, committed.opening);
  assert.equal(honest.ok, true);
  const mismatch = verifyOpening(ctx("p1"), committed.commitment, { ...committed.opening, move: "strike" });
  assert.equal(mismatch.ok, false);
  if (mismatch.ok) throw new Error("expected mismatch");
  assert.equal(mismatch.reason, "Commitment mismatch");
  assert.equal(mismatch.reason.includes(committed.opening.nonce), false);
  assert.equal(commitmentsEqual(committed.commitment, committed.commitment), true);
});

test("commitments bind match, turn, seat and ruleset", () => {
  const committed = commitChoice(ctx("p1", 1), "strike", nonce(4));
  assert.equal(verifyOpening(ctx("p2", 1), committed.commitment, committed.opening).ok, false);
  assert.equal(verifyOpening(ctx("p1", 2), committed.commitment, committed.opening).ok, false);
  assert.equal(verifyOpening({ ...ctx("p1", 1), matchId: "other-match" }, committed.commitment, committed.opening).ok, false);
  assert.equal(verifyOpening({ ...ctx("p1", 1), ruleset: "expedition-0" }, committed.commitment, committed.opening).ok, false);
});

test("public commit view hides the choice and nonce until both honest reveals", () => {
  const session = createTurnSession(MATCH, 0);
  const left = commitChoice(ctx("p1"), "guard", nonce(11));
  const right = commitChoice(ctx("p2"), "setup", nonce(12));
  session.commit("p1", left.commitment);
  const afterOne = session.publicView();
  assert.equal(afterOne.phase, "commit");
  assert.equal(afterOne.p1.commitment, left.commitment);
  assert.equal(afterOne.p1.move, undefined);
  assert.equal(afterOne.p1.nonce, undefined);
  assert.equal(viewContainsSecret(afterOne, left.opening.nonce), false);
  assert.equal(viewContainsSecret(afterOne, "guard"), false);
  const early = session.reveal("p1", left.opening);
  assert.equal(early.ok, false);
  if (early.ok) throw new Error("expected early reveal rejection");
  assert.equal(early.reason, "Reveal before both commitments");
  assert.equal(viewContainsSecret(session.publicView(), left.opening.nonce), false);
  session.commit("p2", right.commitment);
  assert.equal(session.publicView().phase, "reveal");
  session.reveal("p1", left.opening);
  const half = session.publicView();
  assert.equal(half.phase, "reveal");
  assert.equal(half.p1.nonce, undefined);
  assert.equal(viewContainsSecret(half, left.opening.nonce), false);
  assert.equal(viewContainsSecret(half, right.opening.nonce), false);
  session.reveal("p2", right.opening);
  const done = session.publicView();
  assert.equal(done.phase, "complete");
  assert.equal(done.p1.move, "guard");
  assert.equal(done.p2.move, "setup");
  assert.equal(done.p1.nonce, left.opening.nonce);
});

test("mismatch rejects the turn without publishing either opening", () => {
  const session = createTurnSession(MATCH, 0);
  const left = commitChoice(ctx("p1"), "strike", nonce(13));
  const right = commitChoice(ctx("p2"), "guard", nonce(14));
  session.commit("p1", left.commitment);
  session.commit("p2", right.commitment);
  session.reveal("p1", left.opening);
  const bad = session.reveal("p2", { move: "setup", target: null, nonce: right.opening.nonce });
  assert.equal(bad.ok, false);
  if (bad.ok) throw new Error("expected mismatch");
  assert.equal(bad.reason, "Commitment mismatch");
  const view = session.publicView();
  assert.equal(view.phase, "rejected");
  assert.equal(view.p1.move, undefined);
  assert.equal(view.p2.move, undefined);
  assert.equal(view.p1.nonce, undefined);
  assert.equal(view.p2.nonce, undefined);
  assert.equal(viewContainsSecret(view, left.opening.nonce), false);
  assert.equal(viewContainsSecret(view, right.opening.nonce), false);
  assert.equal(viewContainsSecret(bad, left.opening.nonce), false);
  assert.equal(session.transcript().ok, false);
});

test("reused nonce is rejected without publishing secrets", () => {
  const used = new Set<string>();
  const first = createTurnSession(MATCH, 0, RULESET_ID, used);
  const shared = nonce(21);
  const a = commitChoice(ctx("p1", 0), "strike", shared);
  const b = commitChoice(ctx("p2", 0), "guard", nonce(22));
  first.commit("p1", a.commitment);
  first.commit("p2", b.commitment);
  first.reveal("p1", a.opening);
  first.reveal("p2", b.opening);
  const second = createTurnSession(MATCH, 1, RULESET_ID, used);
  const c = commitChoice(ctx("p1", 1), "setup", shared);
  const d = commitChoice(ctx("p2", 1), "switch", nonce(23));
  second.commit("p1", c.commitment);
  second.commit("p2", d.commitment);
  const reused = second.reveal("p1", c.opening);
  assert.equal(reused.ok, false);
  if (reused.ok) throw new Error("expected reused nonce");
  assert.equal(reused.reason, "Nonce already used");
  assert.equal(viewContainsSecret(second.publicView(), shared), false);
});

test("honest match transcript verifies independently", () => {
  const turns = [honestTurn(0, "strike", "guard").turn, honestTurn(1, "setup", "switch").turn];
  const transcript: FairnessTranscript = {
    scheme: FAIRNESS_SCHEME,
    hash: FAIRNESS_HASH,
    matchId: MATCH,
    ruleset: RULESET_ID,
    turns,
    seed: 42,
    seedHash: battleSeedHash(42),
  };
  const verified = verifyTranscript(transcript);
  assert.equal(verified.ok, true);
  assert.equal(provesHiddenSimultaneousChoices(transcript), true);
  const json = publicTranscriptJson(transcript);
  const again = verifyTranscript(JSON.parse(json));
  assert.equal(again.ok, true);
  const tampered = JSON.parse(json) as FairnessTranscript;
  const seat = tampered.turns[0]!.p1;
  if (seat.kind !== "commit-reveal") throw new Error("expected opening");
  seat.move = "setup";
  const rejected = verifyTranscript(tampered);
  assert.equal(rejected.ok, false);
  if (rejected.ok) throw new Error("expected tamper rejection");
  assert.equal(rejected.reason, "Commitment mismatch");
  assert.equal(JSON.stringify(rejected).includes(seat.nonce), false);
});

test("seed publication alone cannot prove hidden simultaneous choices", () => {
  const seedOnly = {
    seed: 42,
    seedHash: battleSeedHash(42),
    actions: [["strike", "guard"], ["setup", "switch"]],
  };
  assert.equal(provesHiddenSimultaneousChoices(seedOnly), false);
  assert.equal(verifyTranscript(seedOnly).ok, false);
  const withSeedNoCommits = {
    scheme: FAIRNESS_SCHEME,
    hash: FAIRNESS_HASH,
    matchId: MATCH,
    ruleset: RULESET_ID,
    seed: 42,
    seedHash: battleSeedHash(42),
    turns: [{
      turn: 0,
      p1: { kind: "timeout-default", move: "strike", target: null },
      p2: { kind: "timeout-default", move: "strike", target: null },
    }],
  };
  // Two timeout defaults are public host decisions, not hidden locks.
  assert.equal(verifyTranscript(withSeedNoCommits).ok, true);
  const publishedActions = {
    ...withSeedNoCommits,
    turns: [{
      turn: 0,
      p1: { move: "guard", target: null, nonce: nonce(1) },
      p2: { move: "strike", target: null, nonce: nonce(2) },
    }],
  };
  assert.equal(provesHiddenSimultaneousChoices(publishedActions), false);
});

test("timeout default can complete a turn without a nonce", () => {
  const session = createTurnSession(MATCH, 0);
  const left = commitChoice(ctx("p1"), "guard", nonce(31));
  session.commit("p1", left.commitment);
  session.timeoutDefault("p2");
  assert.equal(session.publicView().phase, "reveal");
  assert.equal(session.reveal("p1", left.opening).ok, true);
  const view = session.publicView();
  assert.equal(view.phase, "complete");
  assert.equal(view.p2.defaulted, true);
  assert.equal(view.p2.move, "strike");
  assert.equal(view.p2.nonce, undefined);
  const transcript = session.transcript();
  assert.equal(transcript.ok, true);
});

test("uppercase or short nonces are rejected", () => {
  assert.equal(commitChoice(ctx("p1"), "strike", "ab".repeat(32)).opening.nonce.length, 64);
  assert.throws(() => commitChoice(ctx("p1"), "strike", "AB".repeat(32)), /Invalid fairness nonce/);
  assert.throws(() => commitChoice(ctx("p1"), "strike", "aa"), /Invalid fairness nonce/);
  assert.throws(() => canonicalChoice({ move: "strike", target: 1 }), /Invalid fairness choice/);
});

test("beginner commitments omit move_id so old clients still verify", () => {
  const opening = nonce(41);
  const encoded = encodeCommitment(ctx("p1"), canonicalChoice("strike"), opening);
  assert.equal(encoded.includes("move_id"), false);
  assert.equal(encoded, canonicalJson({
    alg: FAIRNESS_HASH,
    matchId: MATCH,
    move: "strike",
    nonce: opening,
    ruleset: RULESET_ID,
    scheme: FAIRNESS_SCHEME,
    seat: "p1",
    target: null,
    turn: 0,
  }));
  const committed = commitChoice(ctx("p1"), "strike", opening);
  assert.equal(committed.commitment, independentCommit(ctx("p1"), "strike", null, opening));
  const honest = verifyOpening(ctx("p1"), committed.commitment, { move: "strike", target: null, nonce: opening });
  assert.equal(honest.ok, true);
  if (!honest.ok) throw new Error("expected beginner opening");
  assert.equal(honest.value.move_id, undefined);
});

test("custom move_id binds Slam against Blast on the same Strike action", () => {
  const opening = nonce(42);
  const slam = commitChoice(ctx("p1"), { move: "strike", move_id: "preview.slam" }, opening);
  const blast = commitChoice(ctx("p1"), { move: "strike", move_id: "preview.blast" }, opening);
  assert.notEqual(slam.commitment, blast.commitment);
  assert.equal(slam.commitment, independentCommit(ctx("p1"), "strike", null, opening, "preview.slam"));
  assert.equal(blast.commitment, independentCommit(ctx("p1"), "strike", null, opening, "preview.blast"));
  assert.notEqual(slam.commitment, independentCommit(ctx("p1"), "strike", null, opening));
  const encoded = encodeCommitment(ctx("p1"), canonicalChoice({ move: "strike", move_id: "preview.slam" }), opening);
  assert.equal(encoded.includes("\"move_id\":\"preview.slam\""), true);
  const honest = verifyOpening(ctx("p1"), slam.commitment, slam.opening);
  assert.equal(honest.ok, true);
  const swapped = verifyOpening(ctx("p1"), slam.commitment, { ...slam.opening, move_id: "preview.blast" });
  assert.equal(swapped.ok, false);
  if (swapped.ok) throw new Error("expected Slam vs Blast mismatch");
  assert.equal(swapped.reason, "Commitment mismatch");
  const dropped = verifyOpening(ctx("p1"), slam.commitment, { move: "strike", target: null, nonce: opening });
  assert.equal(dropped.ok, false);
  const session = createTurnSession(MATCH, 0);
  const right = commitChoice(ctx("p2"), "guard", nonce(43));
  session.commit("p1", slam.commitment);
  session.commit("p2", right.commitment);
  session.reveal("p2", right.opening);
  const mismatch = session.reveal("p1", { move: "strike", target: null, move_id: "preview.blast", nonce: opening });
  assert.equal(mismatch.ok, false);
  if (mismatch.ok) throw new Error("expected live Slam vs Blast reject");
  assert.equal(mismatch.reason, "Commitment mismatch");
  assert.equal(session.publicView().phase, "rejected");
  assert.equal(viewContainsSecret(session.publicView(), opening), false);
});

test("honest custom openings keep move_id on the transcript", () => {
  const session = createTurnSession(MATCH, 0);
  const left = commitChoice(ctx("p1"), { move: "strike", move_id: "preview.slam" }, nonce(44));
  const right = commitChoice(ctx("p2"), { move: "strike", move_id: "preview.blast" }, nonce(45));
  assert.equal(session.commit("p1", left.commitment).ok, true);
  assert.equal(session.commit("p2", right.commitment).ok, true);
  assert.equal(session.reveal("p1", left.opening).ok, true);
  assert.equal(session.reveal("p2", right.opening).ok, true);
  const transcript = session.transcript();
  assert.equal(transcript.ok, true);
  if (!transcript.ok) throw new Error("expected transcript");
  assert.equal(transcript.value.p1.kind, "commit-reveal");
  if (transcript.value.p1.kind !== "commit-reveal" || transcript.value.p2.kind !== "commit-reveal") {
    throw new Error("expected openings");
  }
  assert.equal(transcript.value.p1.move_id, "preview.slam");
  assert.equal(transcript.value.p2.move_id, "preview.blast");
  const match: FairnessTranscript = {
    scheme: FAIRNESS_SCHEME,
    hash: FAIRNESS_HASH,
    matchId: MATCH,
    ruleset: RULESET_ID,
    turns: [transcript.value],
  };
  assert.equal(verifyTranscript(match).ok, true);
  const tampered = JSON.parse(JSON.stringify(match)) as FairnessTranscript;
  const seat = tampered.turns[0]!.p1;
  if (seat.kind !== "commit-reveal") throw new Error("expected opening");
  seat.move_id = "preview.blast";
  assert.equal(verifyTranscript(tampered).ok, false);
});

test("invalid or switch move_id values are rejected", () => {
  assert.throws(() => canonicalChoice({ move: "strike", move_id: "Preview.Slam" }), /Invalid fairness choice/);
  assert.throws(() => canonicalChoice({ move: "switch", move_id: "preview.slam" }), /Invalid fairness choice/);
  const committed = commitChoice(ctx("p1"), "strike", nonce(46));
  const bad = verifyOpening(ctx("p1"), committed.commitment, { move: "strike", target: null, move_id: "", nonce: nonce(46) });
  assert.equal(bad.ok, false);
});

test("honest KO send-in session reveals the committed switch", () => {
  const session = createSendInSession(MATCH, 1, { p1: true, p2: false });
  const left = commitChoice(ctx("p1", 1), { move: "switch", target: 2 }, nonce(51));
  assert.equal(session.commit("p1", left.commitment).ok, true);
  assert.equal(session.publicView().phase, "reveal");
  assert.equal(session.publicView().p1.move, undefined);
  assert.equal(viewContainsSecret(session.publicView(), left.opening.nonce), false);
  assert.equal(session.reveal("p1", left.opening).ok, true);
  const view = session.publicView();
  assert.equal(view.phase, "complete");
  assert.equal(view.p1.move, "switch");
  assert.equal(view.p1.target, 2);
  const transcript = session.transcript();
  assert.equal(transcript.ok, true);
  if (!transcript.ok) throw new Error("expected send-in transcript");
  assert.equal(transcript.value.p2.kind, "idle");
  const match: FairnessTranscript = {
    scheme: FAIRNESS_SCHEME,
    hash: FAIRNESS_HASH,
    matchId: MATCH,
    ruleset: RULESET_ID,
    turns: [],
    sendIns: [transcript.value],
  };
  assert.equal(verifyTranscript(match).ok, true);
});

test("KO send-in mismatch rejects without publishing the opening", () => {
  const session = createSendInSession(MATCH, 2, { p1: true, p2: true });
  const left = commitChoice(ctx("p1", 2), { move: "switch", target: 1 }, nonce(52));
  const right = commitChoice(ctx("p2", 2), { move: "switch", target: 2 }, nonce(53));
  assert.equal(session.commit("p1", left.commitment).ok, true);
  assert.equal(session.reveal("p1", left.opening).ok, false);
  assert.equal(session.commit("p2", right.commitment).ok, true);
  assert.equal(session.reveal("p1", left.opening).ok, true);
  const bad = session.reveal("p2", { move: "switch", target: 1, nonce: right.opening.nonce });
  assert.equal(bad.ok, false);
  if (bad.ok) throw new Error("expected mismatch");
  assert.equal(bad.reason, "Commitment mismatch");
  const view = session.publicView();
  assert.equal(view.phase, "rejected");
  assert.equal(view.p1.nonce, undefined);
  assert.equal(view.p2.move, undefined);
  assert.equal(viewContainsSecret(view, left.opening.nonce), false);
  assert.equal(viewContainsSecret(view, right.opening.nonce), false);
});

test("KO send-in timeout default is a public switch", () => {
  const session = createSendInSession(MATCH, 3, { p1: true, p2: false });
  assert.equal(session.timeoutDefault("p1", 1).ok, true);
  const view = session.publicView();
  assert.equal(view.phase, "complete");
  assert.equal(view.p1.defaulted, true);
  assert.equal(view.p1.move, "switch");
  assert.equal(view.p1.target, 1);
  assert.equal(view.p1.nonce, undefined);
});
