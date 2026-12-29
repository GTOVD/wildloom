import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { ExpeditionEvent, Intent } from "@wildloom/protocol";

test("real /expedition upgrade: guest pair → invitation → secret actions → disconnect", { timeout: 20000 }, async t => {
  const directory = mkdtempSync(join(tmpdir(), "wildloom-wire-"));
  const child = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], {
    cwd: import.meta.dirname,
    env: { ...process.env, EXPEDITION_SAVES: directory, WORLD_SEED: "willow-reach", COLYSEUS_PORT: "0", IO_PORT: "0" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const clients: WebSocket[] = [];
  t.after(async () => {
    clients.forEach(c => c.close());
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, "exit");
      child.kill("SIGKILL");
      await exited;
    }
    rmSync(directory, { recursive: true, force: true });
  });
  const port = await new Promise<number>((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", code => reject(new Error(`Test host quit: ${code}`)));
    let lines = "";
    child.stdout.on("data", chunk => {
      lines += chunk.toString();
      const found = lines.match(/gameserver listening on :(\d+)/);
      if (found) resolve(Number(found[1]));
    });
  });
  assert.ok(port > 0);
  async function guest(key: string) {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/expedition`);
    clients.push(ws);
    const events: ExpeditionEvent[] = [];
    ws.addEventListener("message", evt => events.push(JSON.parse(evt.data)));
    async function take<T extends ExpeditionEvent["t"]>(tag: T, condition: (e: Extract<ExpeditionEvent, { t: T }>) => boolean = () => true) {
      type Requested = Extract<ExpeditionEvent, { t: T }>;
      for (;;) {
        const index = events.findIndex(e => e.t === tag && condition(e as Requested));
        if (index >= 0) return events.splice(0, index + 1).at(-1) as Requested;
        await once(ws, "message", { signal: AbortSignal.timeout(4000) });
      }
    }
    const send = (intent: Intent) => ws.send(JSON.stringify(intent));
    await once(ws, "open", { signal: AbortSignal.timeout(4000) });
    send({ t: "enter", key: key.repeat(64) });
    const { id, options } = await take("ready");
    send({ t: "choose", index: 1, name: key });
    assert.deepEqual((await take("journal")).journal.roster, [options[1]]);
    return { ws, id, take, send };
  }
  async function resume(key: string) {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/expedition`);
    clients.push(ws);
    const events: ExpeditionEvent[] = [];
    ws.addEventListener("message", evt => events.push(JSON.parse(evt.data)));
    async function take<T extends ExpeditionEvent["t"]>(tag: T, condition: (e: Extract<ExpeditionEvent, { t: T }>) => boolean = () => true) {
      type Requested = Extract<ExpeditionEvent, { t: T }>;
      for (;;) {
        const index = events.findIndex(e => e.t === tag && condition(e as Requested));
        if (index >= 0) return events.splice(0, index + 1).at(-1) as Requested;
        await once(ws, "message", { signal: AbortSignal.timeout(4000) });
      }
    }
    const send = (intent: Intent) => ws.send(JSON.stringify(intent));
    await once(ws, "open", { signal: AbortSignal.timeout(4000) });
    send({ t: "enter", key: key.repeat(64) });
    const ready = await take("ready");
    return { ws, id: ready.id, take, send, journal: ready.journal };
  }
  const a = await guest("a"), b = await guest("b");
  await a.take("frame", f => f.players.length === 2);
  a.send({ t: "challenge", id: b.id });
  assert.equal((await b.take("invite")).from, a.id);
  b.send({ t: "accept", id: a.id });
  const lineupId = (await a.take("lineup")).lineup.id;
  assert.equal((await b.take("lineup")).lineup.id, lineupId);
  a.send({ t: "ready", id: lineupId });
  b.send({ t: "ready", id: lineupId });
  const { id } = (await a.take("duel")).duel;
  assert.equal((await b.take("duel")).duel.id, id);
  b.send({ t: "act", id, turn: 0, move: "setup" });
  assert.ok((await b.take("duel")).duel.waiting);
  a.send({ t: "act", id, turn: 0, move: "strike" });
  const first = (await a.take("duel")).duel, second = (await b.take("duel")).duel;
  assert.deepEqual(first.last, ["strike", "setup"]);
  assert.deepEqual(second.mine, first.theirs);
  assert.deepEqual(second.theirs, first.mine);
  assert.deepEqual(second.lines, first.lines);
  b.ws.close();
  const hidden = await a.take("frame", f => f.players.length === 1 && !!f.players[0]?.busy);
  assert.equal(hidden.players[0]!.id, a.id);
  const resumed = await resume("b");
  assert.equal(resumed.id, b.id);
  assert.equal(resumed.journal.roster.length, 1);
  const restored = (await resumed.take("duel")).duel;
  assert.equal(restored.id, id);
  assert.equal(restored.turn, 1);
  assert.equal(restored.waiting, false);
  assert.equal(restored.result, undefined);
  assert.ok(restored.seconds > 0);
  const together = await a.take("frame", f => f.players.length === 2);
  assert.equal(together.players.some(p => p.id === b.id), true);
});
