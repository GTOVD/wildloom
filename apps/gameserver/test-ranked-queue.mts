// F09 host queue sits behind the F10 ranked gate.
// Ranked stays off. Queue intents are rejected while rankedLive() is false.
// Tests may stub rankedLive; the production gate stays closed.
// Run from apps/gameserver: node --import tsx --test test-ranked-queue.mts
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { HEARTBEAT_MS, PREVIEW_MS, RESUME_GRACE_MS, type ExpeditionEvent, type Intent } from "@wildloom/protocol";
import { emptyRatedPlayer } from "@wildloom/rating";
import { guestDigest } from "./src/account.js";
import { createExpedition } from "./src/expedition.js";
import { RANKED_QUEUE_CLOSED } from "./src/rankedQueue.js";
import { rankedLive } from "./src/rankedGate.js";
import { createFileRatingStore } from "./src/ratingStore.js";
import { ratingPlayerId } from "./src/ratingHttp.js";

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
  notices() {
    return this.events.filter((e): e is Extract<ExpeditionEvent, { t: "notice" }> => e.t === "notice").map(e => e.line);
  }
  queues() {
    return this.events.filter((e): e is Extract<ExpeditionEvent, { t: "queue" }> => e.t === "queue");
  }
}

function nextLivingIndex(mine: { active: boolean; hp: number }[]) {
  const active = mine.findIndex(unit => unit.active);
  for (let i = 1; i < mine.length; i++) {
    const idx = (active + i) % mine.length;
    if (mine[idx]!.hp > 0) return idx;
  }
  return -1;
}

function playAct(client: Client, move: "strike" | "guard" | "setup" | "switch") {
  const duel = client.last("duel").duel;
  if (duel.result) return duel;
  if (duel.replacing) {
    const target = nextLivingIndex(duel.mine);
    client.request({ t: "act", id: duel.id, turn: duel.turn, move: "switch", ...(target >= 0 ? { target } : {}) });
    return client.last("duel").duel;
  }
  if (duel.waiting) return duel;
  client.request({ t: "act", id: duel.id, turn: duel.turn, move });
  return client.last("duel").duel;
}

function lockShortLineup(a: Client, b: Client) {
  const id = a.last("lineup").lineup.id;
  a.request({ t: "ready", id });
  b.request({ t: "ready", id });
}

function lockBotLineup(client: Client) {
  const lineup = client.last("lineup").lineup;
  assert.equal(lineup.rival, "Calibration bot");
  assert.equal(lineup.rivalLocked, true);
  client.request({ t: "ready", id: lineup.id });
}

async function finishFriendly(a: Client, b: Client) {
  for (let n = 0; n < 80; n++) {
    const left = a.last("duel").duel;
    const right = b.last("duel").duel;
    if (left.result || right.result) return left.result ? left : right;
    playAct(a, n % 2 ? "setup" : "strike");
    playAct(b, n % 2 ? "guard" : "strike");
  }
  assert.fail("ranked duel did not finish");
}

async function finishBot(client: Client) {
  if (!client.events.some(event => event.t === "duel")) lockBotLineup(client);
  for (let n = 0; n < 80; n++) {
    const duel = client.last("duel").duel;
    if (duel.result) return duel;
    playAct(client, n % 2 ? "setup" : "strike");
  }
  assert.fail("calibration-bot duel did not finish");
}

function fixture(t: TestContext, extra: { rankedLive?: boolean; ratingStore?: boolean } = {}) {
  const directory = mkdtempSync(join(tmpdir(), "wildloom-ranked-queue-"));
  const ratings = extra.ratingStore ? mkdtempSync(join(tmpdir(), "wildloom-ranked-queue-ratings-")) : undefined;
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 100_000 });
  const store = ratings ? createFileRatingStore(ratings) : undefined;
  const world = createExpedition({
    directory,
    seed: "willow-reach",
    battleSeed: () => 42,
    ...(extra.rankedLive === undefined ? {} : { rankedLive: extra.rankedLive }),
    ...(store ? { ratingStore: store } : {}),
  });
  t.after(() => {
    world.stop();
    rmSync(directory, { recursive: true, force: true });
    if (ratings) rmSync(ratings, { recursive: true, force: true });
  });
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
      const slice = Math.min(HEARTBEAT_MS, left);
      t.mock.timers.tick(slice);
      left -= slice;
      for (const c of clients) if (c.readyState === 1) c.request({ t: "heartbeat" });
    }
  }
  return { world, connect, tick, wait, ratings };
}

