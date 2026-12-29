// F10 — ranked stays off unless every gate item is true.
// Run from apps/gameserver: node --import tsx --test test-ranked-gate.mts
import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  RANKED_GATE_ITEMS,
  rankedGateOpen,
  rankedHealth,
  rankedLive,
  rankedRequested,
  type RankedGateItem,
} from "./src/rankedGate.js";

const allPass = (): RankedGateItem[] =>
  RANKED_GATE_ITEMS.map((item) => ({ ...item, result: "pass" as const }));

test("current tree fails the ranked gate", () => {
  assert.equal(RANKED_GATE_ITEMS.length, 11);
  assert.equal(rankedGateOpen(), false);
  assert.ok(RANKED_GATE_ITEMS.some((item) => item.result === "fail"));
  assert.equal(RANKED_GATE_ITEMS.find((item) => item.id === "f05")?.result, "fail");
  assert.equal(RANKED_GATE_ITEMS.find((item) => item.id === "reconnect")?.result, "pass");
  assert.equal(RANKED_GATE_ITEMS.find((item) => item.id === "replay")?.result, "pass");
  assert.equal(RANKED_GATE_ITEMS.find((item) => item.id === "no-decay")?.result, "pass");
  assert.equal(RANKED_GATE_ITEMS.find((item) => item.id === "placements")?.result, "fail");
  assert.equal(RANKED_GATE_ITEMS.find((item) => item.id === "rollback")?.result, "fail");
});

test("ranked request flags parse on values only", () => {
  assert.equal(rankedRequested(undefined), false);
  assert.equal(rankedRequested(""), false);
  assert.equal(rankedRequested("0"), false);
  assert.equal(rankedRequested("off"), false);
  assert.equal(rankedRequested("1"), true);
  assert.equal(rankedRequested("true"), true);
  assert.equal(rankedRequested("ON"), true);
  assert.equal(rankedRequested("yes"), true);
});

test("host flag cannot open ranked while any gate item fails", () => {
  assert.equal(rankedLive(undefined), false);
  assert.equal(rankedLive("1"), false);
  assert.equal(rankedLive("true"), false);
  const health = rankedHealth("1");
  assert.equal(health.ranked, false);
  assert.equal(health.rankedRequested, true);
  assert.equal(health.rankedGate, "fail");
});

test("ranked opens only when the flag is on and every item passes", () => {
  const open = allPass();
  assert.equal(rankedGateOpen(open), true);
  assert.equal(rankedLive(undefined, open), false);
  assert.equal(rankedLive("0", open), false);
  assert.equal(rankedLive("1", open), true);
  const blocked = open.map((item, index) => index === 0 ? { ...item, result: "fail" as const } : item);
  assert.equal(rankedLive("1", blocked), false);
});

test("health reports ranked off even when EXPEDITION_RANKED=1", { timeout: 20000 }, async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "wildloom-ranked-gate-"));
  const ratings = mkdtempSync(join(tmpdir(), "wildloom-ranked-gate-ratings-"));
  const child = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], {
    cwd: import.meta.dirname,
    env: {
      ...process.env,
      EXPEDITION_SAVES: directory,
      EXPEDITION_RATINGS: ratings,
      WORLD_SEED: "willow-reach",
      COLYSEUS_PORT: "0",
      IO_PORT: "0",
      HOST_CLASSIC: "0",
      EXPEDITION_RANKED: "1",
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, "exit");
      child.kill("SIGKILL");
      await exited;
    }
    rmSync(directory, { recursive: true, force: true });
    rmSync(ratings, { recursive: true, force: true });
  });
  const port = await new Promise<number>((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code) => reject(new Error(`Test host quit: ${code}`)));
    let lines = "";
    child.stdout.on("data", (chunk) => {
      lines += chunk.toString();
      const found = lines.match(/gameserver listening on :(\d+)/);
      if (found) resolve(Number(found[1]));
    });
  });
  assert.ok(port > 0);
  const health = await fetch(`http://127.0.0.1:${port}/health`).then((res) => res.json()) as {
    ranked?: boolean;
    rankedRequested?: boolean;
    rankedGate?: string;
  };
  assert.equal(health.ranked, false);
  assert.equal(health.rankedRequested, true);
  assert.equal(health.rankedGate, "fail");
});
