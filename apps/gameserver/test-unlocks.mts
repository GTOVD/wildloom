// E15 — earned unlock ledger. Marks come from play, never from real money.
// Run from apps/gameserver: node --import tsx --test test-unlocks.mts
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import {
  EXPEDITION_PRICE_RULES, GUARD_BRACE_TEMPLATE, PHYSICAL_SLAM_TEMPLATE,
  companionLoadoutKey, getExpeditionMoveTemplate, parseStoredLoadout,
  type ExpeditionEvent, type Intent,
} from "@wildloom/protocol";
import { guestDigest, guestSavePath } from "./src/account.js";
import { createExpedition } from "./src/expedition.js";
import { inspect, materialize, type Identity } from "./src/ecology.js";
import { migrate, serialize } from "./src/save.js";
import {
  allocate, axisCap, defaultTrained, defaultUnit, unitLegal, type AxisPoints,
} from "./src/training.js";
import {
  MARKS_PER_WILD_WIN, PRICE_REVISION_REFUND, REAL_MONEY_POWER, RESPEC_COST,
  SIDEGRADE_UNLOCK_COST, applyPriceRevision, buyCosmetic, emptyUnlocks,
  grantCosmetic, grantMarks, grantWildWin, readUnlocks, recordRespec,
  recruitCosmetic, respecTraining, unlockSidegrade,
} from "./src/unlocks.js";

class Client extends EventEmitter {
  readyState = 1;
  bufferedAmount = 0;
  events: ExpeditionEvent[] = [];
  send(text: string) { this.events.push(JSON.parse(text)); }
  close() { this.readyState = 3; this.emit("close"); }
  request(intent: Intent) { this.emit("message", Buffer.from(JSON.stringify(intent))); }
  last<T extends ExpeditionEvent["t"]>(t: T) {
    const event = this.events.findLast(e => e.t === t);
    assert.ok(event, `expected ${t}`);
    return event as Extract<ExpeditionEvent, { t: T }>;
  }
}

function fixture(t: TestContext, extra: { write?: (file: string, data: string) => void } = {}) {
  const directory = mkdtempSync(join(tmpdir(), "wildloom-unlocks-"));
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 100_000 });
  const world = createExpedition({ directory, seed: "willow-reach", battleSeed: () => 42, write: extra.write });
  t.after(() => { world.stop(); rmSync(directory, { recursive: true, force: true }); });
  function connect(key: string) {
    const c = new Client();
    world.connect(c);
    c.request({ t: "enter", key: key.repeat(64) });
    return c;
  }
  function tick(n = 1) {
    for (let i = 0; i < n; i++) t.mock.timers.tick(50);
  }
  return { directory, connect, tick };
}

const identity = (seed: number, element: Identity["element"] = "Ember"): Identity =>
  ({ seed, element, generation: 1 });

function slam(id: string) {
  const draft = getExpeditionMoveTemplate(PHYSICAL_SLAM_TEMPLATE.template_id);
  draft.move_id = id;
  return draft;
}
function brace(id: string) {
  const draft = getExpeditionMoveTemplate(GUARD_BRACE_TEMPLATE.template_id);
  draft.move_id = id;
  return draft;
}

function winWild(client: Client) {
  client.request({ t: "meet", id: "-24:56" });
  let duel = client.last("duel").duel;
  for (let n = 0; !duel.result && n < 40; n++) {
    if (duel.replacing) {
      const active = duel.mine.findIndex(unit => unit.active);
      let target = -1;
      for (let i = 1; i < duel.mine.length; i++) {
        const idx = (active + i) % duel.mine.length;
        if (duel.mine[idx]!.hp > 0) { target = idx; break; }
      }
      client.request({ t: "act", id: duel.id, turn: duel.turn, move: "switch", ...(target >= 0 ? { target } : {}) });
    } else {
      client.request({ t: "act", id: duel.id, turn: duel.turn, move: n % 2 ? "setup" : "strike" });
    }
    duel = client.last("duel").duel;
  }
  return duel;
}

test("ledger grants marks once, rejects real-money kinds and never adds combat power", () => {
  assert.equal(REAL_MONEY_POWER, false);
  let ledger = emptyUnlocks();
  ledger = grantMarks(ledger, "grant:wild:one", MARKS_PER_WILD_WIN);
  ledger = grantMarks(ledger, "grant:wild:one", MARKS_PER_WILD_WIN);
  assert.equal(ledger.marks, MARKS_PER_WILD_WIN);
  assert.equal(ledger.txs.length, 1);
  assert.equal(readUnlocks({
    ...ledger,
    txs: [...ledger.txs, { id: "iap:1", kind: "purchase", marks: 100 }],
  }), null);
  assert.equal(readUnlocks({ ...ledger, marks: 99 }), null);
  const before = materialize(identity(11), 5);
  ledger = grantCosmetic(ledger, "reward:starter:11", "cosmetic.starter.ribbon");
  const after = materialize(identity(11), 5);
  assert.deepEqual(
    { hp: after.maxHp, atk: after.atk, def: after.def, spAtk: after.spAtk, spDef: after.spDef },
    { hp: before.maxHp, atk: before.atk, def: before.def, spAtk: before.spAtk, spDef: before.spDef },
  );
  assert.deepEqual(inspect(identity(11), 5).atk, before.atk);
});

