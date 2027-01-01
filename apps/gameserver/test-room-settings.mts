// WP0-G room-settings tests — caps persistence, host validation, over-cap
// rejection and the D7 level-clamp behavior.
// Run from apps/gameserver: pnpm --filter @wildloom/gameserver exec tsx --test test-room-settings.mts
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { HEARTBEAT_MS, type ExpeditionEvent, type Intent } from "@wildloom/protocol";
import { createExpedition } from "./src/expedition.js";
import {
  DEFAULT_ROOM_SETTINGS, ROOM_SETTINGS_FILE, RoomSettingsError, clampRoomLevel,
  readRoomSettings, validateRoomSettings, writeRoomSettings,
} from "./src/roomSettings.js";
import { ExpeditionPassiveError, validatePassiveSelection } from "./src/passiveLoadout.js";
import { rememberPresence } from "./test-presence.mts";

class Client extends EventEmitter {
  readyState = 1;
  bufferedAmount = 0;
  events: ExpeditionEvent[] = [];
  send(text: string) { rememberPresence(this.events, text); }
  close() { this.readyState = 3; this.emit("close"); }
  request(intent: Intent) { this.emit("message", Buffer.from(JSON.stringify(intent))); }
  last<T extends ExpeditionEvent["t"]>(t: T) {
    const event = this.events.findLast(e => e.t === t);
    assert.ok(event, `expected ${t}`);
    return event as Extract<ExpeditionEvent, { t: T }>;
  }
  notices(): string[] {
    return this.events.filter(e => e.t === "notice").map(e => (e as { line?: string }).line ?? "");
  }
}

function fixture(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), "wildloom-room-"));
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
  function restart() {
    world.stop();
    const again = createExpedition({ directory, seed: "willow-reach", battleSeed: () => 42 });
    t.after(() => again.stop());
    return again;
  }
  return { directory, connect, tick, restart };
}

const playFile = (directory: string, key: string) =>
  join(directory, createHash("sha256").update(key.repeat(64)).digest("hex") + ".json");

test("validateRoomSettings: bounds and types", () => {
  assert.deepEqual(validateRoomSettings({ levelCap: 10, slotCap: 3 }), { levelCap: 10, slotCap: 3 });
  assert.deepEqual(validateRoomSettings({ levelCap: 1, slotCap: 6 }), { levelCap: 1, slotCap: 6 });
  for (const bad of [
    { levelCap: 0, slotCap: 5 }, { levelCap: 101, slotCap: 5 }, { levelCap: 2.5, slotCap: 5 },
    { levelCap: "10", slotCap: 5 }, { levelCap: 10, slotCap: 0 }, { levelCap: 10, slotCap: 7 },
    { levelCap: 10 }, {},
  ]) {
    assert.throws(() => validateRoomSettings(bad), RoomSettingsError, JSON.stringify(bad));
  }
});

test("clampRoomLevel (D7): battle/spawn levels clamp to the room cap", () => {
  const caps = { levelCap: 12, slotCap: 5 };
  assert.equal(clampRoomLevel(5, caps), 5);
  assert.equal(clampRoomLevel(12, caps), 12);
  assert.equal(clampRoomLevel(40, caps), 12);
  assert.equal(clampRoomLevel(100, { ...DEFAULT_ROOM_SETTINGS, levelCap: 100 }), 100);
});

test("slot cap tightens passive validation; absent cap keeps flat 5 + Boundless", () => {
  const six = ["th_edge", "cy_edge", "aq_edge", "ga_edge", "mi_edge", "fl_edge"];
  assert.doesNotThrow(() => validatePassiveSelection(six.slice(0, 5)));
  assert.throws(() => validatePassiveSelection(six.slice(0, 5), 4), /room allows only 4/i);
  assert.throws(() => validatePassiveSelection(six, 5), /room allows only 5/i);
  assert.doesNotThrow(() => validatePassiveSelection(six.slice(0, 4), 5));
  assert.doesNotThrow(() => validatePassiveSelection(six.slice(0, 5)), "flat 5 still fits without a room cap");
  assert.throws(() => validatePassiveSelection([...six.slice(0, 5), "md_flay"]), /slots/i, "flat cap still applies");
});

test("room settings persist with the room book and survive a restart", t => {
  const { directory, connect, tick, restart } = fixture(t);
  const a = connect("a");
  tick();
  // Defaults ride along on the ready payload so joiners see them pre-entry.
  assert.deepEqual(a.last("ready").room, DEFAULT_ROOM_SETTINGS);
  a.request({ t: "roomSettings", levelCap: 15, slotCap: 4 });
  assert.match(a.notices().join("\n"), /level 15, 4 passive slots/);
  const book = JSON.parse(readFileSync(join(directory, ROOM_SETTINGS_FILE), "utf8"));
  assert.deepEqual(book, { levelCap: 15, slotCap: 4 });

  // A fresh host process reads the same caps.
  const world2 = restart();
  const b = new Client();
  world2.connect(b);
  b.request({ t: "enter", key: "b".repeat(64) });
  assert.deepEqual(b.last("ready").room, { levelCap: 15, slotCap: 4 });
  assert.ok(existsSync(join(directory, ROOM_SETTINGS_FILE)));
});

