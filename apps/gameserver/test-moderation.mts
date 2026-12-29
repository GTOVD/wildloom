// Host moderation for /expedition: auth, mute, kick, ban.
// Run from apps/gameserver: node --import tsx --test test-moderation.mts
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { HEARTBEAT_MS, type ExpeditionEvent, type Intent } from "@wildloom/protocol";
import { guestDigest } from "./src/account.js";
import { createExpedition } from "./src/expedition.js";
import { FARM_PAIR_MATCHES, observeHostDuel } from "./src/integrity.js";
import {
  configuredModeration, isModerator, mutedBlocks, parseAllowlist, secretsEqual,
} from "./src/moderation.js";
import { rememberPresence } from "./test-presence.mts";

const SECRET = "expedition-mod-secret";

class Client extends EventEmitter {
  readyState = 1;
  bufferedAmount = 0;
  closeCode?: number;
  closeReason?: string;
  events: ExpeditionEvent[] = [];
  send(text: string) { rememberPresence(this.events, text); }
  close(code?: number, reason?: string) {
    this.closeCode = code;
    this.closeReason = reason;
    this.readyState = 3;
    this.emit("close");
  }
  request(intent: Intent) { this.emit("message", Buffer.from(JSON.stringify(intent))); }
  last<T extends ExpeditionEvent["t"]>(t: T) {
    const event = this.events.findLast(e => e.t === t);
    assert.ok(event, `expected ${t}`);
    return event as Extract<ExpeditionEvent, { t: T }>;
  }
  notices() {
    return this.events.filter((e): e is Extract<ExpeditionEvent, { t: "notice" }> => e.t === "notice").map(e => e.line);
  }
}

function key(ch: string) {
  return ch.repeat(64);
}

function fixture(t: TestContext, moderation: { secret?: string; allowlist?: string[] } = { secret: SECRET, allowlist: [] }) {
  const directory = mkdtempSync(join(tmpdir(), "wildloom-mod-"));
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 100_000 });
  const world = createExpedition({ directory, seed: "willow-reach", battleSeed: () => 42, moderation });
  t.after(() => { world.stop(); rmSync(directory, { recursive: true, force: true }); });
  function connect(guestKey: string) {
    const c = new Client();
    world.connect(c);
    c.request({ t: "enter", key: guestKey });
    return c;
  }
  function tick(n = 1) {
    for (let i = 0; i < n; i++) t.mock.timers.tick(50);
  }
  function wait(ms: number, ...clients: Client[]) {
    let left = ms;
    while (left > 0) {
      const slice = Math.min(HEARTBEAT_MS, left);
      t.mock.timers.tick(slice);
      left -= slice;
      for (const c of clients) if (c.readyState === 1) c.request({ t: "heartbeat" });
    }
  }
  return { directory, world, connect, tick, wait };
}

function seated(connect: (guestKey: string) => Client, tick: (n?: number) => void, keys: string[]) {
  const clients = keys.map(connect);
  for (const [i, c] of clients.entries()) c.request({ t: "choose", name: `Guest${i}`, index: 1 });
  tick();
  return clients;
}

test("moderator auth fails closed without a secret or allowlist", () => {
  const digest = guestDigest(key("a"));
  const closed = configuredModeration({}, { secret: "", allowlist: [] });
  assert.equal(closed.secret, undefined);
  assert.equal(closed.allowlist.size, 0);
  assert.equal(isModerator({ digest, secret: SECRET, configuredSecret: closed.secret, allowlist: closed.allowlist }), false);
  assert.equal(isModerator({ digest, configuredSecret: SECRET, allowlist: new Set() }), false);
  assert.equal(isModerator({ digest, secret: "wrong", configuredSecret: SECRET, allowlist: new Set() }), false);
  assert.equal(isModerator({ digest, secret: SECRET, configuredSecret: SECRET, allowlist: new Set() }), true);
  assert.equal(secretsEqual(SECRET, SECRET), true);
  assert.equal(secretsEqual(SECRET, "other"), false);
  const listed = parseAllowlist([key("b"), guestDigest(key("c"))]);
  assert.equal(listed.has(guestDigest(key("b"))), true);
  assert.equal(listed.has(guestDigest(key("c"))), true);
  assert.equal(mutedBlocks("challenge"), true);
  assert.equal(mutedBlocks("chat"), true);
  assert.equal(mutedBlocks("meet"), false);
});