function seated(connect: (key: string) => Client, tick: (n?: number) => void, keys: string[]) {
  const clients = keys.map(connect);
  for (const [i, c] of clients.entries()) c.request({ t: "choose", name: `Guest${i}`, index: 1 });
  tick();
  return clients;
}

async function flush() {
  await Promise.resolve();
  await Promise.resolve();
}

async function flushIo() {
  await flush();
  await new Promise(resolve => setImmediate(resolve));
  await flush();
}

test("rankedLive stays false on this tree", () => {
  assert.equal(rankedLive(), false);
  assert.equal(rankedLive("1"), false);
});

test("ranked-off host rejects queue intents with a closed notice", async (t) => {
  const { connect, tick } = fixture(t);
  const [guest] = seated(connect, tick, ["a"]);
  guest.request({ t: "queue" });
  guest.request({ t: "queuePreview" });
  guest.request({ t: "queueLeave" });
  await flush();
  tick();
  assert.deepEqual(guest.queues(), []);
  assert.ok(guest.notices().includes(RANKED_QUEUE_CLOSED));
  assert.equal(guest.notices().filter(line => line === RANKED_QUEUE_CLOSED).length, 3);
});

test("EXPEDITION_RANKED=1 still rejects the queue while the gate fails", async (t) => {
  const previous = process.env.EXPEDITION_RANKED;
  process.env.EXPEDITION_RANKED = "1";
  t.after(() => {
    if (previous === undefined) delete process.env.EXPEDITION_RANKED;
    else process.env.EXPEDITION_RANKED = previous;
  });
  assert.equal(rankedLive(), false);
  const { connect, tick } = fixture(t);
  const [guest] = seated(connect, tick, ["b"]);
  guest.request({ t: "queue" });
  await flush();
  tick();
  assert.deepEqual(guest.queues(), []);
  assert.ok(guest.notices().includes(RANKED_QUEUE_CLOSED));
});

test("ranked-off rejection leaves nearby friendly duels available and unrated", async (t) => {
  const { world, connect, tick } = fixture(t, { ratingStore: true });
  const [left, right] = seated(connect, tick, ["c", "d"]);
  left.request({ t: "queue" });
  await flush();
  assert.ok(left.notices().includes(RANKED_QUEUE_CLOSED));
  left.request({ t: "challenge", id: right.last("ready").id });
  tick();
  assert.ok(right.events.some(event => event.t === "invite"));
  right.request({ t: "accept", id: right.last("invite").from });
  lockShortLineup(left, right);
  const finished = await finishFriendly(left, right);
  assert.ok(finished.result);
  const alice = ratingPlayerId(guestDigest("c".repeat(64)));
  const bob = ratingPlayerId(guestDigest("d".repeat(64)));
  assert.deepEqual(await world.inspectRating(alice), emptyRatedPlayer());
  assert.deepEqual(await world.inspectRating(bob), emptyRatedPlayer());
  assert.equal(await world.inspectSettlement(finished.id), undefined);
});