test("writeRoomSettings/readRoomSettings round-trip; corrupt book falls back to defaults", t => {
  const directory = mkdtempSync(join(tmpdir(), "wildloom-room-book-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  assert.deepEqual(readRoomSettings(directory), DEFAULT_ROOM_SETTINGS);
  writeRoomSettings(directory, { levelCap: 7, slotCap: 2 });
  assert.deepEqual(readRoomSettings(directory), { levelCap: 7, slotCap: 2 });
  writeFileSync(join(directory, ROOM_SETTINGS_FILE), "{not json", "utf8");
  assert.deepEqual(readRoomSettings(directory), DEFAULT_ROOM_SETTINGS);
});

test("only the room host may change caps; every linked guest sees the update", t => {
  const { connect, tick } = fixture(t);
  const host = connect("a");
  const guest = connect("b");
  tick();
  // The first guest to connect claimed the room; a late joiner cannot edit.
  guest.request({ t: "roomSettings", levelCap: 9, slotCap: 2 });
  assert.match(guest.notices().join("\n"), /Only the room host/);
  host.request({ t: "roomSettings", levelCap: 9, slotCap: 2 });
  assert.match(host.notices().join("\n"), /level 9, 2 passive slots/);
  // Both linked guests receive the broadcast.
  assert.deepEqual(guest.last("roomSettings").room, { levelCap: 9, slotCap: 2 });
  assert.deepEqual(host.last("roomSettings").room, { levelCap: 9, slotCap: 2 });
});

test("host rejects over-cap passive picks; in-cap picks save", t => {
  const { directory, connect, tick } = fixture(t);
  const team = [1, 2, 3].map(seed => ({ seed, element: "MI" as const, passives: [] }));
  writeFileSync(playFile(directory, "c"), JSON.stringify({
    version: 1, name: "Spec", level: 5, xp: 0, team, visited: [], seen: ["MI"],
  }));
  const a = connect("c");
  tick();
  a.request({ t: "roomSettings", levelCap: 100, slotCap: 3 });
  a.request({ t: "passives", index: 0, ids: ["th_edge", "cy_edge", "aq_edge", "ga_edge"] });
  assert.match(a.notices().join("\n"), /room allows only 3/);
  a.request({ t: "passives", index: 0, ids: ["th_edge", "cy_edge", "aq_edge"] });
  const { journal } = a.last("journal");
  assert.deepEqual(journal.roster[0]!.passives, ["th_edge", "cy_edge", "aq_edge"]);
});

test("level cap clamps wild spawns and battle levels (D7)", t => {
  const { directory, connect, tick } = fixture(t);
  const team = [1, 2, 3].map(seed => ({ seed, element: "MI" as const }));
  writeFileSync(playFile(directory, "d"), JSON.stringify({
    version: 1, name: "Cap", level: 20, xp: 0, team, visited: [], seen: ["MI"],
  }));
  const a = connect("d");
  a.request({ t: "roomSettings", levelCap: 3, slotCap: 5 });
  // Ticks re-survey wilds at the capped level; the walk forces a frame.
  tick(4);
  a.request({ t: "walk", x: 8, y: 0 });
  tick(2);
  // Spawns survey at the capped level. Ecology adds at most one level of
  // resident scaling on top, so wilds stay near the cap, never near 20.
  const wilds = a.last("frame").wilds ?? [];
  assert.ok(wilds.length, "expected nearby wilds");
  for (const w of wilds) assert.ok(w.level <= 4, `wild level ${w.level} far exceeds cap`);
  // Meet the nearest reachable resident; too-far ones answer with a notice.
  let duel: Extract<ExpeditionEvent, { t: "duel" }>["duel"] | undefined;
  for (const w of wilds) {
    a.request({ t: "meet", id: w.id });
    const ev = a.events.findLast(e => e.t === "duel");
    if (ev) { duel = (ev as Extract<ExpeditionEvent, { t: "duel" }>).duel; break; }
  }
  assert.ok(duel, "expected a duel with a nearby wild");
  // Battle sides clamp to the cap exactly (D7).
  for (const unit of duel.mine) assert.ok(unit.level <= 3, `battle level ${unit.level} exceeds cap`);
  for (const unit of duel.theirs) assert.ok(unit.level <= 3, `foe level ${unit.level} exceeds cap`);
});