test("unauthenticated mute, kick and ban are rejected", t => {
  const { connect, tick } = fixture(t);
  const [a, b] = seated(connect, tick, [key("a"), key("b")]);
  const target = b.last("ready").id;
  a.request({ t: "mute", id: target });
  a.request({ t: "kick", id: target });
  a.request({ t: "ban", id: target });
  a.request({ t: "unmute", id: target });
  a.request({ t: "unban", digest: guestDigest(key("b")) });
  a.request({ t: "modauth" });
  a.request({ t: "kick", id: target, secret: "wrong-secret" });
  assert.equal(b.readyState, 1);
  assert.ok(a.notices().filter(line => line === "Moderator action rejected.").length >= 7);
  b.request({ t: "challenge", id: a.last("ready").id });
  assert.equal(a.last("invite").from, b.last("ready").id);
});

test("allowlisted moderator can act without sending the host secret", t => {
  const digest = guestDigest(key("a"));
  const { connect, tick } = fixture(t, { secret: "", allowlist: [digest] });
  const [a, b] = seated(connect, tick, [key("a"), key("b")]);
  a.request({ t: "kick", id: b.last("ready").id });
  assert.equal(b.readyState, 3);
  assert.equal(b.closeCode, 4006);
  assert.match(a.last("notice").line, /Removed/);
});

test("muted guests can still play PvE and cannot challenge", t => {
  const { connect, tick } = fixture(t);
  const [muted, mod, other] = seated(connect, tick, [key("c"), key("d"), key("e")]);
  mod.request({ t: "mute", id: muted.last("ready").id, secret: SECRET });
  assert.match(mod.last("notice").line, /Muted/);
  assert.match(muted.last("notice").line, /muted/);
  muted.request({ t: "challenge", id: other.last("ready").id });
  assert.equal(muted.last("notice").line, "You are muted and cannot challenge or chat.");
  assert.ok(!other.events.some(e => e.t === "invite"));
  const wild = muted.last("frame").wilds!.find(w => w.id === "-24:56");
  assert.ok(wild, "expected a nearby wild for PvE");
  muted.request({ t: "meet", id: wild.id });
  assert.equal(muted.last("duel").duel.wild, true);
  muted.request({ t: "flee", id: muted.last("duel").duel.id });
  assert.match(muted.last("duel").duel.result!, /slipped away/);
});

test("kick disconnects a guest who can still rejoin with the same key", t => {
  const { connect, tick } = fixture(t);
  const [mod, guest] = seated(connect, tick, [key("d"), key("e")]);
  const kickedKey = key("e");
  mod.request({ t: "kick", id: guest.last("ready").id, secret: SECRET });
  assert.equal(guest.readyState, 3);
  assert.equal(guest.closeCode, 4006);
  tick();
  assert.equal(mod.last("frame").players.length, 1);
  const again = connect(kickedKey);
  assert.equal(again.readyState, 1);
  assert.equal(again.last("ready").journal.name, "Guest1");
});

test("banned guest keys cannot join, including after a host restart", t => {
  const { directory, world, connect, tick } = fixture(t);
  const [mod, guest] = seated(connect, tick, [key("d"), key("f")]);
  const bannedKey = key("f");
  mod.request({ t: "ban", id: guest.last("ready").id, secret: SECRET });
  assert.equal(guest.readyState, 3);
  assert.equal(guest.closeCode, 4005);
  const refused = connect(bannedKey);
  assert.equal(refused.readyState, 3);
  assert.equal(refused.closeCode, 4005);
  assert.ok(!refused.events.some(e => e.t === "ready"));
  const book = JSON.parse(readFileSync(join(directory, "moderation.json"), "utf8")) as { banned: string[] };
  assert.deepEqual(book.banned, [guestDigest(bannedKey)]);
  assert.equal(JSON.stringify(book).includes(bannedKey), false);
  world.stop();
  const restarted = createExpedition({
    directory, seed: "willow-reach", battleSeed: () => 42, moderation: { secret: SECRET, allowlist: [] },
  });
  t.after(() => restarted.stop());
  const again = new Client();
  restarted.connect(again);
  again.request({ t: "enter", key: bannedKey });
  assert.equal(again.readyState, 3);
  assert.equal(again.closeCode, 4005);
  const allowed = new Client();
  restarted.connect(allowed);
  allowed.request({ t: "enter", key: key("d") });
  assert.equal(allowed.readyState, 1);
  assert.ok(allowed.events.some(e => e.t === "ready"));
});

