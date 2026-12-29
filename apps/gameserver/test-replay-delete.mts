// Participant replay deletion: guest key in the POST body, stranger reject,
// public replay JSON still free of keys and digests.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import express from "express";
import type { ExpeditionEvent, Intent } from "@wildloom/protocol";
import { guestDigest, guestSavePath } from "./src/account.js";
import {
  ACTIONS, buildTeam, createBattle, resolveTurn,
} from "./src/arcadeBattle.js";
import { createExpedition } from "./src/expedition.js";
import { guestDeleteHttpResponse } from "./src/guestDeleteHttp.js";
import {
  finishReplay, listReplays, loadReplay, readPublicReplay, readReplayParticipants,
  recordTurn, replayParticipantsPath, startReplay, writeReplay, writeReplayParticipants,
} from "./src/replay.js";
import { mountReplayDeleteRoutes, replayDeleteHttpResponse } from "./src/replayDeleteHttp.js";
import { mountReplayRoutes, replayHttpResponse } from "./src/replayHttp.js";

function key(ch: string) {
  return ch.repeat(64);
}

function digestOf(ch: string) {
  return createHash("sha256").update(key(ch)).digest("hex");
}

function fixture(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), "wildloom-replay-delete-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return { directory, replays: join(directory, "replays") };
}

function playRecorded(id: string) {
  const battle = createBattle(11, "Fern", buildTeam(11, "Fern", 5, ["A1", "A2", "A3"], 3),
    "Moss", buildTeam(12, "Moss", 5, ["B1", "B2", "B3"], 3));
  const draft = startReplay(id, battle, "duel");
  for (let n = 0; n < 2 && !battle.over; n++) {
    const a = ACTIONS[n % ACTIONS.length]!;
    const b = ACTIONS[(n + 1) % ACTIONS.length]!;
    resolveTurn(battle, a, b);
    recordTurn(draft, battle, [a, b], [false, false]);
  }
  return finishReplay(draft, "ended", battle.result);
}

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

function playWildMatch(t: TestContext, ch: string) {
  const directory = mkdtempSync(join(tmpdir(), "wildloom-replay-delete-live-"));
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 100_000 });
  const world = createExpedition({ directory, seed: "willow-reach", battleSeed: () => 42 });
  t.after(() => { world.stop(); rmSync(directory, { recursive: true, force: true }); });
  const replays = join(directory, "replays");
  const team = [1, 2, 3].map(seed => ({ seed, element: "MI" as const }));
  writeFileSync(
    join(directory, digestOf(ch) + ".json"),
    JSON.stringify({ name: "Bee", team, level: 5, xp: 99, visited: [], seen: ["MI"] }),
  );
  const guest = new Client();
  world.connect(guest);
  guest.request({ t: "enter", key: key(ch) });
  t.mock.timers.tick(50);
  guest.request({ t: "meet", id: "-24:56" });
  let { duel } = guest.last("duel");
  for (let n = 0; !duel.result && n < 40; n++) {
    if (duel.replacing) {
      const active = duel.mine.findIndex(unit => unit.active);
      let target = -1;
      for (let i = 1; i < duel.mine.length; i++) {
        const idx = (active + i) % duel.mine.length;
        if (duel.mine[idx]!.hp > 0) { target = idx; break; }
      }
      guest.request({ t: "act", id: duel.id, turn: duel.turn, move: "switch", ...(target >= 0 ? { target } : {}) });
    } else {
      guest.request({ t: "act", id: duel.id, turn: duel.turn, move: n % 2 ? "setup" : "strike" });
    }
    duel = guest.last("duel").duel;
  }
  assert.ok(duel.result);
  const files = listReplays(replays);
  assert.equal(files.length, 1);
  return { directory, replays, replay: loadReplay(files[0]!) };
}

function storeIndexedReplay(replays: string, id: string, participants: string[]) {
  const replay = playRecorded(id);
  writeReplayParticipants(replays, replay.id, participants.map(ch => guestDigest(key(ch))));
  writeReplay(replays, replay);
  return replay;
}

test("finished wild match indexes the participant without putting the digest in the public replay", t => {
  const { replays, replay } = playWildMatch(t, "a");
  const json = readFileSync(join(replays, `${replay.id}.json`), "utf8");
  assert.equal(json.includes(key("a")), false);
  assert.equal(json.includes(digestOf("a")), false);
  assert.deepEqual(readReplayParticipants(replays, replay.id), [digestOf("a")]);
  assert.equal(JSON.stringify(readPublicReplay(replays, replay.id)).includes(digestOf("a")), false);
});

