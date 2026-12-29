// E12 — channel guards, paid absorb-heal, and status-at-zero.
// Run from apps/gameserver: node --import tsx --test test-channel-guards.mts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
  guardCover, maxHpFor, previewResponses, refStat, resolveStrike, resolveTurn,
  sanitizeSide, snapshotSide,
  type BattleState, type Creature, type Element, type GuardType,
} from "./src/arcadeBattle.js";

function creature(name: string, element: Element = "TH", level = 5, guardType: GuardType = "physical"): Creature {
  const ref = refStat(level);
  return {
    name, element, level, hp: maxHpFor(level), maxHp: maxHpFor(level),
    atk: ref, def: ref, spAtk: ref, spDef: ref,
    talents: { hp: 4, atk: 4, def: 4, spAtk: 4, spDef: 4 },
    guardType, statusFamily: STATUS_FAMILY[element], statuses: [],
  };
}

const duel = (
  a: Element = "TH",
  b: Element = "AQ",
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

  const physicalHit = duel("TH", "AQ", { channelGuards: "strict" }, "physical");
  const specialHit = createBattle(
    11, "A", [{ ...creature("One", "TH"), atk: 14, spAtk: 16 }],
    "B", [creature("Two", "AQ", 5, "physical")], { channelGuards: "strict" },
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
  const b = duel("TH", "AQ", undefined, "special");
  const open = strike(b).damage;
  const guarded = strike(b, "guard").damage;
  assert.equal(strike(b).channel, "physical");
  assert.ok(guarded < open);
  assert.ok(guarded > 0 || strike(b, "guard").counter >= 0);
  assert.equal(strike(b, "guard").cover, SOFT_GUARD_COVER.mismatch);
});

