// E14 — Open Arena isolation. Temporary teams never write earned collection or training.
// Run from apps/gameserver: node --import tsx --test test-arena.mts
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import {
  OPEN_ARENA_LEVEL, OPEN_ARENA_TEAM_SIZE, RESUME_GRACE_MS, companionLoadoutKey,
  type ExpeditionEvent, type Intent, type Kind,
} from "@wildloom/protocol";
import {
  arenaIdentity, earnedCompanionArenaTrait, earnedLedgerEqual, enterArena, leaveArena,
  openArenaCatalog, setArenaTeam, setArenaTrait, setArenaTraining, snapshotEarned,
} from "./src/arena.js";
import { createExpedition } from "./src/expedition.js";
import { listReplays, loadReplay } from "./src/replay.js";
import { emptySave } from "./src/save.js";
import { axisCap, defaultLedger, grantedPoints } from "./src/training.js";
import {
  chooseCompanionTrait, emptyUnlocks, grantMarks, unlockSidegrade,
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

function fixture(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), "wildloom-arena-"));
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
  function wait(ms: number, ...clients: Client[]) {
    let left = ms;
    while (left > 0) {
      const slice = Math.min(5_000, left);
      t.mock.timers.tick(slice);
      left -= slice;
      for (const c of clients) if (c.readyState === 1) c.request({ t: "heartbeat" });
    }
  }
  return { directory, connect, tick, wait };
}

function savePath(directory: string, key: string) {
  return join(directory, createHash("sha256").update(key.repeat(64)).digest("hex") + ".json");
}

function earnedOf(file: string) {
  const saved = JSON.parse(readFileSync(file, "utf8"));
  return {
    name: saved.name,
    level: saved.level,
    xp: saved.xp,
    team: saved.team,
    training: saved.training,
    loadouts: saved.loadouts ?? {},
  };
}

const customTraining = (seed: number, level: number) => {
  const granted = grantedPoints(level);
  const cap = axisCap(level);
  return {
    level,
    units: [{ seed, trained: { hp: cap, atk: 0, def: 0, spAtk: 0, spDef: granted - cap }, unspent: 0 }],
  };
};

test("catalog lists every spirit, trait, move and the fixed arena level", () => {
  const catalog = openArenaCatalog();
  assert.equal(catalog.length, 12);
  assert.equal(new Set(catalog.map(entry => entry.element)).size, 12);
  for (const entry of catalog) {
    assert.equal(entry.unit.level, OPEN_ARENA_LEVEL);
    // MI carries two mineral subfamilies (stone + ferro), so 4 options; every
    // other element carries exactly its family pair.
    assert.ok(entry.traits.length >= 2);
    assert.ok(entry.traits.every(trait => trait.family === entry.element));
  }
});

test("temporary teams stay off the earned save and leave restores the snapshot", () => {
  const save = emptySave();
  save.name = "Ash";
  save.xp = 3;
  save.team = [{ seed: 11, element: "TH", generation: 1 }];
  save.seen = ["TH"];
  save.training = defaultLedger(save.team, 5);
  const session = enterArena(save);
  const next = setArenaTeam(session, ["AQ", "GA", "LU"]);
  assert.equal(next.team.length, 3);
  assert.ok(next.team.every(member => member.identity.seed !== 11));
  assert.equal(save.team[0]!.element, "TH");
  const trained = next.training.units[0]!;
  const moved = setArenaTraining(next, 0, { ...trained.trained, hp: trained.trained.hp - 1, atk: trained.trained.atk + 1 }, trained.unspent);
  assert.notDeepEqual(moved.training.units[0]!.trained, trained.trained);
  const left = leaveArena(moved, save);
  assert.ok(earnedLedgerEqual(left, snapshotEarned(save)));
  assert.equal(left.team[0]!.seed, 11);
});

