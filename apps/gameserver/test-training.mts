// E07/E08 — training ledger conservation. Live inspect and combat use a legal ledger.
// Run from apps/gameserver: node --import tsx --test test-training.mts
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { maxHpFor, refStat } from "./src/arcadeBattle.js";
import { inspect, materialize, type Identity } from "./src/ecology.js";
import { EventEmitter } from "node:events";
import type { TestContext } from "node:test";
import type { ExpeditionEvent, Intent } from "@wildloom/protocol";
import { createExpedition } from "./src/expedition.js";
import { load, migrate, serialize, writeAtomic } from "./src/save.js";
import {
  LIVE_TRAINING_DEFAULT, TrainingError, allocate, appliedStats, applyTrainingEdit, axisCap,
  conserve, defaultLedger, defaultTrained, defaultUnit, downscaleUnit, fitUnit, grantedPoints,
  inspectTrained, materializeTrained, readLedger, statBudget, sumAxes, syncLedger, unitLegal,
  viewTrainingLedger, type AxisPoints,
} from "./src/training.js";

const SEEDS = [0, 1, 11, 17, 42, 99, 1024, 0xffff_ffff];
const identity = (seed: number): Identity => ({ seed, element: "TH", generation: 1 });

function statsOf(identity: Identity, level: number) {
  const unit = materialize(identity, level);
  return { hp: unit.maxHp, atk: unit.atk, def: unit.def, spAtk: unit.spAtk, spDef: unit.spDef };
}

test("live training is on and default growth matches current stats", () => {
  assert.equal(LIVE_TRAINING_DEFAULT, true);
  for (const seed of SEEDS) {
    const id = identity(seed);
    for (let level = 1; level <= 100; level++) {
      const current = statsOf(id, level);
      const ledger = defaultUnit(id, level);
      assert.deepEqual(appliedStats(id, ledger, level), current);
      assert.deepEqual(materializeTrained(id, level, ledger, level), materialize(id, level));
      assert.deepEqual(
        materializeTrained(id, level, ledger, level, { training: true }),
        materialize(id, level),
      );
      assert.deepEqual(
        materializeTrained(id, level, ledger, level, { training: false }),
        materialize(id, level),
      );
      assert.deepEqual(inspectTrained(id, level, ledger, level), inspect(id, level));
      const flagged = materializeTrained(id, level, ledger, level, { training: true });
      assert.equal(flagged.maxHp + flagged.atk + flagged.def + flagged.spAtk + flagged.spDef, statBudget(level));
      assert.equal(statBudget(level), maxHpFor(level) + 4 * refStat(level));
      assert.equal(statBudget(level), 70 + 8 * level);
    }
  }
});

test("integer conservation holds through level 100", () => {
  for (const seed of SEEDS) {
    const id = identity(seed);
    for (let level = 1; level <= 100; level++) {
      const unit = defaultUnit(id, level);
      assert.equal(unitLegal(unit, level), true);
      assert.equal(sumAxes(unit.trained) + unit.unspent, grantedPoints(level));
      assert.equal(grantedPoints(level), 8 * (level - 1));
      const check = conserve(id, unit, level);
      assert.equal(check.total, check.budget);
      assert.equal(check.budget, statBudget(level));
      for (const axis of ["hp", "atk", "def", "spAtk", "spDef"] as const) {
        assert.equal(Number.isInteger(check.stats[axis]), true);
        assert.equal(unit.trained[axis] <= axisCap(level), true);
      }
      const grown = statsOf(id, level);
      assert.equal(grown.hp + grown.atk + grown.def + grown.spAtk + grown.spDef, statBudget(level));
    }
  }
});

test("reallocation stays inside the per-axis cap and does not add points", () => {
  const id = identity(11);
  const level = 20;
  const unit = defaultUnit(id, level);
  const cap = axisCap(level);
  const next: AxisPoints = { hp: cap - 8, atk: cap, def: 8, spAtk: 0, spDef: 0 };
  assert.equal(sumAxes(next), grantedPoints(level));
  const moved = allocate(unit, next, 0, level);
  const stats = appliedStats(id, moved, level);
  assert.equal(sumAxes(stats), statBudget(level));
  assert.notDeepEqual(stats, statsOf(id, level));
  assert.throws(() => allocate(unit, { ...next, atk: cap + 1, hp: cap - 9 }, 0, level));
  assert.throws(() => allocate(unit, next, -1, level));
  assert.throws(() => allocate(unit, { ...next, def: 7 }, 0, level));
  const untrained = materializeTrained(id, level, moved, level, { training: false });
  assert.deepEqual(
    { hp: untrained.maxHp, atk: untrained.atk, def: untrained.def, spAtk: untrained.spAtk, spDef: untrained.spDef },
    statsOf(id, level),
  );
  const trained = materializeTrained(id, level, moved, level);
  assert.equal(trained.atk, stats.atk);
  assert.equal(trained.maxHp + trained.atk + trained.def + trained.spAtk + trained.spDef, statBudget(level));
  const seen = inspectTrained(id, level, moved, level);
  assert.equal(seen.atk, stats.atk);
  assert.equal(seen.maxHp, stats.hp);
  assert.equal(seen.maxHp + seen.atk + seen.def + seen.spAtk + seen.spDef, statBudget(level));
});