test("ordinary guests can report another trainer without becoming moderators", t => {
  const { directory, connect, tick } = fixture(t);
  const [a, b] = seated(connect, tick, [key("a"), key("b")]);
  a.request({ t: "report", id: b.last("ready").id, reason: "stalling" });
  assert.equal(a.last("notice").line, "Report recorded.");
  a.request({ t: "kick", id: b.last("ready").id });
  assert.equal(a.last("notice").line, "Moderator action rejected.");
  assert.equal(b.readyState, 1);
  assert.equal(existsSync(join(directory, "moderation.json")), true);
  const raw = readFileSync(join(directory, "moderation.json"), "utf8");
  assert.equal(raw.includes(key("a")), false);
  assert.equal(raw.includes(key("b")), false);
  const book = JSON.parse(raw) as { reports: { id: string; from: string; target: string; reason: string; status: string }[] };
  assert.equal(book.reports.length, 1);
  assert.match(book.reports[0]!.id, /^report:/);
  assert.equal(book.reports[0]!.from, guestDigest(key("a")));
  assert.equal(book.reports[0]!.target, guestDigest(key("b")));
  assert.equal(book.reports[0]!.reason, "stalling");
  assert.equal(book.reports[0]!.status, "open");
});

test("moderator can unmute so the guest can challenge again", t => {
  const { directory, connect, tick } = fixture(t);
  const [muted, mod, other] = seated(connect, tick, [key("c"), key("d"), key("e")]);
  assert.equal(mod.last("ready").moderation, true);
  assert.equal(mod.last("ready").moderator, undefined);
  mod.request({ t: "modauth", secret: SECRET });
  assert.equal(mod.last("notice").line, "Moderator tools unlocked.");
  assert.equal(mod.last("moderation").moderator, true);
  mod.request({ t: "mute", id: muted.last("ready").id, secret: SECRET });
  muted.request({ t: "challenge", id: other.last("ready").id });
  assert.equal(muted.last("notice").line, "You are muted and cannot challenge or chat.");
  mod.request({ t: "unmute", id: muted.last("ready").id, secret: SECRET });
  assert.match(mod.last("notice").line, /Unmuted/);
  assert.match(muted.last("notice").line, /unmuted/);
  const book = JSON.parse(readFileSync(join(directory, "moderation.json"), "utf8")) as { muted: string[] };
  assert.deepEqual(book.muted, []);
  muted.request({ t: "challenge", id: other.last("ready").id });
  assert.equal(other.last("invite").from, muted.last("ready").id);
});

test("allowlisted moderator can unmute by digest without the host secret", t => {
  const digest = guestDigest(key("a"));
  const { connect, tick } = fixture(t, { secret: "", allowlist: [digest] });
  const [mod, muted, other] = seated(connect, tick, [key("a"), key("b"), key("c")]);
  assert.equal(mod.last("ready").moderator, true);
  assert.equal(muted.last("ready").moderator, undefined);
  mod.request({ t: "mute", id: muted.last("ready").id });
  muted.request({ t: "challenge", id: other.last("ready").id });
  assert.equal(muted.last("notice").line, "You are muted and cannot challenge or chat.");
  mod.request({ t: "unmute", digest: guestDigest(key("b")) });
  assert.match(mod.last("notice").line, /Unmuted/);
  muted.request({ t: "challenge", id: other.last("ready").id });
  assert.equal(other.last("invite").from, muted.last("ready").id);
});

