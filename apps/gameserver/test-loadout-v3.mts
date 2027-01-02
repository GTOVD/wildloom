// WP4 §Step 3 — applyLoadoutV3Edit validation rules (host-side, pure).
import test from "node:test";
import assert from "node:assert/strict";
import { applyLoadoutV3Edit, LoadoutV3Error } from "./src/loadoutV3.js";
import type { PointBuyInput } from "@wildloom/combat";

const owned = new Set(["m1", "m2", "m3", "m4", "m5", "m6", "m7", "m8", "m9", "m10", "m11", "m12"]);
const opts = { owned };

test("equip 4/4/4 across pillars", () => {
  let l = applyLoadoutV3Edit(undefined, "strike", 0, "m1", opts);
  for (let i = 1; i < 4; i++) l = applyLoadoutV3Edit(l, "strike", i, `m${i + 1}`, opts);
  for (let i = 0; i < 4; i++) l = applyLoadoutV3Edit(l, "guard", i, `m${5 + i}`, opts);
  l = applyLoadoutV3Edit(l, "status", 0, "m9", opts);
  assert.deepEqual(l, {
    strike: ["m1", "m2", "m3", "m4"],
    guard: ["m5", "m6", "m7", "m8"],
    status: ["m9"],
  });
});

test("over-cap (5th in a pillar) rejected", () => {
  let l = { strike: [] as string[], guard: [] as string[], status: [] as string[] };
  for (const id of ["m1", "m2", "m3", "m4"]) l = applyLoadoutV3Edit(l, "strike", l.strike.length, id, opts);
  assert.throws(() => applyLoadoutV3Edit(l, "strike", 4, "m5", opts), LoadoutV3Error);
});

test("duplicates rejected: same pillar and cross-pillar", () => {
  let l = applyLoadoutV3Edit(undefined, "strike", 0, "m1", opts);
  assert.throws(() => applyLoadoutV3Edit(l, "strike", 1, "m1", opts), /already equipped in this pillar/);
  assert.throws(() => applyLoadoutV3Edit(l, "guard", 0, "m1", opts), /already equipped in another pillar/);
});

test("unowned move rejected", () => {
  assert.throws(() => applyLoadoutV3Edit(undefined, "strike", 0, "not_mine", opts), /do not own/);
});

test("slot bounds + unknown pillar + empty id rejected", () => {
  assert.throws(() => applyLoadoutV3Edit(undefined, "strike", 4, "m1", opts), /slot must be 0-3/);
  assert.throws(() => applyLoadoutV3Edit(undefined, "strike", -1, "m1", opts), /slot must be 0-3/);
  assert.throws(() => applyLoadoutV3Edit(undefined, "nope" as never, 0, "m1", opts), /Unknown pillar/);
  assert.throws(() => applyLoadoutV3Edit(undefined, "strike", 0, "", opts), /non-empty string/);
});

test("unequip shrinks the pillar; empty-slot unequip rejected", () => {
  let l = applyLoadoutV3Edit(undefined, "strike", 0, "m1", opts);
  l = applyLoadoutV3Edit(l, "strike", 1, "m2", opts);
  const after = applyLoadoutV3Edit(l, "strike", 0, null, opts);
  assert.deepEqual(after.strike, ["m2"]);
  assert.throws(() => applyLoadoutV3Edit(after, "strike", 3, null, opts), /Nothing to unequip/);
});

test("budget cap: over-cap point_buy carrier rejected, carrier-less move skips pricing", () => {
  const over: PointBuyInput = {
    stress_per_turn: 500, curve: "decay", kinetic_share: 0.5,
    omega: { concussive: 1 / 3, piercing: 1 / 3, slashing: 1 / 3 },
  };
  const carriers = new Map([["m1", over]]);
  assert.throws(
    () => applyLoadoutV3Edit(undefined, "strike", 0, "m1", { owned, carriers }),
    /over the .*-point cap|illegal/,
  );
  // carrier-less: no price check, equips fine
  const l = applyLoadoutV3Edit(undefined, "strike", 0, "m2", { owned, carriers });
  assert.deepEqual(l.strike, ["m2"]);
});