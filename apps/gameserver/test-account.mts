// F06 — signed handoff, ownership, conflict choice, idempotent import, rollback.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { ExpeditionEvent, Intent } from "@wildloom/protocol";
import {
  accountSavePath, attachAccount, bindingsPath, guestDigest, guestSavePath,
  previewAccountAttach, resolvePlayFile,
} from "./src/account.js";
import { accountHttpResponse } from "./src/accountHttp.js";
import { createExpedition } from "./src/expedition.js";
import { HANDOFF_TTL_MS, signHandoff, verifyHandoff } from "./src/handoff.js";
import { load, serialize } from "./src/save.js";

const SECRET = "f06-test-secret";
const ACCOUNT = "acct_f06_player";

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
  const directory = mkdtempSync(join(tmpdir(), "wildloom-f06-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function key(ch: string) {
  return ch.repeat(64);
}

function writeGuest(directory: string, guestKey: string, save: object) {
  writeFileSync(guestSavePath(directory, guestDigest(guestKey)), JSON.stringify(save));
}

function writeAccount(directory: string, save: object) {
  mkdirSync(join(directory, "accounts"), { recursive: true });
  writeFileSync(accountSavePath(directory, ACCOUNT), JSON.stringify(save));
}

function token(now = Date.now(), user = ACCOUNT) {
  return signHandoff(SECRET, user, now, "ab".repeat(16));
}

const fernGuest = {
  name: "Fern", level: 5, xp: 0, visited: [], seen: ["Bloom"],
  team: [{ seed: 11, element: "Bloom" }],
};
const fernAccount = {
  name: "Fern", level: 7, xp: 12, visited: [], seen: ["Tide"],
  team: [{ seed: 22, element: "Tide" }],
};

test("handoff signatures reject tampering, expiry and the wrong audience", () => {
  const now = 1_700_000_000_000;
  const signed = token(now);
  const claims = verifyHandoff(SECRET, signed, now);
  assert.equal(claims.sub, ACCOUNT);
  assert.equal(claims.aud, "wildloom-expedition-handoff");
  assert.throws(() => verifyHandoff("other-secret", signed, now), /Invalid handoff/);
  const [payload, sig] = signed.split(".");
  assert.throws(() => verifyHandoff(SECRET, `${payload}x.${sig}`, now), /Invalid handoff/);
  assert.throws(() => verifyHandoff(SECRET, signed, now + HANDOFF_TTL_MS), /Expired handoff/);
});

test("preview and attach require the guest key and a signed handoff", t => {
  const directory = fixture(t);
  writeGuest(directory, key("a"), fernGuest);
  const handoff = token();
  assert.throws(() => previewAccountAttach({
    directory, secret: SECRET, guestKey: "nope", handoff,
  }), /guest key/);
  assert.throws(() => previewAccountAttach({
    directory, secret: SECRET, guestKey: key("a"), handoff: "forged.token",
  }), /Invalid handoff/);
  assert.throws(() => attachAccount({
    directory, secret: SECRET, guestKey: key("a"), handoff, confirmOwnership: false,
  }), /Confirm ownership/);
  assert.equal(existsSync(bindingsPath(directory)), false);
  assert.equal(load(guestSavePath(directory, guestDigest(key("a")))).team[0]?.seed, 11);
});

test("same display names never merge collections", t => {
  const directory = fixture(t);
  writeGuest(directory, key("a"), fernGuest);
  writeAccount(directory, fernAccount);
  const preview = previewAccountAttach({
    directory, secret: SECRET, guestKey: key("a"), handoff: token(),
  });
  assert.equal(preview.guest.name, "Fern");
  assert.equal(preview.account.name, "Fern");
  assert.equal(preview.conflict, true);
  assert.equal(preview.needsChoice, true);
  assert.equal(preview.guest.roster[0]?.seed, 11);
  assert.equal(preview.account.roster[0]?.seed, 22);
  assert.throws(() => attachAccount({
    directory, secret: SECRET, guestKey: key("a"), handoff: token(), confirmOwnership: true,
  }), /Choose which collection/);
  const kept = attachAccount({
    directory, secret: SECRET, guestKey: key("a"), handoff: token(),
    confirmOwnership: true, choice: "account",
  });
  assert.equal(kept.kept, "account");
  const account = load(accountSavePath(directory, ACCOUNT));
  assert.equal(account.team.length, 1);
  assert.equal(account.team[0]?.seed, 22);
  assert.equal(account.team[0]?.element, "Tide");
  assert.equal(load(guestSavePath(directory, guestDigest(key("a")))).team[0]?.seed, 11);
});

test("explicit guest choice keeps the guest identities", t => {
  const directory = fixture(t);
  writeGuest(directory, key("b"), fernGuest);
  writeAccount(directory, fernAccount);
  attachAccount({
    directory, secret: SECRET, guestKey: key("b"), handoff: token(),
    confirmOwnership: true, choice: "guest",
  });
  const account = load(accountSavePath(directory, ACCOUNT));
  assert.equal(account.team.length, 1);
  assert.equal(account.team[0]?.seed, 11);
  assert.equal(resolvePlayFile(directory, guestDigest(key("b"))), accountSavePath(directory, ACCOUNT));
});

test("idempotent import does not rewind later account progress", t => {
  const directory = fixture(t);
  writeGuest(directory, key("c"), fernGuest);
  const first = attachAccount({
    directory, secret: SECRET, guestKey: key("c"), handoff: token(), confirmOwnership: true,
  });
  assert.equal(first.idempotent, false);
  const play = accountSavePath(directory, ACCOUNT);
  const progressed = load(play);
  progressed.xp = 40;
  progressed.level = 6;
  writeFileSync(play, serialize(progressed));
  const second = attachAccount({
    directory, secret: SECRET, guestKey: key("c"), handoff: token(), confirmOwnership: true,
  });
  assert.equal(second.idempotent, true);
  const again = load(play);
  assert.equal(again.xp, 40);
  assert.equal(again.level, 6);
  assert.equal(again.team.length, 1);
  assert.equal(again.team[0]?.seed, 11);
});

test("failed attach rolls back account and binding files", t => {
  const directory = fixture(t);
  writeGuest(directory, key("d"), fernGuest);
  writeAccount(directory, fernAccount);
  const beforeAccount = readFileSync(accountSavePath(directory, ACCOUNT), "utf8");
  assert.throws(() => attachAccount({
    directory, secret: SECRET, guestKey: key("d"), handoff: token(),
    confirmOwnership: true, choice: "guest",
    write: (file, data) => {
      if (file.includes("bindings.json")) throw new Error("disk full");
      writeFileSync(file, data, "utf8");
    },
  }), /restored/);
  assert.equal(readFileSync(accountSavePath(directory, ACCOUNT), "utf8"), beforeAccount);
  assert.equal(existsSync(bindingsPath(directory)), false);
  assert.equal(load(guestSavePath(directory, guestDigest(key("d")))).team[0]?.seed, 11);

  const emptyDir = fixture(t);
  writeGuest(emptyDir, key("e"), fernGuest);
  assert.throws(() => attachAccount({
    directory: emptyDir, secret: SECRET, guestKey: key("e"), handoff: token(),
    confirmOwnership: true,
    write: (file) => {
      if (file.includes("accounts")) throw new Error("disk full");
      writeFileSync(file, "{}", "utf8");
    },
  }), /restored/);
  assert.equal(existsSync(accountSavePath(emptyDir, ACCOUNT)), false);
  assert.equal(existsSync(bindingsPath(emptyDir)), false);
});

test("HTTP preview hides guest keys and attach binds the signed account", t => {
  const directory = fixture(t);
  writeGuest(directory, key("f"), fernGuest);
  const preview = accountHttpResponse({
    step: "preview", guestKey: key("f"), handoff: token(),
  }, { directory, secret: SECRET }, "http://localhost:3000");
  assert.equal(preview.status, 200);
  const json = JSON.stringify(preview.body);
  assert.equal(json.includes(key("f")), false);
  assert.equal(json.includes(createHash("sha256").update(key("f")).digest("hex")), false);
  const attached = accountHttpResponse({
    step: "attach", guestKey: key("f"), handoff: token(), confirmOwnership: true,
  }, { directory, secret: SECRET });
  assert.equal(attached.status, 200);
  assert.equal(resolvePlayFile(directory, guestDigest(key("f"))), accountSavePath(directory, ACCOUNT));
});

test("bound guests reload the account collection; unbound guest play still works", t => {
  const directory = fixture(t);
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 100_000 });
  const world = createExpedition({ directory, seed: "willow-reach", battleSeed: () => 42 });
  t.after(() => world.stop());
  writeGuest(directory, key("1"), fernGuest);
  attachAccount({
    directory, secret: SECRET, guestKey: key("1"), handoff: token(), confirmOwnership: true,
  });
  const play = accountSavePath(directory, ACCOUNT);
  const progressed = load(play);
  progressed.name = "Linked";
  writeFileSync(play, serialize(progressed));

  const linked = new Client();
  world.connect(linked);
  linked.request({ t: "enter", key: key("1") });
  assert.equal(linked.last("ready").journal.name, "Linked");
  assert.equal(linked.last("ready").journal.roster[0]?.element, "Bloom");

  const guest = new Client();
  world.connect(guest);
  guest.request({ t: "enter", key: key("2") });
  guest.request({ t: "choose", name: "Una", index: 0 });
  assert.equal(guest.last("journal").journal.name, "Una");
  assert.equal(guest.last("journal").journal.roster.length, 1);
});