test("cosmetic rewards, paid cosmetics and sidegrade unlocks spend earned marks only", () => {
  let ledger = grantMarks(emptyUnlocks(), "grant:seed", 12);
  ledger = grantCosmetic(ledger, "reward:recruit:7:Ember", recruitCosmetic("Ember"));
  assert.equal(ledger.cosmetics.includes("cosmetic.recruit.ember"), true);
  assert.equal(ledger.marks, 12);
  ledger = buyCosmetic(ledger, "cosmetic.journal.seal");
  assert.equal(ledger.marks, 8);
  ledger = unlockSidegrade(ledger, "ember.kindling");
  assert.equal(ledger.marks, 0);
  assert.equal(ledger.sidegrades.includes("ember.kindling"), true);
  assert.throws(() => unlockSidegrade(ledger, "ember.flare"), /Not enough marks/);
  assert.throws(() => unlockSidegrade(grantMarks(emptyUnlocks(), "g", 8), "not.a.trait"), /Unknown sidegrade/);
  assert.throws(() => buyCosmetic(ledger, "cosmetic.starter.ribbon"), /Unknown cosmetic/);
  assert.equal(SIDEGRADE_UNLOCK_COST, 8);
});

test("first respec is free, later respecs spend marks and keep training conservation", () => {
  const unitIdentity = identity(11);
  const level = 20;
  let training = { level, revision: 0, units: [defaultUnit(unitIdentity, level)] };
  const cap = axisCap(level);
  const capSpend: AxisPoints = { hp: cap, atk: cap, def: 0, spAtk: 0, spDef: 0 };
  training.units[0] = allocate(training.units[0]!, capSpend, 0, level);
  let ledger = emptyUnlocks();
  const first = respecTraining(ledger, training, unitIdentity, level);
  assert.equal(first.unlocks.marks, 0);
  assert.equal(first.unlocks.respecs, 1);
  assert.deepEqual(first.training.units[0]!.trained, defaultTrained(level));
  assert.equal(unitLegal(first.training.units[0]!, level), true);
  ledger = grantMarks(first.unlocks, "grant:respec", RESPEC_COST);
  training = first.training;
  training.units[0] = allocate(training.units[0]!, capSpend, 0, level);
  const second = respecTraining(ledger, training, unitIdentity, level);
  assert.equal(second.unlocks.marks, 0);
  assert.equal(second.unlocks.respecs, 2);
  assert.throws(() => recordRespec(second.unlocks, unitIdentity), /Not enough marks/);
});

test("price revision invalidates over-budget builds and refunds once", () => {
  const team = [identity(11)];
  const key = companionLoadoutKey(team[0]!);
  const legal = parseStoredLoadout({
    preset: "custom",
    moves: [slam("unlock.slam.a"), brace("unlock.brace.a")],
  });
  const kept = applyPriceRevision(
    { ...emptyUnlocks(), priceRules: "expedition.move.price.v0" },
    { [key]: legal },
    team,
  );
  assert.equal(kept.ledger.priceRules, EXPEDITION_PRICE_RULES);
  assert.equal(kept.loadouts[key]?.preset, "custom");
  assert.equal(kept.ledger.marks, 0);

  const broken = applyPriceRevision(
    { ...emptyUnlocks(), priceRules: "expedition.move.price.v0" },
    { [key]: legal },
    team,
    { rules: "expedition.move.price.v2", budget: 10 },
  );
  assert.equal(broken.loadouts[key], undefined);
  assert.equal(broken.ledger.marks, PRICE_REVISION_REFUND);
  assert.equal(broken.ledger.refunded.length, 1);
  const again = applyPriceRevision(broken.ledger, broken.loadouts, team, {
    rules: "expedition.move.price.v2", budget: 10,
  });
  assert.equal(again.ledger.marks, PRICE_REVISION_REFUND);
  assert.equal(again.changed, false);
});

test("missing unlocks migrate empty and stale over-budget saves refund on load", () => {
  const team = [{ seed: 11, element: "Ember" as const }];
  const migrated = migrate({
    name: "Fern", level: 5, xp: 0, team, visited: [], seen: ["Ember"],
  });
  assert.equal(migrated.unlocks.marks, 0);
  assert.equal(migrated.unlocks.priceRules, EXPEDITION_PRICE_RULES);
  const written = JSON.parse(serialize(migrated));
  assert.equal(written.unlocks.schema, "expedition.unlocks.v1");

  const expensive = {
    schema: "expedition.loadout.v1",
    preset: "custom",
    moves: Array.from({ length: 8 }, (_, i) => slam(`unlock.slam.full.${i}`)),
  };
  const revised = migrate({
    version: 1,
    name: "Fern",
    level: 5,
    xp: 0,
    team,
    visited: [],
    seen: ["Ember"],
    loadouts: { [companionLoadoutKey(team[0]!)]: expensive },
    unlocks: { ...emptyUnlocks(), priceRules: "expedition.move.price.v0" },
  });
  assert.deepEqual(revised.loadouts, {});
  assert.equal(revised.unlocks.marks, PRICE_REVISION_REFUND);
  const again = migrate(JSON.parse(serialize(revised)));
  assert.equal(again.unlocks.marks, PRICE_REVISION_REFUND);
});

