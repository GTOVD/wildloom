// Guest-key deletion: POST body only, drop live session without rewrite, unbind.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { ExpeditionEvent, Intent } from "@wildloom/protocol";
import {
  accountSavePath, attachAccount, bindingsPath, boundAccount, guestDigest, guestSavePath,
} from "./src/account.js";
import { createExpedition } from "./src/expedition.js";
import { deleteGuestSave } from "./src/guestDelete.js";
import { guestDeleteHttpResponse } from "./src/guestDeleteHttp.js";
import { signHandoff } from "./src/handoff.js";
import { load, serialize } from "./src/save.js";

const SECRET = "privacy-delete-secret";
const ACCOUNT = "acct_privacy_player";

class Client extends EventEmitter {
  readyState = 1;
  bufferedAmount = 0;
  events: ExpeditionEvent[] = [];
  closed?: { code: number; reason: string };
  send(text: string) { this.events.push(JSON.parse(text)); }
  close(code = 1000, reason = "") {
    this.readyState = 3;
    this.closed = { code, reason };
    this.emit("close");
  }
  request(intent: Intent) { this.emit("message", Buffer.from(JSON.stringify(intent))); }
  last<T extends ExpeditionEvent["t"]>(t: T) {
    const event = this.events.findLast(e => e.t === t);
    assert.ok(event, `expected ${t}`);
    return event as Extract<ExpeditionEvent, { t: T }>;
  }
}

function fixture(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), "wildloom-privacy-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function key(ch: string) {
  return ch.repeat(64);
}

const fernGuest = {
  name: "Fern", level: 5, xp: 0, visited: [], seen: ["FL"],
  team: [{ seed: 7, element: "FL" }],
};

function writeGuest(directory: string, guestKey: string, save: object) {
  writeFileSync(guestSavePath(directory, guestDigest(guestKey)), JSON.stringify(save));
}

test("delete requires confirm and a 64-hex guest key in the body", t => {
  const directory = fixture(t);
  writeGuest(directory, key("a"), fernGuest);
  const missing = guestDeleteHttpResponse({ guestKey: key("a") }, { directory });
  assert.equal(missing.status, 400);
  const bad = guestDeleteHttpResponse({ guestKey: "nope", confirm: true }, { directory });
  assert.equal(bad.status, 400);
  assert.equal(existsSync(guestSavePath(directory, guestDigest(key("a")))), true);
});

test("HTTP delete removes the guest save and never returns the key or digest", t => {
  const directory = fixture(t);
  writeGuest(directory, key("b"), fernGuest);
  const digest = guestDigest(key("b"));
  const result = guestDeleteHttpResponse(
    { guestKey: key("b"), confirm: true },
    { directory },
    "http://localhost:3000",
  );
  assert.equal(result.status, 200);
  const json = JSON.stringify(result.body);
  assert.equal(json.includes(key("b")), false);
  assert.equal(json.includes(digest), false);
  assert.equal((result.body as { deletedGuestSave: boolean }).deletedGuestSave, true);
  assert.equal(existsSync(guestSavePath(directory, digest)), false);
  const again = guestDeleteHttpResponse({ guestKey: key("b"), confirm: true }, { directory });
  assert.equal(again.status, 200);
  assert.equal((again.body as { deletedGuestSave: boolean }).deletedGuestSave, false);
});

test("linked guest unbinds and deletes the account save when no other guest remains", t => {
  const directory = fixture(t);
  writeGuest(directory, key("c"), fernGuest);
  attachAccount({
    directory, secret: SECRET, guestKey: key("c"),
    handoff: signHandoff(SECRET, ACCOUNT, Date.now(), "cd".repeat(16)),
    confirmOwnership: true,
  });
  assert.equal(boundAccount(directory, guestDigest(key("c"))), ACCOUNT);
  assert.equal(existsSync(accountSavePath(directory, ACCOUNT)), true);
  const result = deleteGuestSave({ directory, guestKey: key("c"), confirm: true });
  assert.equal(result.unboundAccount, true);
  assert.equal(result.deletedAccountSave, true);
  assert.equal(boundAccount(directory, guestDigest(key("c"))), undefined);
  assert.equal(existsSync(accountSavePath(directory, ACCOUNT)), false);
  assert.equal(existsSync(bindingsPath(directory)), true);
});

test("second bound guest keeps the shared account save", t => {
  const directory = fixture(t);
  writeGuest(directory, key("d"), fernGuest);
  writeGuest(directory, key("e"), { ...fernGuest, name: "Other" });
  const token = (nonce: string) => signHandoff(SECRET, ACCOUNT, Date.now(), nonce);
  attachAccount({
    directory, secret: SECRET, guestKey: key("d"), handoff: token("11".repeat(16)), confirmOwnership: true,
  });
  attachAccount({
    directory, secret: SECRET, guestKey: key("e"), handoff: token("22".repeat(16)),
    confirmOwnership: true, choice: "account",
  });
  const result = deleteGuestSave({ directory, guestKey: key("d"), confirm: true });
  assert.equal(result.unboundAccount, true);
  assert.equal(result.deletedAccountSave, false);
  assert.equal(existsSync(accountSavePath(directory, ACCOUNT)), true);
  assert.equal(boundAccount(directory, guestDigest(key("e"))), ACCOUNT);
});

test("live guest is dropped without rewriting the deleted save", t => {
  const directory = fixture(t);
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 100_000 });
  const world = createExpedition({ directory, seed: "willow-reach", battleSeed: () => 42 });
  t.after(() => world.stop());
  const guest = new Client();
  world.connect(guest);
  guest.request({ t: "enter", key: key("f") });
  guest.request({ t: "choose", name: "Fern", index: 0 });
  const file = guestSavePath(directory, guestDigest(key("f")));
  assert.equal(existsSync(file), true);
  assert.equal(load(file).name, "Fern");

  const result = guestDeleteHttpResponse(
    { guestKey: key("f"), confirm: true },
    { directory, forgetGuest: digest => world.forgetGuest(digest) },
  );
  assert.equal(result.status, 200);
  assert.equal(guest.closed?.code, 4004);
  assert.equal(existsSync(file), false);

  guest.request({ t: "retry" });
  t.mock.timers.tick(50);
  assert.equal(existsSync(file), false);

  const again = new Client();
  world.connect(again);
  again.request({ t: "enter", key: key("f") });
  assert.equal(again.last("ready").journal.roster.length, 0);
  assert.equal(existsSync(file), false);
});

test("response JSON cannot include a digest even if a save existed", t => {
  const directory = fixture(t);
  mkdirSync(directory, { recursive: true });
  writeGuest(directory, key("1"), fernGuest);
  const digest = createHash("sha256").update(key("1")).digest("hex");
  const progressed = load(guestSavePath(directory, digest));
  progressed.name = "Named";
  writeFileSync(guestSavePath(directory, digest), serialize(progressed));
  const result = guestDeleteHttpResponse({ guestKey: key("1"), confirm: true }, { directory });
  assert.equal(JSON.stringify(result.body).includes(digest), false);
});