test("moderator can unban so the guest key can join again, including after restart", t => {
  const { directory, world, connect, tick } = fixture(t);
  const [mod, guest] = seated(connect, tick, [key("d"), key("f")]);
  const bannedKey = key("f");
  const bannedDigest = guestDigest(bannedKey);
  mod.request({ t: "ban", id: guest.last("ready").id, secret: SECRET });
  assert.equal(guest.closeCode, 4005);
  const refused = connect(bannedKey);
  assert.equal(refused.closeCode, 4005);
  mod.request({ t: "unban", digest: bannedDigest });
  assert.equal(mod.last("notice").line, "Moderator action rejected.");
  mod.request({ t: "unban", digest: bannedDigest, secret: SECRET });
  assert.match(mod.last("notice").line, /Unbanned/);
  const book = JSON.parse(readFileSync(join(directory, "moderation.json"), "utf8")) as { banned: string[] };
  assert.deepEqual(book.banned, []);
  const again = connect(bannedKey);
  assert.equal(again.readyState, 1);
  assert.equal(again.last("ready").journal.name, "Guest1");
  world.stop();
  const restarted = createExpedition({
    directory, seed: "willow-reach", battleSeed: () => 42, moderation: { secret: SECRET, allowlist: [] },
  });
  t.after(() => restarted.stop());
  const restored = new Client();
  restarted.connect(restored);
  restored.request({ t: "enter", key: bannedKey });
  assert.equal(restored.readyState, 1);
  assert.ok(restored.events.some(e => e.t === "ready"));
});

test("farm flag appears in the review queue and moderators can list it", t => {
  const { directory, world, tick } = fixture(t);
  const replays = join(directory, "replays");
  const digestA = guestDigest(key("a"));
  const digestB = guestDigest(key("b"));
  for (let i = 0; i < FARM_PAIR_MATCHES; i++) {
    observeHostDuel({
      matchId: `mod-farm-${i + 1}`,
      replayDir: replays,
      p1Digest: digestA,
      p2Digest: digestB,
      result: "p1",
    });
  }
  world.stop();
  const restarted = createExpedition({
    directory, seed: "willow-reach", battleSeed: () => 42, moderation: { secret: SECRET, allowlist: [] },
  });
  t.after(() => restarted.stop());
  const guest = new Client();
  restarted.connect(guest);
  guest.request({ t: "enter", key: key("a") });
  guest.request({ t: "choose", name: "GuestA", index: 1 });
  tick();
  guest.request({ t: "flags" });
  assert.equal(guest.last("notice").line, "Moderator action rejected.");
  assert.equal(guest.events.some(e => e.t === "flags"), false);
  const mod = new Client();
  restarted.connect(mod);
  mod.request({ t: "enter", key: key("c") });
  mod.request({ t: "choose", name: "Mod", index: 1 });
  tick();
  mod.request({ t: "flags", secret: SECRET });
  const listed = mod.last("flags");
  const farm = listed.items.find(item => item.kind === "farm_pair");
  assert.ok(farm, "expected a farm_pair review item");
  assert.equal(farm.status, "open");
  assert.equal(farm.disposition, "review");
  mod.request({ t: "modauth", secret: SECRET });
  assert.equal(mod.last("moderation").reviews?.some(item => item.kind === "farm_pair"), true);
  const book = JSON.parse(readFileSync(join(directory, "moderation.json"), "utf8")) as {
    muted: string[]; banned: string[]; reviews: { kind: string; playerIds: string[] }[];
  };
  assert.deepEqual(book.muted, []);
  assert.deepEqual(book.banned, []);
  assert.equal(book.reviews.some(item => item.kind === "farm_pair"), true);
  assert.equal(JSON.stringify(book).includes(digestA), false);
  assert.equal(JSON.stringify(book).includes(digestB), false);
  assert.equal(JSON.stringify(book).includes(key("a")), false);
  assert.equal(guest.readyState, 1);
});