test("current-rules tampered over-budget loadouts drop without a refund", () => {
  const team = [{ seed: 11, element: "Ember" as const }];
  const migrated = migrate({
    version: 1,
    name: "Fern",
    level: 5,
    xp: 0,
    team,
    visited: [],
    seen: ["Ember"],
    loadouts: {
      [companionLoadoutKey(team[0]!)]: {
        schema: "expedition.loadout.v1",
        preset: "custom",
        moves: Array.from({ length: 8 }, (_, i) => slam(`unlock.slam.tamper.${i}`)),
      },
    },
    unlocks: emptyUnlocks(),
  });
  assert.deepEqual(migrated.loadouts, {});
  assert.equal(migrated.unlocks.marks, 0);
});

test("host grants starter cosmetic and wild-win marks once, including Retry", t => {
  let fail = false;
  const { directory, connect, tick } = fixture(t, {
    write: (file, data) => {
      if (fail) throw new Error("simulated write failure");
      writeFileSync(file, data, "utf8");
    },
  });
  const starter = connect("a");
  starter.request({ t: "choose", name: "Fern", index: 0 });
  tick();
  const start = starter.last("journal").journal;
  assert.equal(start.marks, 0);
  assert.equal(start.cosmetics?.includes("cosmetic.starter.ribbon"), true);
  starter.close();

  const team = [1, 2, 3].map(seed => identity(seed, "Stone"));
  const file = guestSavePath(directory, guestDigest("c".repeat(64)));
  writeFileSync(file, JSON.stringify({
    version: 1, name: "Bee", team, level: 5, xp: 99, visited: [], seen: ["Stone"],
    unlocks: emptyUnlocks(),
  }), "utf8");
  const a = connect("c");
  tick();
  fail = true;
  const failed = winWild(a);
  assert.match(failed.result ?? "", /Victory|Save failed/);
  assert.match(failed.result!, /Save failed/);
  assert.equal(a.last("journal").journal.marks ?? 0, 0);
  fail = false;
  a.request({ t: "retry" });
  const won = a.last("journal").journal;
  assert.equal(won.marks, MARKS_PER_WILD_WIN);
  a.request({ t: "retry" });
  assert.equal(a.last("journal").journal.marks, MARKS_PER_WILD_WIN);
  const saved = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(saved.unlocks.marks, MARKS_PER_WILD_WIN);
});

test("host unlock and respec intents spend marks and reject broke or unknown buys", t => {
  const { directory, connect, tick } = fixture(t);
  const team = [identity(11), identity(17, "Tide")];
  const file = guestSavePath(directory, guestDigest("b".repeat(64)));
  let ledger = grantMarks(emptyUnlocks(), "grant:fixture", 12);
  ledger = grantCosmetic(ledger, "reward:starter:11", "cosmetic.starter.ribbon");
  writeFileSync(file, JSON.stringify({
    version: 1, name: "Ivy", level: 5, xp: 0, team, visited: [], seen: ["Ember", "Tide"],
    unlocks: ledger,
  }), "utf8");
  const a = connect("b");
  tick();
  a.request({ t: "unlock", kind: "cosmetic", id: "cosmetic.journal.seal" });
  tick();
  assert.equal(a.last("journal").journal.marks, 8);
  a.request({ t: "unlock", kind: "sidegrade", id: "ember.kindling" });
  tick();
  assert.equal(a.last("journal").journal.marks, 0);
  assert.equal(a.last("journal").journal.sidegrades?.includes("ember.kindling"), true);
  a.request({ t: "unlock", kind: "sidegrade", id: "tide.undertow" });
  assert.match(a.last("notice").line, /Not enough marks/);
  a.request({ t: "unlock", kind: "cosmetic", id: "cosmetic.paywall.gold" });
  assert.match(a.last("notice").line, /Unknown cosmetic/);

  a.request({ t: "respec", index: 0 });
  tick();
  assert.equal(a.last("journal").journal.marks, 0);
  a.request({ t: "respec", index: 0 });
  assert.match(a.last("notice").line, /Not enough marks/);
});

test("grantWildWin is idempotent for the same match id", () => {
  const first = grantWildWin(emptyUnlocks(), "match-1", { seed: 99, element: "Volt" }, true);
  const second = grantWildWin(first, "match-1", { seed: 99, element: "Volt" }, true);
  assert.equal(second.marks, MARKS_PER_WILD_WIN);
  assert.equal(second.cosmetics.includes("cosmetic.recruit.volt"), true);
  assert.equal(second.txs.length, first.txs.length);
});