test("live ranked queue preview shows wait, then stakes after a pairing", async (t) => {
  const { connect, tick, wait } = fixture(t, { rankedLive: true });
  const [left, right] = seated(connect, tick, ["e", "f"]);
  left.request({ t: "queue" });
  await flush();
  tick();
  const waiting = left.last("queue").preview;
  assert.equal(waiting.opponent, null);
  assert.equal(waiting.stakes, null);
  assert.equal(typeof waiting.waitMs, "number");
  wait(1_000, left);
  left.request({ t: "queuePreview" });
  await flush();
  const refreshed = left.last("queue").preview;
  assert.ok(refreshed.waitMs >= 1_000);
  assert.equal(refreshed.stakes, null);
  right.request({ t: "queue" });
  await flush();
  tick();
  const leftMatch = left.last("queue").preview;
  const rightMatch = right.last("queue").preview;
  assert.ok(leftMatch.opponent);
  assert.ok(leftMatch.stakes);
  assert.equal(leftMatch.stakes.placementGame, 1);
  assert.ok(rightMatch.opponent);
  assert.ok(rightMatch.stakes);
  assert.equal(rightMatch.stakes.placementGame, 1);
  assert.ok(leftMatch.waitMs >= 1_000);
  assert.ok(left.events.some(event => event.t === "lineup"));
  assert.ok(right.events.some(event => event.t === "lineup"));
});

test("live ranked pairing starts a duel on the existing path", async (t) => {
  const { connect, tick } = fixture(t, { rankedLive: true });
  const [left, right] = seated(connect, tick, ["0", "1"]);
  left.request({ t: "queue" });
  await flush();
  right.request({ t: "queue" });
  await flush();
  tick();
  assert.ok(left.last("queue").preview.opponent);
  assert.ok(left.last("queue").preview.stakes);
  lockShortLineup(left, right);
  assert.equal(left.last("duel").duel.turn, 0);
  assert.equal(right.last("duel").duel.turn, 0);
  assert.equal(left.last("duel").duel.result, undefined);
});

test("live ranked pairing settles ratings only when rankedLive is stubbed true", async (t) => {
  const { world, connect, tick } = fixture(t, { rankedLive: true, ratingStore: true });
  const [left, right] = seated(connect, tick, ["2", "3"]);
  left.request({ t: "queue" });
  await flushIo();
  right.request({ t: "queue" });
  await flushIo();
  tick();
  lockShortLineup(left, right);
  const finished = await finishFriendly(left, right);
  assert.ok(finished.result);
  const ivy = ratingPlayerId(guestDigest("2".repeat(64)));
  const jade = ratingPlayerId(guestDigest("3".repeat(64)));
  const ivyRating = await world.inspectRating(ivy);
  const jadeRating = await world.inspectRating(jade);
  assert.equal(ivyRating.phase, "placement");
  assert.equal(jadeRating.phase, "placement");
  if (ivyRating.phase === "placement") assert.equal(ivyRating.games.length, 1);
  if (jadeRating.phase === "placement") assert.equal(jadeRating.games.length, 1);
  const receipt = await world.inspectSettlement(finished.id);
  assert.equal(receipt?.matchId, finished.id);
});

test("reconnect within grace resumes a live queue ticket", async (t) => {
  const { connect, tick, wait } = fixture(t, { rankedLive: true });
  const [guest] = seated(connect, tick, ["4"]);
  guest.request({ t: "queue" });
  await flush();
  tick();
  const waiting = guest.last("queue").preview;
  assert.equal(waiting.opponent, null);
  const id = guest.last("ready").id;
  guest.close();
  tick();
  wait(RESUME_GRACE_MS - 1_000);
  const again = connect("4");
  assert.equal(again.last("ready").id, id);
  const resumed = again.last("queue").preview;
  assert.equal(resumed.opponent, null);
  assert.equal(resumed.stakes, null);
  assert.ok(resumed.waitMs >= RESUME_GRACE_MS - 1_000);
  again.request({ t: "queuePreview" });
  await flush();
  assert.equal(again.last("queue").preview.opponent, null);
  assert.ok(!again.notices().includes("You are not in the ranked queue."));
});