test("ordinary guests cannot list reports or dismiss review items", t => {
  const { directory, connect, tick } = fixture(t);
  const [a, b] = seated(connect, tick, [key("a"), key("b")]);
  a.request({ t: "report", id: b.last("ready").id, reason: "stalling" });
  const book = JSON.parse(readFileSync(join(directory, "moderation.json"), "utf8")) as {
    reports: { id: string; status: string }[];
  };
  const reportId = book.reports[0]!.id;
  a.request({ t: "flags" });
  a.request({ t: "reports" });
  a.request({ t: "reports", secret: "wrong-secret" });
  a.request({ t: "dismiss", id: "farm-pair:missing" });
  a.request({ t: "dismiss", id: "farm-pair:missing", secret: "wrong-secret" });
  a.request({ t: "dismiss", id: reportId });
  a.request({ t: "dismiss", id: reportId, secret: "wrong-secret" });
  assert.equal(a.events.some(e => e.t === "reports"), false);
  assert.equal(a.events.some(e => e.t === "flags"), false);
  assert.ok(a.notices().filter(line => line === "Moderator action rejected.").length >= 7);
  assert.equal(b.readyState, 1);
  const after = JSON.parse(readFileSync(join(directory, "moderation.json"), "utf8")) as {
    reports: { id: string; status: string }[];
  };
  assert.equal(after.reports[0]!.id, reportId);
  assert.equal(after.reports[0]!.status, "open");
});

test("moderator can list recent reports as digests and dismiss a review without punishing", t => {
  const { directory, world, connect, tick } = fixture(t);
  const [reporter, target, mod] = seated(connect, tick, [key("a"), key("b"), key("c")]);
  reporter.request({ t: "report", id: target.last("ready").id, reason: "stalling" });
  assert.equal(reporter.last("notice").line, "Report recorded.");
  const replays = join(directory, "replays");
  const digestA = guestDigest(key("a"));
  const digestB = guestDigest(key("b"));
  for (let i = 0; i < FARM_PAIR_MATCHES; i++) {
    observeHostDuel({
      matchId: `mod-dismiss-${i + 1}`,
      replayDir: replays,
      p1Digest: digestA,
      p2Digest: digestB,
      result: "p1",
    });
  }
  world.stop();
  const restarted = createExpedition({
    directory, seed: "willow-reach", battleSeed: () => 42, moderation: { secret: SECRET, allowlist: [] },
  });
  t.after(() => restarted.stop());
  const guest = new Client();
  restarted.connect(guest);
  guest.request({ t: "enter", key: key("a") });
  guest.request({ t: "choose", name: "GuestA", index: 1 });
  tick();
  const operator = new Client();
  restarted.connect(operator);
  operator.request({ t: "enter", key: key("c") });
  operator.request({ t: "choose", name: "Mod", index: 1 });
  tick();
  operator.request({ t: "modauth", secret: SECRET });
  const unlocked = operator.last("moderation");
  assert.equal(unlocked.reports?.some(item => item.reason === "stalling"), true);
  assert.equal(unlocked.reports?.every(item => item.from === digestA && item.target === digestB), true);
  operator.request({ t: "reports", secret: SECRET });
  const listedReports = operator.last("reports");
  assert.equal(listedReports.items.some(item => item.reason === "stalling"), true);
  assert.equal(JSON.stringify(listedReports).includes(key("a")), false);
  assert.equal(JSON.stringify(listedReports).includes(key("b")), false);
  operator.request({ t: "flags", secret: SECRET });
  const farm = operator.last("flags").items.find(item => item.kind === "farm_pair");
  assert.ok(farm, "expected a farm_pair review item");
  operator.request({ t: "dismiss", id: farm.id, secret: SECRET });
  assert.equal(operator.last("notice").line, "Review dismissed.");
  assert.equal(operator.last("flags").items.some(item => item.id === farm.id), false);
  assert.equal(operator.last("moderation").reviews?.some(item => item.id === farm.id), false);
  assert.equal(guest.readyState, 1);
  const book = JSON.parse(readFileSync(join(directory, "moderation.json"), "utf8")) as {
    muted: string[]; banned: string[]; reviews: { id: string }[]; reports: { reason: string }[];
  };
  assert.deepEqual(book.muted, []);
  assert.deepEqual(book.banned, []);
  assert.equal(book.reviews.some(item => item.id === farm.id), false);
  assert.equal(book.reports.some(item => item.reason === "stalling"), true);
  restarted.stop();
  const again = createExpedition({
    directory, seed: "willow-reach", battleSeed: () => 42, moderation: { secret: SECRET, allowlist: [] },
  });
  t.after(() => again.stop());
  const restored = new Client();
  again.connect(restored);
  restored.request({ t: "enter", key: key("c") });
  restored.request({ t: "choose", name: "Mod", index: 1 });
  tick();
  restored.request({ t: "flags", secret: SECRET });
  assert.equal(restored.last("flags").items.some(item => item.id === farm.id), false);
  restored.request({ t: "reports", secret: SECRET });
  assert.equal(restored.last("reports").items.some(item => item.reason === "stalling"), true);
});