test("format downscaling never creates extra points", () => {
  const id = identity(17);
  for (const earned of [5, 6, 25, 50, 99, 100]) {
    const unit = defaultUnit(id, earned);
    const custom = allocate(unit, {
      hp: axisCap(earned),
      atk: Math.min(axisCap(earned), grantedPoints(earned) - axisCap(earned)),
      def: Math.max(0, grantedPoints(earned) - 2 * axisCap(earned)),
      spAtk: 0,
      spDef: 0,
    }, 0, earned);
    for (const format of [1, 5, 10, earned]) {
      if (format > earned) continue;
      for (const source of [unit, custom]) {
        const fitted = downscaleUnit(source, earned, format);
        assert.equal(unitLegal(fitted, format), true);
        assert.equal(sumAxes(fitted.trained) + fitted.unspent, grantedPoints(format));
        const trained = materializeTrained(id, earned, source, format, { training: true });
        const total = trained.maxHp + trained.atk + trained.def + trained.spAtk + trained.spDef;
        assert.equal(total <= statBudget(format), true);
        assert.equal(total + fitted.unspent, statBudget(format));
        assert.equal(Number.isInteger(total), true);
      }
      const scaledDefault = materializeTrained(id, earned, unit, format, { training: true });
      assert.deepEqual(
        {
          hp: scaledDefault.maxHp, atk: scaledDefault.atk, def: scaledDefault.def,
          spAtk: scaledDefault.spAtk, spDef: scaledDefault.spDef,
        },
        statsOf(id, format),
      );
    }
  }
});

test("naive independent rounding can inflate a downscaled total; the ledger does not", () => {
  const id = identity(11);
  const earned = 100;
  const format = 5;
  const current = statsOf(id, earned);
  const naive = {
    hp: Math.round(current.hp * format / earned),
    atk: Math.round(current.atk * format / earned),
    def: Math.round(current.def * format / earned),
    spAtk: Math.round(current.spAtk * format / earned),
    spDef: Math.round(current.spDef * format / earned),
  };
  const naiveTotal = naive.hp + naive.atk + naive.def + naive.spAtk + naive.spDef;
  const fitted = fitUnit(defaultUnit(id, earned), earned, format);
  const ledgerTotal = sumAxes(appliedStats(id, fitted, format));
  assert.equal(ledgerTotal, statBudget(format));
  assert.equal(ledgerTotal <= statBudget(format), true);
  if (naiveTotal > statBudget(format)) assert.equal(ledgerTotal < naiveTotal, true);
});

test("level-up grants eight growth points and keeps default totals on the growth curve", () => {
  const team = [identity(11), identity(17)];
  let ledger = defaultLedger(team, 5);
  for (let level = 6; level <= 100; level++) {
    ledger = syncLedger(ledger, team, level);
    assert.equal(ledger.level, level);
    for (const identity of team) {
      const unit = ledger.units.find(entry => entry.seed === identity.seed)!;
      assert.deepEqual(unit.trained, defaultTrained(level));
      assert.equal(conserve(identity, unit, level).total, statBudget(level));
    }
  }
});