test("reconnect after grace does not resume a queue ticket", async (t) => {
  const { connect, tick, wait } = fixture(t, { rankedLive: true });
  const [guest] = seated(connect, tick, ["5"]);
  guest.request({ t: "queue" });
  await flush();
  tick();
  guest.close();
  wait(RESUME_GRACE_MS);
  tick();
  const again = connect("5");
  assert.deepEqual(again.queues(), []);
  again.request({ t: "queuePreview" });
  await flush();
  assert.ok(again.notices().includes("You are not in the ranked queue."));
});

test("ranked-off reconnect does not open a queue ticket", async (t) => {
  const { connect, tick, wait } = fixture(t);
  const [guest] = seated(connect, tick, ["6"]);
  guest.request({ t: "queue" });
  await flush();
  assert.ok(guest.notices().includes(RANKED_QUEUE_CLOSED));
  guest.close();
  tick();
  wait(1_000);
  const again = connect("6");
  assert.deepEqual(again.queues(), []);
  again.request({ t: "queue" });
  await flush();
  assert.ok(again.notices().includes(RANKED_QUEUE_CLOSED));
  assert.deepEqual(again.queues(), []);
});

test("ranked-off wait does not start a calibration-bot duel", async (t) => {
  const { connect, tick, wait } = fixture(t);
  const [guest] = seated(connect, tick, ["7"]);
  guest.request({ t: "queue" });
  await flush();
  wait(20_000, guest);
  tick();
  assert.ok(guest.notices().includes(RANKED_QUEUE_CLOSED));
  assert.deepEqual(guest.queues(), []);
  assert.equal(guest.events.some(event => event.t === "duel"), false);
  assert.equal(guest.events.some(event => event.t === "lineup"), false);
});

test("two live placers still match each other before a calibration bot", async (t) => {
  const { connect, tick } = fixture(t, { rankedLive: true });
  const [left, right] = seated(connect, tick, ["8", "9"]);
  left.request({ t: "queue" });
  await flush();
  right.request({ t: "queue" });
  await flush();
  tick();
  assert.equal(left.last("queue").preview.opponent?.kind, "human");
  assert.equal(right.last("queue").preview.opponent?.kind, "human");
  assert.ok(left.events.some(event => event.t === "lineup"));
  assert.ok(right.events.some(event => event.t === "lineup"));
  assert.equal(left.events.some(event => event.t === "duel"), false);
});

test("live calibration-bot pairing opens team preview before a duel against the bot", async (t) => {
  const { connect, tick, wait } = fixture(t, { rankedLive: true });
  const [guest] = seated(connect, tick, ["a"]);
  guest.request({ t: "queue" });
  await flush();
  tick();
  wait(19_000, guest);
  assert.equal(guest.last("queue").preview.opponent, null);
  assert.equal(guest.events.some(event => event.t === "duel"), false);
  assert.equal(guest.events.some(event => event.t === "lineup"), false);
  wait(1_000, guest);
  tick();
  const preview = guest.last("queue").preview;
  assert.equal(preview.opponent?.kind, "calibration-bot");
  assert.ok(preview.stakes);
  assert.equal(preview.stakes.placementGame, 1);
  const lineup = guest.last("lineup").lineup;
  assert.equal(lineup.rival, "Calibration bot");
  assert.equal(lineup.rivalLocked, true);
  assert.equal(lineup.bring, 1);
  assert.equal(lineup.mine.length, 1);
  assert.equal(lineup.theirs.length, 1);
  assert.equal(guest.events.some(event => event.t === "duel"), false);
  guest.request({ t: "act", id: lineup.id, turn: 0, move: "strike" });
  assert.equal(guest.events.some(event => event.t === "duel"), false);
  lockBotLineup(guest);
  const duel = guest.last("duel").duel;
  assert.equal(duel.rival, "Calibration bot");
  assert.equal(duel.wild, false);
  assert.equal(duel.turn, 0);
  assert.equal(duel.result, undefined);
  playAct(guest, "strike");
  const after = guest.last("duel").duel;
  assert.ok(after.turn >= 1 || after.result);
});

