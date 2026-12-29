/** Local A10 measurement. In-process host, temp saves, no live :2567. */
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HEARTBEAT_MS, INTEREST_RADIUS, type ExpeditionEvent, type Intent } from "@wildloom/protocol";
import { createExpedition } from "./src/expedition.js";

class Client extends EventEmitter {
  readyState = 1;
  bufferedAmount = 0;
  bytes = 0;
  frames = 0;
  nearby = 0;
  guests = 0;
  events: ExpeditionEvent[] = [];
  send(text: string) {
    this.bytes += Buffer.byteLength(text);
    const event = JSON.parse(text) as ExpeditionEvent;
    this.events.push(event);
    if (event.t === "frame") {
      this.frames++;
      this.nearby = event.players.length;
      this.guests = event.guests;
    }
  }
  close() { this.readyState = 3; this.emit("close"); }
  request(intent: Intent) { this.emit("message", Buffer.from(JSON.stringify(intent))); }
  last<T extends ExpeditionEvent["t"]>(t: T) {
    const event = this.events.findLast(e => e.t === t);
    if (!event) throw new Error(`expected ${t}`);
    return event as Extract<ExpeditionEvent, { t: T }>;
  }
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const percentile = (values: number[], p: number) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))]!;
};
const keyFor = (n: number) => n.toString(16).padStart(64, "0");

async function measure(count: number) {
  const directory = mkdtempSync(join(tmpdir(), "wildloom-interest-"));
  const world = createExpedition({
    directory, seed: "willow-reach", battleSeed: () => 42, capacity: Math.max(64, count),
  });
  const keepAlive = setInterval(() => {}, 1000);
  const clients: Client[] = [];
  try {
    for (let i = 0; i < count; i++) {
      const client = new Client();
      world.connect(client);
      client.request({ t: "enter", key: keyFor(i + 1) });
      client.request({ t: "choose", index: i % 3, name: `G${i + 1}` });
      clients.push(client);
    }
    await sleep(200);
    for (const client of clients) client.request({ t: "swim" });
    const spreadUntil = Date.now() + 8_000;
    let lastBeat = 0;
    while (Date.now() < spreadUntil) {
      if (Date.now() - lastBeat >= HEARTBEAT_MS) {
        for (const client of clients) client.request({ t: "heartbeat" });
        lastBeat = Date.now();
      }
      clients.forEach((client, i) => {
        const angle = (i / Math.max(1, count)) * Math.PI * 2;
        client.request({ t: "walk", x: Math.cos(angle), y: Math.sin(angle) });
      });
      await sleep(50);
    }
    for (const client of clients) {
      client.bytes = 0;
      client.frames = 0;
    }
    const started = Date.now();
    const ticks: number[] = [];
    lastBeat = 0;
    while (Date.now() - started < 2_000) {
      if (Date.now() - lastBeat >= HEARTBEAT_MS) {
        for (const client of clients) client.request({ t: "heartbeat" });
        lastBeat = Date.now();
      }
      clients.forEach((client, i) => {
        const angle = (i / Math.max(1, count)) * Math.PI * 2;
        client.request({ t: "walk", x: Math.cos(angle), y: Math.sin(angle) });
      });
      await sleep(50);
      ticks.push(world.lastTickMs());
    }
    const sample = ticks;
    const bytes = clients.reduce((sum, client) => sum + client.bytes, 0);
    const seconds = (Date.now() - started) / 1000;
    const nearby = clients.reduce((sum, client) => sum + client.nearby, 0) / Math.max(1, clients.length);
    return {
      guests: count,
      radius: INTEREST_RADIUS,
      seconds: Number(seconds.toFixed(2)),
      bytesPerSec: Math.round(bytes / seconds),
      bytesPerSecPerGuest: Math.round(bytes / seconds / count),
      meanNearby: Number(nearby.toFixed(2)),
      reportedGuests: clients[0]?.guests ?? 0,
      tickP50Ms: Number(percentile(sample, 0.5).toFixed(3)),
      tickP95Ms: Number(percentile(sample, 0.95).toFixed(3)),
    };
  } finally {
    for (const client of clients) client.close();
    world.stop();
    clearInterval(keepAlive);
    rmSync(directory, { recursive: true, force: true });
  }
}

const rows = [];
for (const count of [1, 10, 50]) rows.push(await measure(count));
console.log(JSON.stringify({ seed: "willow-reach", port: "in-process", rows }, null, 2));