test("missing training migrates to defaults and illegal ledgers are rejected", () => {
  const team = [{ seed: 11, element: "TH" as const }];
  const raw = { name: "Fern", level: 5, xp: 0, team, visited: [], seen: ["TH"] };
  const migrated = migrate(raw);
  assert.equal(migrated.training.level, 5);
  assert.deepEqual(migrated.training.units[0]!.trained, defaultTrained(5));
  assert.equal(migrated.training.units[0]!.unspent, 0);
  assert.deepEqual(inspect(migrated.team[0]!, 5).maxHp, materialize(team[0]!, 5).maxHp);

  const written = JSON.parse(serialize(migrated));
  assert.equal(written.training.level, 5);
  const roundTrip = migrate(written);
  assert.deepEqual(roundTrip.training, migrated.training);

  assert.equal(readLedger({ level: 5, units: [{ seed: 11, trained: defaultTrained(5), unspent: 1 }] }, team, 5), null);
  assert.throws(() => migrate({
    version: 1, name: "Fern", level: 5, xp: 0, team, visited: [], seen: ["TH"],
    training: { level: 5, units: [{ seed: 11, trained: { hp: 99, atk: 0, def: 0, spAtk: 0, spDef: 0 }, unspent: 0 }] },
  }));

  const directory = mkdtempSync(join(tmpdir(), "wildloom-train-"));
  try {
    const file = join(directory, "guest.json");
    writeAtomic(file, migrated);
    const loaded = load(file);
    assert.deepEqual(loaded.training, migrated.training);
    assert.equal(loaded.discovery !== undefined, true);
    const illegal = join(directory, "illegal.json");
    writeFileSync(illegal, JSON.stringify({
      version: 1, name: "Fern", level: 5, xp: 0, team, visited: [], seen: ["TH"],
      training: { level: 5, units: [{ seed: 11, trained: { hp: 99, atk: 0, def: 0, spAtk: 0, spDef: 0 }, unspent: 0 }] },
    }));
    assert.throws(() => load(illegal));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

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

function fixture(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), "wildloom-train-ui-"));
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 100_000 });
  const world = createExpedition({ directory, seed: "willow-reach", battleSeed: () => 42 });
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

test("ledger edits reject negative spends, over-cap axes and stale revisions", () => {
  const team = [identity(11)];
  const ledger = defaultLedger(team, 5);
  const view = viewTrainingLedger(ledger, team, 5);
  assert.equal(view.granted, grantedPoints(5));
  assert.equal(view.cap, axisCap(5));
  assert.equal(view.live, true);
  const moved: AxisPoints = { hp: 12, atk: 8, def: 4, spAtk: 4, spDef: 4 };
  const spent = applyTrainingEdit(ledger, team, 5, {
    op: "spend", index: 0, revision: ledger.revision, level: 5, trained: moved, unspent: 0,
  });
  assert.deepEqual(spent.units[0]!.trained, moved);
  assert.equal(spent.revision, ledger.revision + 1);
  assert.throws(
    () => applyTrainingEdit(spent, team, 5, {
      op: "spend", index: 0, revision: ledger.revision, level: 5, trained: moved, unspent: 0,
    }),
    (err: unknown) => err instanceof TrainingError && /Stale training edit/.test(err.message),
  );
  assert.throws(
    () => applyTrainingEdit(spent, team, 5, {
      op: "spend", index: 0, revision: spent.revision, level: 6, trained: moved, unspent: 0,
    }),
    (err: unknown) => err instanceof TrainingError && /Stale training version/.test(err.message),
  );
  assert.throws(
    () => applyTrainingEdit(ledger, team, 5, {
      op: "spend", index: 0, revision: ledger.revision, level: 5, trained: moved, unspent: -1,
    }),
    (err: unknown) => err instanceof TrainingError && /cannot be negative/.test(err.message),
  );
  assert.throws(
    () => applyTrainingEdit(ledger, team, 5, {
      op: "spend", index: 0, revision: ledger.revision, level: 5,
      trained: { hp: axisCap(5) + 1, atk: 0, def: 0, spAtk: 0, spDef: 0 }, unspent: 0,
    }),
    (err: unknown) => err instanceof TrainingError && /per-axis cap/.test(err.message),
  );
  assert.throws(
    () => applyTrainingEdit(ledger, team, 5, {
      op: "spend", index: 0, revision: ledger.revision, level: 5,
      trained: { hp: -1, atk: 8, def: 8, spAtk: 8, spDef: 8 }, unspent: 1,
    }),
    (err: unknown) => err instanceof TrainingError && /cannot be negative/.test(err.message),
  );
});

test("reset restores default growth, stays reversible, and the first respec is free", () => {
  const team = [identity(11)];
  let ledger = defaultLedger(team, 5);
  const custom: AxisPoints = { hp: 10, atk: 8, def: 6, spAtk: 4, spDef: 4 };
  ledger = applyTrainingEdit(ledger, team, 5, {
    op: "spend", index: 0, revision: ledger.revision, level: 5, trained: custom, unspent: 0,
  });
  const reset = applyTrainingEdit(ledger, team, 5, {
    op: "respec", index: 0, revision: ledger.revision, level: 5,
  });
  assert.deepEqual(reset.units[0]!.trained, defaultTrained(5));
  assert.equal(reset.units[0]!.unspent, 0);
  assert.deepEqual(reset.units[0]!.undo?.trained, custom);
  const restored = applyTrainingEdit(reset, team, 5, {
    op: "restore", index: 0, revision: reset.revision, level: 5,
  });
  assert.deepEqual(restored.units[0]!.trained, custom);
  assert.equal(restored.units[0]!.undo, undefined);
});