test("statuses do not penetrate zero rounded damage unless the experiment switch is on", () => {
  const live = createBattle(
    11, "A", [creature("One", "TH")],
    "B", [{ ...creature("Two", "TH", 5, "special"), def: 40, spDef: 40 }],
  );
  const blocked = strike(live, "guard");
  assert.equal(Math.round(blocked.damage), 0);
  assert.equal(blocked.statusLand, false);
  resolveTurn(live, "strike", "guard");
  assert.deepEqual(activeOf(live, "p2").statuses, []);

  const through = createBattle(
    11, "A", [creature("One", "TH")],
    "B", [{ ...creature("Two", "TH", 5, "special"), def: 40, spDef: 40 }],
    { statusThroughZero: true },
  );
  const pierced = strike(through, "guard");
  assert.equal(Math.round(pierced.damage), 0);
  assert.equal(pierced.statusLand, true);
  resolveTurn(through, "strike", "guard");
  assert.equal(activeOf(through, "p2").statuses.some(status => status.kind === "poison"), true);

  const ward = createBattle(
    11, "A", [creature("One", "TH")],
    "B", [{ ...creature("Two", "TH", 5, "ward"), def: 40, spDef: 40 }],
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

  const paid = duel("TH", "AQ", { absorbHeal: true });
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

test("seat absorb-heal only restores the paying Guard and stays within prevention", () => {
  const unpaidRival = duel("TH", "AQ", { p1AbsorbHeal: true });
  const rival = activeOf(unpaidRival, "p2");
  rival.hp = rival.maxHp - 12;
  const rivalBefore = rival.hp;
  resolveTurn(unpaidRival, "strike", "guard");
  assert.ok(rival.hp <= rivalBefore);
  assert.equal(unpaidRival.rules.absorbHeal, false);
  assert.equal(unpaidRival.rules.p1AbsorbHeal, true);

  const paid = duel("TH", "AQ", { p1AbsorbHeal: true });
  const target = activeOf(paid, "p1");
  target.hp = target.maxHp - 12;
  const hpBefore = target.hp;
  const plan = resolveStrike(snapshotSide(paid.p2), paid.p1, "guard", snapshotSide(paid.p1), true, paid.rules);
  const open = resolveStrike(snapshotSide(paid.p2), paid.p1, "strike", snapshotSide(paid.p1), true, paid.rules);
  resolveTurn(paid, "guard", "strike");
  const cap = Math.floor(ONSHOT_CAP * target.maxHp);
  const unguardedDealt = Math.min(hpBefore, Math.round(open.damage), cap);
  const guardedDealt = Math.min(hpBefore, Math.round(plan.damage), cap);
  const prevention = Math.max(0, unguardedDealt - guardedDealt);
  const heal = target.hp - (hpBefore - guardedDealt);
  assert.ok(heal >= 0);
  assert.ok(heal <= prevention);
  assert.ok(target.hp <= target.maxHp);
});

test("expedition createBattle passes paid absorb-heal only behind the live switch", () => {
  assert.equal(EXPEDITION_ABSORB_HEAL_LIVE, false);
  const expedition = readFileSync(new URL("./src/expedition.ts", import.meta.url), "utf8");
  assert.match(expedition, /EXPEDITION_ABSORB_HEAL_LIVE/);
  assert.match(expedition, /p1AbsorbHeal/);
  assert.match(expedition, /p1AbsorbHeals/);
  assert.match(expedition, /paidLoadoutAbsorbHeal/);
  assert.match(expedition, /paidLoadoutAbsorbHeals/);
  const live = duel();
  assert.equal(live.rules.absorbHeal, false);
  assert.equal(live.rules.p1AbsorbHeal, undefined);
  assert.equal(live.rules.p2AbsorbHeal, undefined);
  assert.equal(live.rules.p1AbsorbHeals, undefined);
  assert.equal(live.rules.p2AbsorbHeals, undefined);
});

const pair = (rules?: Parameters<typeof createBattle>[5]) => createBattle(
  11, "A", [creature("Lead"), creature("Bench")], "B", [creature("Foe", "AQ")], rules,
);

test("slot absorb-heal follows the active companion after Switch and KO send-in", () => {
  const woundAndGuard = (battle: BattleState) => {
    const incoming = activeOf(battle, "p1");
    incoming.hp = Math.min(incoming.hp, incoming.maxHp - 12);
    const before = incoming.hp;
    resolveTurn(battle, "guard", "strike");
    return { before, after: incoming.hp };
  };

  const paidSwitch = pair({ p1AbsorbHeals: [false, true] });
  resolveTurn(paidSwitch, { move: "switch", target: 1 }, "strike");
  assert.equal(paidSwitch.p1.activeIndex, 1);
  const paidSwitchHp = woundAndGuard(paidSwitch);

  const unpaidSwitch = pair({ p1AbsorbHeals: [true, false] });
  resolveTurn(unpaidSwitch, { move: "switch", target: 1 }, "strike");
  const unpaidSwitchHp = woundAndGuard(unpaidSwitch);
  assert.ok(unpaidSwitchHp.after <= unpaidSwitchHp.before);
  assert.ok(paidSwitchHp.after > unpaidSwitchHp.after);

  const paidSendIn = pair({ p1AbsorbHeals: [false, true] });
  paidSendIn.p1.team[0]!.hp = 1;
  resolveTurn(paidSendIn, "setup", "strike");
  assert.equal(paidSendIn.p1.activeIndex, 1);
  const paidSendHp = woundAndGuard(paidSendIn);

  const unpaidSendIn = pair({ p1AbsorbHeals: [true, false] });
  unpaidSendIn.p1.team[0]!.hp = 1;
  resolveTurn(unpaidSendIn, "setup", "strike");
  const unpaidSendHp = woundAndGuard(unpaidSendIn);
  assert.ok(unpaidSendHp.after <= unpaidSendHp.before);
  assert.ok(paidSendHp.after > unpaidSendHp.after);
});

test("preview includes absorb-heal only when battle rules opt in", () => {
  const live = duel("TH", "AQ");
  activeOf(live, "p1").hp -= 10;
  const liveForecast = previewResponses(sanitizeSide(live.p1), sanitizeSide(live.p2), "guard")
    .find(row => row.response === "strike")!;
  const liveResolved = duel("TH", "AQ");
  activeOf(liveResolved, "p1").hp -= 10;
  resolveTurn(liveResolved, "guard", "strike");
  assert.equal(liveForecast.myHp, Math.max(0, Math.round(activeOf(liveResolved, "p1").hp)));

  const paid = duel("TH", "AQ", { p1AbsorbHeals: [true] });
  activeOf(paid, "p1").hp -= 10;
  const paidForecast = previewResponses(
    sanitizeSide(paid.p1), sanitizeSide(paid.p2), "guard", paid.rules,
  ).find(row => row.response === "strike")!;
  resolveTurn(paid, "guard", "strike");
  assert.equal(paidForecast.myHp, Math.max(0, Math.round(activeOf(paid, "p1").hp)));
  assert.ok(paidForecast.myHp >= liveForecast.myHp);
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
  const b = duel("TH", "AQ", { channelGuards: "strict" }, "ward");
  for (const type of ["physical", "special", "ward"] as const) {
    activeOf(b, "p2").guardType = type;
    const open = strike(b).damage;
    const guarded = strike(b, "guard").damage;
    assert.ok(guarded <= open);
  }
});
