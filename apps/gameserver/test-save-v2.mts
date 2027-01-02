// WP4 §Step 2 — save v2: loadoutV3 field + v1→v2 migration (E11 book →
// pillars by kind, cap 4, cross-pillar dedupe, leftovers dropped).
import test from "node:test";
import assert from "node:assert/strict";
import { migrate, validate, SAVE_VERSION } from "./src/save.js";

const base = {
  name: "Fern",
  level: 5,
  xp: 0,
  team: [{ seed: 11, element: "TH" as const }],
  visited: [] as string[],
  seen: ["TH" as const],
};

const move = (id: string, kind: string) => ({
  schema: "expedition-move-1",
  move_id: id,
  template_id: "slam",
  frame_id: "slam",
  kind,
  display_title: id,
  kinetic_share: 0.5,
  strike_modalities: { concussive: 1 / 3, piercing: 1 / 3, slashing: 1 / 3 },
  delivery_modalities: { concussive: 1 / 3, piercing: 1 / 3, slashing: 1 / 3 },
  element: "TH",
});

test("SAVE_VERSION is 2", () => {
  assert.equal(SAVE_VERSION, 2);
});

test("v1 save migrates: E11 moves map into pillars by kind", () => {
  const v1 = {
    ...base,
    version: 1,
    loadouts: {
      slot0: {
        schema: "expedition-loadout-1",
        preset: "balanced",
        moves: [move("mv_a", "physical"), move("mv_b", "guard"), move("mv_c", "status")],
      },
    },
  };
  const migrated = migrate(v1);
  assert.equal(migrated.version, 2);
  assert.deepEqual(migrated.loadoutV3, {
    strike: ["mv_a"],
    guard: ["mv_b"],
    status: ["mv_c"],
  });
});

test("v1 migration: pulse counts as strike, cap 4 per pillar, dedupe, leftovers dropped", () => {
  const moves = [
    move("p1", "pulse"), move("p2", "physical"), move("p3", "pulse"), move("p4", "physical"),
    move("p5", "pulse"), // 5th strike-kind → dropped (cap 4)
    move("p1", "physical"), // duplicate id → dropped
    move("g1", "guard"), move("s1", "status"),
  ];
  const migrated = migrate({
    ...base,
    version: 1,
    loadouts: { slot0: { schema: "expedition-loadout-1", preset: "balanced", moves } },
  });
  assert.deepEqual(migrated.loadoutV3, {
    strike: ["p1", "p2", "p3", "p4"],
    guard: ["g1"],
    status: ["s1"],
  });
});

test("v1 save with no usable moves → no loadoutV3", () => {
  const migrated = migrate({ ...base, version: 1, loadouts: {} });
  assert.equal(migrated.loadoutV3, undefined);
});

test("unversioned save becomes v2 and derives loadoutV3", () => {
  const migrated = migrate({
    ...base,
    loadouts: { slot0: { schema: "expedition-loadout-1", preset: "balanced", moves: [move("u1", "guard")] } },
  });
  assert.equal(migrated.version, 2);
  assert.deepEqual(migrated.loadoutV3, { strike: [], guard: ["u1"], status: [] });
});

test("v2 save round-trips with loadoutV3 intact", () => {
  const v2 = {
    ...base,
    version: 2,
    loadouts: {},
    loadoutV3: { strike: ["a", "b"], guard: ["g"], status: [] },
  };
  const validated = validate(v2);
  assert.deepEqual(validated.loadoutV3, { strike: ["a", "b"], guard: ["g"], status: [] });
  // detached copies — mutating the input must not touch the save
  (v2.loadoutV3.strike as string[]).push("c");
  assert.equal(validated.loadoutV3!.strike.length, 2);
});

test("illegal loadoutV3 rejected: over-cap and duplicates", () => {
  assert.throws(() =>
    validate({ ...base, version: 2, loadouts: {}, loadoutV3: { strike: ["1", "2", "3", "4", "5"], guard: [], status: [] } }),
  );
  assert.throws(() =>
    validate({ ...base, version: 2, loadouts: {}, loadoutV3: { strike: ["a", "a"], guard: [], status: [] } }),
  );
  assert.throws(() =>
    // cross-pillar duplicate
    validate({ ...base, version: 2, loadouts: {}, loadoutV3: { strike: ["a"], guard: [], status: ["a"] } }),
  );
  assert.throws(() =>
    validate({ ...base, version: 2, loadouts: {}, loadoutV3: { strike: [], guard: "nope" as never, status: [] } }),
  );
});

test("future version still rejected", () => {
  assert.throws(() => migrate({ ...base, version: 3 }), /Unsupported expedition save version/);
});