test("public replay JSON stays free of guest keys and digests after indexing", t => {
  const { replays } = fixture(t);
  const replay = storeIndexedReplay(replays, "indexed-duel", ["a", "b"]);
  const json = readFileSync(join(replays, `${replay.id}.json`), "utf8");
  assert.equal(json.includes(key("a")), false);
  assert.equal(json.includes(digestOf("a")), false);
  assert.equal(json.includes(digestOf("b")), false);
  assert.deepEqual(readReplayParticipants(replays, replay.id), [digestOf("a"), digestOf("b")]);
  const served = readPublicReplay(replays, replay.id);
  assert.equal(JSON.stringify(served).includes(digestOf("a")), false);
  assert.equal(listReplays(replays).length, 1);
  const http = replayHttpResponse(replay.id, replays);
  assert.equal(http.status, 200);
  assert.equal(JSON.stringify(http.body).includes(digestOf("a")), false);
});

test("participant can delete a replay by id and a stranger is rejected", t => {
  const { directory, replays } = fixture(t);
  const replay = storeIndexedReplay(replays, "participant-duel", ["a", "b"]);
  writeFileSync(guestSavePath(directory, digestOf("a")), JSON.stringify({ name: "Fern" }));

  const stranger = replayDeleteHttpResponse(
    replay.id,
    { guestKey: key("c"), confirm: true },
    replays,
  );
  assert.equal(stranger.status, 403);
  assert.equal(JSON.stringify(stranger.body).includes(key("c")), false);
  assert.equal(JSON.stringify(stranger.body).includes(digestOf("c")), false);
  assert.equal(existsSync(join(replays, `${replay.id}.json`)), true);

  const missingConfirm = replayDeleteHttpResponse(replay.id, { guestKey: key("a") }, replays);
  assert.equal(missingConfirm.status, 400);

  const ok = replayDeleteHttpResponse(
    replay.id,
    { guestKey: key("b"), confirm: true },
    replays,
    "http://localhost:3000",
  );
  assert.equal(ok.status, 200);
  assert.equal((ok.body as { deleted: boolean }).deleted, true);
  const json = JSON.stringify(ok.body);
  assert.equal(json.includes(key("b")), false);
  assert.equal(json.includes(digestOf("b")), false);
  assert.equal(existsSync(join(replays, `${replay.id}.json`)), false);
  assert.equal(existsSync(replayParticipantsPath(replays, replay.id)), false);
  assert.equal(existsSync(guestSavePath(directory, digestOf("a"))), true);
});

test("guest save deletion erases indexed replays that guest played in", t => {
  const { directory, replays } = fixture(t);
  writeFileSync(guestSavePath(directory, digestOf("d")), JSON.stringify({ name: "Moss" }));
  const indexed = storeIndexedReplay(replays, "guest-played", ["d"]);
  const other = playRecorded("legacy-unindexed");
  writeReplay(replays, other);
  const strangerReplay = storeIndexedReplay(replays, "someone-else", ["e"]);

  const result = guestDeleteHttpResponse(
    { guestKey: key("d"), confirm: true },
    { directory, replayDirectory: replays },
  );
  assert.equal(result.status, 200);
  assert.equal((result.body as { deletedReplays: number }).deletedReplays, 1);
  const json = JSON.stringify(result.body);
  assert.equal(json.includes(key("d")), false);
  assert.equal(json.includes(digestOf("d")), false);
  assert.equal(existsSync(join(replays, `${indexed.id}.json`)), false);
  assert.equal(existsSync(join(replays, "legacy-unindexed.json")), true);
  assert.equal(existsSync(join(replays, `${strangerReplay.id}.json`)), true);
});

test("HTTP participant delete removes the public replay; stranger stays rejected", async t => {
  const { replays } = fixture(t);
  const replay = storeIndexedReplay(replays, "http-duel", ["e", "f"]);
  const app = express();
  mountReplayRoutes(app, replays);
  mountReplayDeleteRoutes(app, replays);
  const server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = "http://localhost:3000";
  const url = `http://127.0.0.1:${address.port}/replays/${replay.id}/delete`;

  const stranger = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", Origin: origin },
    body: JSON.stringify({ guestKey: key("1"), confirm: true }),
  });
  assert.equal(stranger.status, 403);
  const strangerBody = await stranger.text();
  assert.equal(strangerBody.includes(key("1")), false);
  assert.equal(strangerBody.includes(digestOf("1")), false);
  assert.equal((await fetch(`http://127.0.0.1:${address.port}/replays/${replay.id}`)).status, 200);

  const ok = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", Origin: origin },
    body: JSON.stringify({ guestKey: key("e"), confirm: true }),
  });
  assert.equal(ok.status, 200);
  const body = await ok.json() as { ok: boolean; deleted: boolean };
  assert.equal(body.deleted, true);
  assert.equal(JSON.stringify(body).includes(key("e")), false);
  assert.equal((await fetch(`http://127.0.0.1:${address.port}/replays/${replay.id}`)).status, 404);
});
