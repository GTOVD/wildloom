// E12 — channel guards, paid absorb-heal, and status-at-zero.
// Run from apps/gameserver: node --import tsx --test test-channel-guards.mts
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  EXPEDITION_ABSORB_HEAL_LIVE,
  GUARD_BRACE_TEMPLATE,
  PHYSICAL_SLAM_TEMPLATE,
  PRICE_ABSORB_HEAL,
  ExpeditionLoadoutError,
  acceptLoadoutIntent,
  parseStoredLoadout,
  priceAbsorbHealAddon,
  priceExpeditionMove,
  viewLoadout,
} from "@wildloom/protocol";
import {
  LIVE_ABSORB_HEAL, LIVE_CHANNEL_GUARDS, LIVE_STATUS_THROUGH_ZERO, ONSHOT_CAP,
  SOFT_GUARD_COVER, STATUS_FAMILY, STRICT_GUARD_COVER, activeOf, createBattle,
  guardCover, maxHpFor, refStat, resolveStrike, resolveTurn, snapshotSide,
  type BattleState, type Creature, type Element, type GuardType,
} from "./src/arcadeBattle.js";

function creature(name: string, element: Element = "Ember", level = 5, guardType: GuardType = "physical"): Creature {
  const ref = refStat(level);
  return {
    name, element, level, hp: maxHpFor(level), maxHp: maxHpFor(level),
    atk: ref, def: ref, spAtk: ref, spDef: ref,
    talents: { hp: 4, atk: 4, def: 4, spAtk: 4, spDef: 4 },
    guardType, statusFamily: STATUS_FAMILY[element], statuses: [],
  };
}

const duel = (
  a: Element = "Ember",
  b: Element = "Tide",
  rules?: Parameters<typeof createBattle>[5],
  guardType: GuardType = "physical",
) => createBattle(11, "A", [creature("One", a, 5, "physical")], "B", [creature("Two", b, 5, guardType)], rules);

const strike = (b: BattleState, action: "strike" | "guard" = "strike") =>
  resolveStrike(snapshotSide(b.p1), b.p2, action, snapshotSide(b.p2), true, b.rules);

const slam = (id: string) => ({
  move_id: id,
  template_id: PHYSICAL_SLAM_TEMPLATE.template_id,
  display_title: "Slam",
  base_power: 55,
  accuracy: 90,
  pierce: 0.1,
  guard_value: 0,
});
const brace = (id: string) => ({
  move_id: id,
  template_id: GUARD_BRACE_TEMPLATE.template_id,
  display_title: "Brace",
  base_power: 0,
  accuracy: 100,
  pierce: 0,
  guard_value: 38,
});

test("live defaults stay on soft cover, no absorb-heal, and no status through zero", () => {
  const b = duel();
  assert.equal(LIVE_CHANNEL_GUARDS, "soft");
  assert.equal(LIVE_ABSORB_HEAL, false);
  assert.equal(LIVE_STATUS_THROUGH_ZERO, false);
  assert.equal(b.rules.channelGuards, "soft");
  assert.equal(b.rules.absorbHeal, false);
  assert.equal(b.rules.statusThroughZero, false);
  assert.equal(guardCover("physical", true), SOFT_GUARD_COVER.match);
  assert.equal(guardCover("physical", false), SOFT_GUARD_COVER.mismatch);
  assert.equal(guardCover("special", false), SOFT_GUARD_COVER.match);
  assert.equal(guardCover("special", true), SOFT_GUARD_COVER.mismatch);
  assert.equal(guardCover("ward", true), SOFT_GUARD_COVER.ward);
  assert.equal(guardCover("ward", false), SOFT_GUARD_COVER.ward);
});

test("strict channels: physical covers physical, special covers elemental, ward covers both", () => {
  assert.equal(guardCover("physical", true, "strict"), STRICT_GUARD_COVER.match);
  assert.equal(guardCover("physical", false, "strict"), STRICT_GUARD_COVER.mismatch);
  assert.equal(guardCover("special", false, "strict"), STRICT_GUARD_COVER.match);
  assert.equal(guardCover("special", true, "strict"), STRICT_GUARD_COVER.mismatch);
  assert.equal(guardCover("ward", true, "strict"), STRICT_GUARD_COVER.ward);
  assert.equal(guardCover("ward", false, "strict"), STRICT_GUARD_COVER.ward);

  const physicalHit = duel("Ember", "Tide", { channelGuards: "strict" }, "physical");
  const specialHit = createBattle(
    11, "A", [{ ...creature("One", "Ember"), atk: 14, spAtk: 16 }],
    "B", [creature("Two", "Tide", 5, "physical")], { channelGuards: "strict" },
  );
  const openPhysical = strike(physicalHit).damage;
  const matched = strike(physicalHit, "guard").damage;
  activeOf(physicalHit, "p2").guardType = "special";
  const mismatched = strike(physicalHit, "guard").damage;
  activeOf(physicalHit, "p2").guardType = "ward";
  const warded = strike(physicalHit, "guard").damage;
  assert.ok(matched < mismatched);
  assert.equal(mismatched, openPhysical);
  assert.ok(warded <= openPhysical);
  assert.ok(warded >= matched);
  assert.equal(strike(physicalHit, "guard").cover, STRICT_GUARD_COVER.ward);

  const openSpecial = strike(specialHit).damage;
  const specialMismatch = strike(specialHit, "guard").damage;
  assert.equal(strike(specialHit).channel, "elemental");
  assert.equal(specialMismatch, openSpecial);
  activeOf(specialHit, "p2").guardType = "special";
  assert.ok(strike(specialHit, "guard").damage < openSpecial);
});