test("declining a live calibration-bot team preview cancels before any turn", async (t) => {
  const { connect, tick, wait } = fixture(t, { rankedLive: true });
  const [guest] = seated(connect, tick, ["c"]);
  guest.request({ t: "queue" });
  await flush();
  wait(20_000, guest);
  tick();
  const lineup = guest.last("lineup").lineup;
  guest.request({ t: "decline", id: lineup.id });
  assert.match(guest.last("lineup").lineup.result!, /declined|No turn/);
  assert.equal(guest.events.some(event => event.t === "duel"), false);
});

test("live calibration-bot team preview timeout cancels before any turn", async (t) => {
  const { connect, tick, wait } = fixture(t, { rankedLive: true });
  const [guest] = seated(connect, tick, ["d"]);
  guest.request({ t: "queue" });
  await flush();
  wait(20_000, guest);
  tick();
  assert.ok(guest.last("lineup").lineup.id);
  wait(PREVIEW_MS, guest);
  tick();
  assert.match(guest.last("lineup").lineup.result!, /timed out/);
  assert.equal(guest.events.some(event => event.t === "duel"), false);
});

test("live calibration-bot duel settles a placement game only when rankedLive is stubbed true", async (t) => {
  const { world, connect, tick, wait, ratings } = fixture(t, { rankedLive: true, ratingStore: true });
  const [guest] = seated(connect, tick, ["b"]);
  guest.request({ t: "queue" });
  await flushIo();
  wait(20_000, guest);
  tick();
  const preview = guest.last("queue").preview;
  assert.equal(preview.opponent?.kind, "calibration-bot");
  const botId = preview.opponent?.playerId;
  const published = preview.opponent?.publicRating;
  assert.ok(botId);
  assert.equal(typeof published, "number");
  assert.ok(guest.events.some(event => event.t === "lineup"));
  assert.equal(guest.events.some(event => event.t === "duel"), false);
  const finished = await finishBot(guest);
  assert.ok(finished.result);
  await flushIo();
  const player = ratingPlayerId(guestDigest("b".repeat(64)));
  const rating = await world.inspectRating(player);
  assert.equal(rating.phase, "placement");
  if (rating.phase === "placement") {
    assert.equal(rating.games.length, 1);
    assert.equal(rating.games[0]?.opponentRating, published);
  }
  const receipt = await world.inspectSettlement(finished.id);
  assert.equal(receipt?.matchId, finished.id);
  assert.equal(receipt?.opponentId, botId);
  assert.equal(receipt?.opponentBefore.phase, "established");
  if (receipt?.opponentBefore.phase === "established") {
    assert.equal(receipt.opponentBefore.rating, published);
  }
  assert.deepEqual(receipt?.opponentAfter, receipt?.opponentBefore);
  assert.deepEqual(await world.inspectRating(botId), emptyRatedPlayer());
  assert.ok(ratings);
  const snapshot = JSON.parse(readFileSync(join(ratings, "ratings.json"), "utf8")) as {
    ratings: Array<{ playerId: string }>;
  };
  assert.equal(snapshot.ratings.some(row => row.playerId === botId), false);
  assert.equal(snapshot.ratings.some(row => row.playerId === player), true);
});

test("ranked-off host does not settle a calibration-bot placement", async (t) => {
  const { world, connect, tick, wait } = fixture(t, { ratingStore: true });
  const [guest] = seated(connect, tick, ["c"]);
  guest.request({ t: "queue" });
  await flushIo();
  wait(20_000, guest);
  tick();
  assert.ok(guest.notices().includes(RANKED_QUEUE_CLOSED));
  assert.equal(guest.events.some(event => event.t === "duel"), false);
  const player = ratingPlayerId(guestDigest("c".repeat(64)));
  assert.deepEqual(await world.inspectRating(player), emptyRatedPlayer());
  assert.deepEqual(await world.inspectRating("cal-1500"), emptyRatedPlayer());
});

test("rankedLive stays false after stubbed calibration-bot coverage", () => {
  assert.equal(rankedLive(), false);
  assert.equal(rankedLive("1"), false);
});