test("moderator can dismiss a report without punishing and it stays closed after restart", t => {
  const { directory, world, connect, tick } = fixture(t);
  const [reporter, target, mod] = seated(connect, tick, [key("a"), key("b"), key("c")]);
  reporter.request({ t: "report", id: target.last("ready").id, reason: "stalling" });
  reporter.request({ t: "report", id: target.last("ready").id, reason: "second" });
  assert.equal(reporter.last("notice").line, "Report recorded.");
  const digestA = guestDigest(key("a"));
  const digestB = guestDigest(key("b"));
  mod.request({ t: "modauth", secret: SECRET });
  mod.request({ t: "reports", secret: SECRET });
  const listed = mod.last("reports").items;
  const first = listed.find(item => item.reason === "stalling");
  const second = listed.find(item => item.reason === "second");
  assert.ok(first, "expected the first open report");
  assert.ok(second, "expected the second open report");
  assert.equal(first.from, digestA);
  assert.equal(first.target, digestB);
  assert.match(first.id, /^report:/);
  reporter.request({ t: "dismiss", id: first.id });
  assert.equal(reporter.last("notice").line, "Moderator action rejected.");
  mod.request({ t: "dismiss", id: first.id });
  assert.equal(mod.last("notice").line, "Moderator action rejected.");
  mod.request({ t: "dismiss", id: first.id, secret: SECRET });
  assert.equal(mod.last("notice").line, "Report dismissed.");
  assert.equal(mod.last("reports").items.some(item => item.id === first.id), false);
  assert.equal(mod.last("reports").items.some(item => item.id === second.id), true);
  assert.equal(mod.last("moderation").reports?.some(item => item.id === first.id), false);
  assert.equal(mod.last("moderation").reports?.some(item => item.id === second.id), true);
  assert.equal(target.readyState, 1);
  target.request({ t: "challenge", id: reporter.last("ready").id });
  assert.equal(reporter.last("invite").from, target.last("ready").id);
  const book = JSON.parse(readFileSync(join(directory, "moderation.json"), "utf8")) as {
    muted: string[]; banned: string[]; reports: { id: string; reason: string; status: string }[];
  };
  assert.deepEqual(book.muted, []);
  assert.deepEqual(book.banned, []);
  assert.equal(book.reports.find(item => item.id === first.id)?.status, "closed");
  assert.equal(book.reports.find(item => item.id === second.id)?.status, "open");
  assert.equal(JSON.stringify(book).includes(key("a")), false);
  assert.equal(JSON.stringify(book).includes(key("b")), false);
  world.stop();
  const restarted = createExpedition({
    directory, seed: "willow-reach", battleSeed: () => 42, moderation: { secret: SECRET, allowlist: [] },
  });
  t.after(() => restarted.stop());
  const restored = new Client();
  restarted.connect(restored);
  restored.request({ t: "enter", key: key("c") });
  restored.request({ t: "choose", name: "Mod", index: 1 });
  tick();
  restored.request({ t: "reports", secret: SECRET });
  assert.equal(restored.last("reports").items.some(item => item.id === first.id), false);
  assert.equal(restored.last("reports").items.some(item => item.reason === "stalling"), false);
  assert.equal(restored.last("reports").items.some(item => item.id === second.id), true);
  restored.request({ t: "dismiss", id: first.id, secret: SECRET });
  assert.equal(restored.last("notice").line, "Report is not open.");
  const again = JSON.parse(readFileSync(join(directory, "moderation.json"), "utf8")) as {
    muted: string[]; banned: string[]; reports: { id: string; status: string }[];
  };
  assert.deepEqual(again.muted, []);
  assert.deepEqual(again.banned, []);
  assert.equal(again.reports.find(item => item.id === first.id)?.status, "closed");
});