test("entering, rebuilding and leaving Open Arena never rewrites collection or training", t => {
  const { directory, connect, tick } = fixture(t);
  const file = savePath(directory, "a");
  const team = [{ seed: 21, element: "FL" as const, generation: 1 }];
  writeFileSync(file, JSON.stringify({
    version: 1, name: "FL", level: 5, xp: 4, team, visited: [], seen: ["FL"],
    training: customTraining(21, 5),
  }));
  const a = connect("a");
  tick();
  const before = earnedOf(file);
  a.request({ t: "arena-enter" });
  const opened = a.last("arena").arena!;
  assert.equal(opened.level, OPEN_ARENA_LEVEL);
  assert.equal(opened.catalog.length, 12);
  assert.equal(opened.options.species.length, 12);
  assert.equal(opened.options.traits.length, 26);
  assert.equal(opened.options.moves.length, 8);
  a.request({ t: "arena-team", elements: ["AQ", "GA", "MI"] });
  const built = a.last("arena").arena!;
  assert.equal(built.team.length, OPEN_ARENA_TEAM_SIZE);
  assert.ok(built.team.every(member => member.unit.level === OPEN_ARENA_LEVEL));
  a.request({
    t: "arena-loadout", index: 0, preset: "custom",
    moves: [
      { move_id: "arena.slam", template_id: "expedition.physical.slam", display_title: "Slam" },
      { move_id: "arena.brace", template_id: "expedition.guard.brace", display_title: "Brace" },
    ],
  });
  a.request({ t: "arena-trait", index: 0, trait: "tide.undertow" });
  const unit = a.last("arena").arena!.team[0]!.training;
  a.request({
    t: "arena-train", index: 0,
    trained: { ...unit.trained, hp: unit.trained.hp - 1, atk: unit.trained.atk + 1 },
    unspent: unit.unspent,
  });
  tick();
  assert.deepEqual(earnedOf(file), before);
  a.request({ t: "lead", index: 0 });
  assert.match(a.last("notice").line, /Leave Open Arena/);
  a.request({ t: "arena-leave" });
  tick();
  assert.deepEqual(earnedOf(file), before);
  assert.equal(a.last("journal").journal.roster[0]!.element, "FL");
  assert.equal(a.last("arena").arena, null);
});

test("practice, forfeit and grace expiry leave earned collection and training unchanged", t => {
  const { directory, connect, tick, wait } = fixture(t);
  const a = connect("b");
  a.request({ t: "choose", name: "Scout", index: 1 });
  tick();
  const file = savePath(directory, "b");
  const before = earnedOf(file);
  a.request({ t: "arena-enter" });
  a.request({ t: "arena-team", elements: ["TH", "CY", "MI"] });
  a.request({ t: "arena-practice" });
  const duel = a.last("duel").duel;
  assert.equal(duel.arena, true);
  assert.equal(duel.mine[0]!.level, OPEN_ARENA_LEVEL);
  assert.equal(duel.theirs[0]!.level, OPEN_ARENA_LEVEL);
  a.request({ t: "arena-forfeit" });
  assert.match(a.last("duel").duel.result!, /Open Arena/);
  assert.equal(a.last("journal").journal.level, before.level);
  assert.equal(a.last("journal").journal.xp, before.xp);
  a.request({ t: "arena-leave" });
  tick();
  assert.deepEqual(earnedOf(file).team, before.team);
  assert.deepEqual(earnedOf(file).training, before.training);

  a.request({ t: "arena-enter" });
  a.request({ t: "arena-team", elements: ["VO"] });
  a.close();
  wait(RESUME_GRACE_MS);
  tick();
  const afterDrop = earnedOf(file);
  assert.deepEqual(afterDrop.team, before.team);
  assert.deepEqual(afterDrop.training, before.training);
  assert.equal(afterDrop.level, before.level);
  assert.equal(afterDrop.xp, before.xp);
});

test("walking during Open Arena can persist visits without writing the temporary team", t => {
  const { directory, connect, tick } = fixture(t);
  const a = connect("c");
  a.request({ t: "choose", name: "Walker", index: 0 });
  tick();
  const file = savePath(directory, "c");
  const before = earnedOf(file);
  a.request({ t: "arena-enter" });
  a.request({ t: "arena-team", elements: ["LU", "AE"] });
  a.request({ t: "walk", x: 1, y: 0 });
  tick(8);
  a.request({ t: "walk", x: 0, y: 0 });
  tick();
  const mid = earnedOf(file);
  assert.deepEqual(mid.team, before.team);
  assert.deepEqual(mid.training, before.training);
  a.request({ t: "arena-leave" });
  tick();
  assert.deepEqual(earnedOf(file).team, before.team);
  assert.deepEqual(earnedOf(file).training, before.training);
});

test("arena identities are temporary and distinct from a starter seed", () => {
  const tide = arenaIdentity("AQ" as Kind);
  assert.notEqual(tide.seed, 21);
  assert.equal(tide.element, "AQ");
});

