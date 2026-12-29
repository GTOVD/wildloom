// Linked Expedition account-collection deletion. Guest keys and guest saves stay.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { ExpeditionEvent, Intent } from "@wildloom/protocol";
import {
  accountSavePath, attachAccount, boundAccount, deleteAccountCollection,
  guestDigest, guestSavePath,
} from "./src/account.js";
import { accountDeleteHttpResponse } from "./src/accountHttp.js";
import { createExpedition } from "./src/expedition.js";
import { signHandoff } from "./src/handoff.js";
import { load, serialize } from "./src/save.js";

const SECRET = "account-delete-secret";
const ACCOUNT = "acct_delete_player";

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
  const directory = mkdtempSync(join(tmpdir(), "wildloom-account-delete-"));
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

function token(nonce = "aa".repeat(16)) {
  return signHandoff(SECRET, ACCOUNT, Date.now(), nonce);
}

test("account collection delete requires confirm and a signed handoff", t => {
  const directory = fixture(t);
  writeGuest(directory, key("a"), fernGuest);
  attachAccount({
    directory, secret: SECRET, guestKey: key("a"), handoff: token(), confirmOwnership: true,
  });
  const missing = accountDeleteHttpResponse({ handoff: token() }, { directory, secret: SECRET });
  assert.equal(missing.status, 400);
  const bad = accountDeleteHttpResponse({ handoff: "nope", confirm: true }, { directory, secret: SECRET });
  assert.equal(bad.status, 401);
  assert.equal(existsSync(accountSavePath(directory, ACCOUNT)), true);
});

test("HTTP delete unbinds guests, removes the account save, and keeps guest files", t => {
  const directory = fixture(t);
  writeGuest(directory, key("b"), fernGuest);
  attachAccount({
    directory, secret: SECRET, guestKey: key("b"), handoff: token("bb".repeat(16)), confirmOwnership: true,
  });
  const digest = guestDigest(key("b"));
  const result = accountDeleteHttpResponse(
    { handoff: token("cc".repeat(16)), confirm: true },
    { directory, secret: SECRET },
    "http://localhost:3000",
  );
  assert.equal(result.status, 200);
  const json = JSON.stringify(result.body);
  assert.equal(json.includes(ACCOUNT), false);
  assert.equal(json.includes(key("b")), false);
  assert.equal(json.includes(digest), false);
  assert.equal((result.body as { deletedAccountSave: boolean }).deletedAccountSave, true);
  assert.equal((result.body as { unboundGuests: number }).unboundGuests, 1);
  assert.equal(existsSync(accountSavePath(directory, ACCOUNT)), false);
  assert.equal(boundAccount(directory, digest), undefined);
  assert.equal(existsSync(guestSavePath(directory, digest)), true);
});

test("unbound guest play still works after the account collection is deleted", t => {
  const directory = fixture(t);
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 100_000 });
  const world = createExpedition({ directory, seed: "willow-reach", battleSeed: () => 42 });
  t.after(() => world.stop());
  writeGuest(directory, key("c"), fernGuest);
  attachAccount({
    directory, secret: SECRET, guestKey: key("c"), handoff: token("dd".repeat(16)), confirmOwnership: true,
  });
  const play = accountSavePath(directory, ACCOUNT);
  const progressed = load(play);
  progressed.name = "Linked";
  writeFileSync(play, serialize(progressed));

  const linked = new Client();
  world.connect(linked);
  linked.request({ t: "enter", key: key("c") });
  assert.equal(linked.last("ready").journal.name, "Linked");

  const deleted = accountDeleteHttpResponse(
    { handoff: token("ee".repeat(16)), confirm: true },
    {
      directory,
      secret: SECRET,
      beforeDelete: digest => world.assertAccountIdle(digest),
      afterDelete: digest => world.adoptAccount(digest),
    },
  );
  assert.equal(deleted.status, 200);
  assert.equal(linked.last("journal").journal.name, "Fern");

  const guest = new Client();
  world.connect(guest);
  guest.request({ t: "enter", key: key("d") });
  guest.request({ t: "choose", name: "Una", index: 0 });
  assert.equal(guest.last("journal").journal.name, "Una");
  assert.equal(guest.last("journal").journal.roster.length, 1);
});

test("deleteAccountCollection is a no-op account-file miss after a first delete", t => {
  const directory = fixture(t);
  const first = deleteAccountCollection({
    directory, secret: SECRET, handoff: token("ff".repeat(16)), confirm: true,
  });
  assert.equal(first.deletedAccountSave, false);
  assert.equal(first.unboundGuests, 0);
});
