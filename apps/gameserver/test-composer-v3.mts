// WP3 §Step 5 — host composer validation: V3 specs are priced by the
// registry calculator (clear rejections), legacy drafts keep the clamp path.
import test from "node:test";
import assert from "node:assert/strict";
import { acceptComposedMove } from "./src/composer.js";
import type { Identity } from "./src/ecology.js";
import type { MoveInstance } from "@wildloom/types";

const identity = {
  seed: 1,
  element: "SO",
  speciesId: "003",
  stage: 1,
  generation: 1,
  passives: [],
  composed: [],
} as unknown as Identity;

const legalSpec = {
  stress_per_turn: 40,
  curve: "decay",
  kinetic_share: 0.5,
  omega: { concussive: 1 / 3, piercing: 1 / 3, slashing: 1 / 3 },
  pierce: 0.2,
  statuses: [{ status_id: "seared", tier: 2 }],
};

const baseDraft = { frame_id: "slam" };

test("valid V3 spec: accepted, composer carrier attached, payloads derived", () => {
  const moves = acceptComposedMove(identity, 0, { ...baseDraft, point_buy: legalSpec });
  const move = moves[0]!;
  assert.ok(move.composer, "composer carrier must be attached");
  assert.deepEqual(move.composer!.point_buy, legalSpec);
  // seared tier 2 → potency 0.5 midpoint, registry duration
  const payload = move.status_payloads.find((p) => p.status_id === "seared");
  assert.ok(payload);
  assert.equal(payload!.potency, 0.5);
  assert.equal(payload!.proc_chance, 1);
});

test("over-budget spec rejected with clear calculator errors", () => {
  const over = { ...legalSpec, stress_per_turn: 500 };
  assert.throws(
    () => acceptComposedMove(identity, 0, { ...baseDraft, point_buy: over }),
    /Composed move rejected: .*over the .* cap/,
  );
});

test("illegal status_id rejected (registry validation)", () => {
  const bad = { ...legalSpec, statuses: [{ status_id: "not_a_status", tier: 1 }] };
  assert.throws(
    () => acceptComposedMove(identity, 0, { ...baseDraft, point_buy: bad }),
    /Composed move rejected/,
  );
});

test("flat V3 draft (stress_per_turn at root) validates + attaches too", () => {
  const moves = acceptComposedMove(identity, 0, { ...baseDraft, ...legalSpec });
  assert.ok(moves[0]!.composer);
  assert.equal(moves[0]!.composer!.point_buy.stress_per_turn, 40);
});

test("legacy draft (no spec fields) unchanged: clamped, no composer", () => {
  const moves = acceptComposedMove(identity, 0, { ...baseDraft, kinetic_share: 0.9, base_power: 50 });
  const move = moves[0]!;
  assert.equal(move.composer, undefined);
  assert.deepEqual(move.status_payloads, []);
  assert.equal(move.kinetic_share, 0.9);
});

test("kernel-carrying spec round-trips back to a build via moveInstanceToBuild", () => {
  const withKernel = {
    ...legalSpec,
    kernel: { amplitude: 40, gamma: 0.4, duration: 2 },
  };
  const moves = acceptComposedMove(identity, 0, { ...baseDraft, point_buy: withKernel });
  const move = moves[0] as MoveInstance;
  // dynamic import avoids a top-level cycle in the test module graph
  return import("./src/composer.js").then(() =>
    import("@wildloom/combat").then((combat) => {
      const back = combat.moveInstanceToBuild(move);
      assert.deepEqual(back, withKernel);
    }),
  );
});