function emberUnlocks(choice: string | null) {
  let unlocks = grantMarks(emptyUnlocks(), "grant:arena-ember", 16);
  unlocks = unlockSidegrade(unlocks, "ember.kindling");
  unlocks = unlockSidegrade(unlocks, "ember.flare");
  if (choice) unlocks = chooseCompanionTrait(unlocks, { seed: 11, element: "TH" }, choice);
  return unlocks;
}

function emberSave(choice: string | null = "ember.flare") {
  const save = emptySave();
  save.name = "Ash";
  save.team = [{ seed: 11, element: "TH", generation: 1 }];
  save.seen = ["TH"];
  save.training = defaultLedger(save.team, 5);
  save.unlocks = emberUnlocks(choice);
  return save;
}

test("arena team members start on the matching earned companion trait choice", () => {
  const save = emberSave("ember.flare");
  const session = enterArena(save);
  assert.equal(earnedCompanionArenaTrait(session, "TH"), "ember.flare");
  const next = setArenaTeam(session, ["TH", "AQ"]);
  assert.equal(next.team[0]!.trait, "ember.flare");
  assert.equal(next.team[0]!.identity.seed, arenaIdentity("TH").seed);
  assert.notEqual(next.team[0]!.identity.seed, 11);
  assert.equal(next.team[1]!.trait, null);
  const overridden = setArenaTrait(next, 0, "ember.kindling");
  assert.equal(overridden.team[0]!.trait, "ember.kindling");
  const cleared = setArenaTrait(overridden, 0, null);
  const rebuilt = setArenaTeam(cleared, ["TH", "AQ", "GA"]);
  assert.equal(rebuilt.team[0]!.trait, null);
  const left = leaveArena(rebuilt, save);
  assert.ok(earnedLedgerEqual(left, snapshotEarned(save)));
  assert.equal(left.unlocks.chosen[companionLoadoutKey(save.team[0]!)], "ember.flare");
  assert.equal(left.team[0]!.seed, 11);
});

test("unset, mismatched or unowned earned choices stay off a new arena member", () => {
  const unset = enterArena(emberSave(null));
  assert.equal(setArenaTeam(unset, ["TH"]).team[0]!.trait, null);

  const mismatched = emberSave(null);
  mismatched.unlocks.chosen[companionLoadoutKey(mismatched.team[0]!)] = "tide.undertow";
  assert.equal(setArenaTeam(enterArena(mismatched), ["TH"]).team[0]!.trait, null);

  const locked = emberSave(null);
  locked.unlocks.chosen[companionLoadoutKey(locked.team[0]!)] = "ember.flare";
  locked.unlocks.sidegrades = ["ember.kindling"];
  assert.equal(setArenaTeam(enterArena(locked), ["TH"]).team[0]!.trait, null);
});

test("practice uses the earned companion trait and leaving keeps the earned choice", t => {
  const { directory, connect, tick } = fixture(t);
  const file = savePath(directory, "d");
  const team = [{ seed: 11, element: "TH" as const, generation: 1 }];
  writeFileSync(file, JSON.stringify({
    version: 1, name: "Ash", level: 5, xp: 0, team, visited: [], seen: ["TH"],
    training: defaultLedger(team, 5),
    unlocks: emberUnlocks("ember.flare"),
  }));
  const a = connect("d");
  tick();
  const before = JSON.parse(readFileSync(file, "utf8"));
  a.request({ t: "arena-enter" });
  a.request({ t: "arena-team", elements: ["TH"] });
  const built = a.last("arena").arena!;
  assert.equal(built.team[0]!.trait?.id, "ember.flare");
  a.request({ t: "arena-practice" });
  const duel = a.last("duel").duel;
  assert.equal(duel.arena, true);
  a.request({ t: "arena-forfeit" });
  tick();
  const files = listReplays(join(directory, "replays"));
  assert.equal(files.length, 1);
  assert.equal(loadReplay(files[0]!).p1Traits?.[0], "ember.flare");
  a.request({ t: "arena-leave" });
  tick();
  const after = JSON.parse(readFileSync(file, "utf8"));
  assert.deepEqual(after.team, before.team);
  assert.deepEqual(after.training, before.training);
  assert.equal(after.unlocks.chosen[companionLoadoutKey(team[0]!)], "ember.flare");
  assert.equal(a.last("journal").journal.traitChoices?.[0], "ember.flare");
});
