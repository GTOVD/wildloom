// WP4 §Step 2 — save v2: per-companion loadoutV3 + v1→v2 migration
// (each companion's E11 book entry → pillars by kind, cap 4, dedupe,
// leftovers dropped; illegal stored fields dropped defensively).
import test from "node:test";
import assert from "node:assert/strict";
import { companionLoadoutKey } from "@wildloom/protocol";
import { migrate, validate, SAVE_VERSION } from "./src/save.js";

const base = {
  name: "Fern",
  level: 5,
  xp: 0,
  team: [{ seed: 11, element: "TH" as const }],
  visited: [] as string[],
  seen: ["TH" as const],
};

const KEY = companionLoadoutKey({ seed: 11, element: "TH" });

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

const book = (moves: unknown[]) => ({
  [KEY]: { schema: "expedition-loadout-1", preset: "balanced", moves },
});

test("SAVE_VERSION is 2", () => {
  assert.equal(SAVE_VERSION, 2);
});

test("v1 save migrates: each companion's E11 moves map into pillars by kind", () => {
  const migrated = migrate({
    ...base,
    version: 1,
    loadouts: book([move("mv_a", "physical"), move("mv_b", "guard"), move("mv_c", "status")]),
  });
  assert.equal(migrated.version, 2);
  assert.deepEqual(migrated.team[0]!.loadoutV3, {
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
  const migrated = migrate({ ...base, version: 1, loadouts: book(moves) });
  assert.deepEqual(migrated.team[0]!.loadoutV3, {
    strike: ["p1", "p2", "p3", "p4"],
    guard: ["g1"],
    status: ["s1"],
  });
});

test("v1 save with no usable moves → no loadoutV3 (beginner applies)", () => {
  const migrated = migrate({ ...base, version: 1, loadouts: {} });
  assert.equal(migrated.team[0]!.loadoutV3, undefined);
  const migrated2 = migrate({ ...base, version: 1, loadouts: book([]) });
  assert.equal(migrated2.team[0]!.loadoutV3, undefined);
});

test("multi-companion: each derives from its own book entry only", () => {
  const team = [
    { seed: 11, element: "TH" as const },
    { seed: 22, element: "FL" as const },
  ];
  const key2 = companionLoadoutKey({ seed: 22, element: "FL" });
  const migrated = migrate({
    ...base,
    version: 1,
    team,
    loadouts: {
      [KEY]: { schema: "expedition-loadout-1", preset: "balanced", moves: [move("a1", "guard")] },
      [key2]: { schema: "expedition-loadout-1", preset: "balanced", moves: [move("b1", "status")] },
    },
  });
  assert.deepEqual(migrated.team[0]!.loadoutV3, { strike: [], guard: ["a1"], status: [] });
  assert.deepEqual(migrated.team[1]!.loadoutV3, { strike: [], guard: [], status: ["b1"] });
});

test("unversioned save becomes v2 and derives loadoutV3 per companion", () => {
  const migrated = migrate({
    ...base,
    loadouts: book([move("u1", "guard")]),
  });
  assert.equal(migrated.version, 2);
  assert.deepEqual(migrated.team[0]!.loadoutV3, { strike: [], guard: ["u1"], status: [] });
});

test("v2 save round-trips with loadoutV3 intact and detached", () => {
  const loadoutV3 = { strike: ["a", "b"], guard: ["g"], status: [] };
  const validated = validate({ ...base, version: 2, team: [{ seed: 11, element: "TH", loadoutV3 }] });
  assert.deepEqual(validated.team[0]!.loadoutV3, loadoutV3);
  loadoutV3.strike.push("c");
  assert.equal(validated.team[0]!.loadoutV3!.strike.length, 2);
});

test("illegal stored loadoutV3 is dropped defensively (old saves never hard-fail)", () => {
  const overCap = validate({
    ...base, version: 2,
    team: [{ seed: 11, element: "TH", loadoutV3: { strike: ["1", "2", "3", "4", "5"], guard: [], status: [] } }],
  });
  assert.equal(overCap.team[0]!.loadoutV3, undefined);
  const dupes = validate({
    ...base, version: 2,
    team: [{ seed: 11, element: "TH", loadoutV3: { strike: ["a", "a"], guard: [], status: [] } }],
  });
  assert.equal(dupes.team[0]!.loadoutV3, undefined);
});

test("future version still rejected", () => {
  assert.throws(() => migrate({ ...base, version: 3 }), /Unsupported expedition save version/);
});