test("host training persists spends and live inspect/battle use trained stats", t => {
  const { directory, connect, tick } = fixture(t);
  const team = [{ seed: 11, element: "TH" as const }];
  const file = join(directory, createHash("sha256").update("a".repeat(64)).digest("hex") + ".json");
  writeFileSync(file, JSON.stringify({ name: "Fern", level: 5, xp: 0, team, visited: [], seen: ["TH"] }));
  const a = connect("a");
  tick();
  const start = a.last("journal").journal;
  const training = start.training;
  assert.ok(training);
  assert.equal(training.live, true);
  assert.equal(training.granted, grantedPoints(start.level));
  assert.equal(training.cap, axisCap(start.level));
  assert.equal(training.respecCost, 0);
  const unit = training.units[0]!;
  assert.deepEqual(unit.trained, defaultTrained(start.level));
  assert.deepEqual(start.roster[0], inspect(team[0]!, start.level));
  const live = start.roster[0]!;
  const next: AxisPoints = {
    hp: Math.max(0, unit.trained.hp - 2),
    atk: unit.trained.atk + 2,
    def: unit.trained.def,
    spAtk: unit.trained.spAtk,
    spDef: unit.trained.spDef,
  };
  a.request({
    t: "train", op: "spend", index: 0, revision: training.revision, level: training.level,
    trained: next, unspent: 0,
  });
  tick();
  const saved = a.last("journal").journal;
  assert.deepEqual(saved.training?.units[0]?.trained, next);
  assert.equal(saved.training?.units[0]?.before.atk, unit.before.atk + 2);
  assert.equal(saved.roster[0]!.atk, live.atk + 2);
  assert.equal(saved.roster[0]!.maxHp, live.maxHp - 2);
  assert.equal(
    saved.roster[0]!.maxHp + saved.roster[0]!.atk + saved.roster[0]!.def
      + saved.roster[0]!.spAtk + saved.roster[0]!.spDef,
    statBudget(saved.level),
  );

  a.request({
    t: "train", op: "spend", index: 0, revision: training.revision, level: training.level,
    trained: next, unspent: 0,
  });
  assert.match(a.last("notice").line, /Stale training edit/);
  a.request({
    t: "train", op: "spend", index: 0, revision: saved.training!.revision, level: saved.training!.level,
    trained: next, unspent: -3,
  });
  assert.match(a.last("notice").line, /cannot be negative/);

  a.request({
    t: "train", op: "respec", index: 0, revision: saved.training!.revision, level: saved.training!.level,
  });
  tick();
  const reset = a.last("journal").journal;
  assert.deepEqual(reset.training?.units[0]?.trained, defaultTrained(reset.level));
  assert.ok(reset.training?.units[0]?.undo);
  assert.equal(reset.training?.respecCost, 5);
  assert.equal(reset.roster[0]!.atk, live.atk);
  assert.equal(reset.roster[0]!.maxHp, live.maxHp);

  a.request({
    t: "train", op: "restore", index: 0, revision: reset.training!.revision, level: reset.training!.level,
  });
  tick();
  const back = a.last("journal").journal;
  assert.deepEqual(back.training?.units[0]?.trained, next);
  assert.equal(back.roster[0]!.atk, live.atk + 2);
  assert.equal(back.roster[0]!.maxHp, live.maxHp - 2);

  a.request({ t: "meet", id: "-24:56" });
  const duel = a.last("duel");
  const fighter = duel.duel.mine.find(entry => entry.active) ?? duel.duel.mine[0]!;
  assert.equal(fighter.atk, live.atk + 2);
  assert.equal(fighter.maxHp, live.maxHp - 2);
  assert.equal(
    fighter.maxHp + fighter.atk + fighter.def + fighter.spAtk + fighter.spDef,
    statBudget(back.level),
  );
  a.request({ t: "flee", id: duel.duel.id });
});

test("host rejects an illegal training ledger and leaves the save unloaded", t => {
  const { directory, connect } = fixture(t);
  const key = "b";
  const file = join(directory, createHash("sha256").update(key.repeat(64)).digest("hex") + ".json");
  writeFileSync(file, JSON.stringify({
    version: 1, name: "Fern", level: 5, xp: 0,
    team: [{ seed: 11, element: "TH" }], visited: [], seen: ["TH"],
    training: { level: 5, units: [{ seed: 11, trained: { hp: 99, atk: 0, def: 0, spAtk: 0, spDef: 0 }, unspent: 0 }] },
  }));
  const a = connect(key);
  assert.equal(a.events.some(event => event.t === "ready"), false);
});