test("soft cover still gives partial off-channel brace", () => {
  const b = duel("Ember", "Tide", undefined, "special");
  const open = strike(b).damage;
  const guarded = strike(b, "guard").damage;
  assert.equal(strike(b).channel, "physical");
  assert.ok(guarded < open);
  assert.ok(guarded > 0 || strike(b, "guard").counter >= 0);
  assert.equal(strike(b, "guard").cover, SOFT_GUARD_COVER.mismatch);
});

test("statuses do not penetrate zero rounded damage unless the experiment switch is on", () => {
  const live = createBattle(
    11, "A", [creature("One", "Ember")],
    "B", [{ ...creature("Two", "Ember", 5, "special"), def: 40, spDef: 40 }],
  );
  const blocked = strike(live, "guard");
  assert.equal(Math.round(blocked.damage), 0);
  assert.equal(blocked.statusLand, false);
  resolveTurn(live, "strike", "guard");
  assert.deepEqual(activeOf(live, "p2").statuses, []);

  const through = createBattle(
    11, "A", [creature("One", "Ember")],
    "B", [{ ...creature("Two", "Ember", 5, "special"), def: 40, spDef: 40 }],
    { statusThroughZero: true },
  );
  const pierced = strike(through, "guard");
  assert.equal(Math.round(pierced.damage), 0);
  assert.equal(pierced.statusLand, true);
  resolveTurn(through, "strike", "guard");
  assert.equal(activeOf(through, "p2").statuses.some(status => status.kind === "poison"), true);

  const ward = createBattle(
    11, "A", [creature("One", "Ember")],
    "B", [{ ...creature("Two", "Ember", 5, "ward"), def: 40, spDef: 40 }],
    { statusThroughZero: true },
  );
  assert.equal(strike(ward, "guard").statusLand, false);
});

test("default Guard never heals; paid absorb-heal never exceeds actual prevention", () => {
  const live = duel();
  const defender = activeOf(live, "p2");
  defender.hp = defender.maxHp - 8;
  const before = defender.hp;
  resolveTurn(live, "strike", "guard");
  assert.ok(defender.hp <= before);

  const paid = duel("Ember", "Tide", { absorbHeal: true });
  const target = activeOf(paid, "p2");
  target.hp = target.maxHp - 12;
  const hpBefore = target.hp;
  const plan = strike(paid, "guard");
  const open = strike(paid);
  resolveTurn(paid, "strike", "guard");
  const cap = Math.floor(ONSHOT_CAP * target.maxHp);
  const unguardedDealt = Math.min(hpBefore, Math.round(open.damage), cap);
  const guardedDealt = Math.min(hpBefore, Math.round(plan.damage), cap);
  const prevention = Math.max(0, unguardedDealt - guardedDealt);
  const heal = target.hp - (hpBefore - guardedDealt);
  assert.ok(heal >= 0);
  assert.ok(heal <= prevention);
  assert.ok(target.hp <= target.maxHp);
  assert.ok(paid.p2.team[0]!.hp <= target.maxHp);
});

test("absorb-heal is a paid loadout option and stays off live", () => {
  assert.equal(EXPEDITION_ABSORB_HEAL_LIVE, false);
  assert.equal(priceAbsorbHealAddon().cost, PRICE_ABSORB_HEAL);
  assert.equal(priceAbsorbHealAddon().live, false);

  const unpaid = parseStoredLoadout({
    preset: "custom",
    moves: [slam("e12.slam"), brace("e12.brace")],
  });
  assert.equal(unpaid.absorbHeal, undefined);
  const unpaidView = viewLoadout(unpaid);
  assert.equal(unpaidView.absorbHeal, false);
  assert.equal(unpaidView.absorbHealLive, false);
  const moveTotal = priceExpeditionMove(unpaid.moves[0]!).total + priceExpeditionMove(unpaid.moves[1]!).total;
  assert.equal(unpaidView.total, Math.ceil(moveTotal * 100 - 1e-9) / 100);

  const paid = acceptLoadoutIntent({
    preset: "custom",
    moves: [slam("e12.slam"), brace("e12.brace")],
    absorbHeal: true,
    total: 1,
  });
  assert.equal(paid.absorbHeal, true);
  const paidView = viewLoadout(paid);
  assert.equal(paidView.absorbHeal, true);
  assert.equal(paidView.absorbHealCost, PRICE_ABSORB_HEAL);
  assert.equal(paidView.total, Math.ceil((unpaidView.total + PRICE_ABSORB_HEAL) * 100 - 1e-9) / 100);

  assert.throws(
    () => parseStoredLoadout({ preset: "beginner", absorbHeal: true }),
    (err: unknown) => err instanceof ExpeditionLoadoutError && /beginner/.test(err.message),
  );
  assert.throws(
    () => parseStoredLoadout({
      preset: "custom",
      moves: [slam("e12.slam.a"), slam("e12.slam.b")],
      absorbHeal: true,
    }),
    (err: unknown) => err instanceof ExpeditionLoadoutError && /Guard/.test(err.message),
  );
});

test("strict Guard never amplifies damage", () => {
  const b = duel("Ember", "Tide", { channelGuards: "strict" }, "ward");
  for (const type of ["physical", "special", "ward"] as const) {
    activeOf(b, "p2").guardType = type;
    const open = strike(b).damage;
    const guarded = strike(b, "guard").damage;
    assert.ok(guarded <= open);
  }
});
