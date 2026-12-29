// F11 live seasonal telemetry. Ranked stays off. From apps/gameserver:
// node --import tsx --test test-season-telemetry.mts
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { HEARTBEAT_MS, type ExpeditionEvent, type Intent } from "@wildloom/protocol";
import { ELEMENTS } from "./src/arcadeBattle.js";
import type { MatchupReport, PolicyReport } from "./balance-matchups.js";
import type { UncertaintyReport } from "./balance-uncertainty.js";
import { createExpedition } from "./src/expedition.js";
import { rankedLive } from "./src/rankedGate.js";
import {
  LIVE_UNCERTAINTY_LEVEL,
  LIVE_UNCERTAINTY_METHOD,
  LIVE_UNCERTAINTY_MIN_SAMPLES,
  emptySeasonTelemetry,
  liveRateUncertainty,
  loadSeasonTelemetry,
  recordFinishedMatch,
  recordHostFinishedMatch,
  seasonTelemetryPath,
  wilsonScoreInterval,
  writeSeasonTelemetry,
} from "./src/seasonTelemetry.js";
import {
  buildSeasonReport,
  formatSeasonReport,
  generateSeasonReport,
} from "./season-report.mts";

const emptyGrid = (fill: number) => ELEMENTS.map(() => ELEMENTS.map(() => fill));

function fixturePolicy(score: number): PolicyReport {
  const count = emptyGrid(256);
  const wins = emptyGrid(score === 0.5 ? 64 : 128);
  const losses = emptyGrid(score === 0.5 ? 64 : 64);
  const draws = emptyGrid(score === 0.5 ? 128 : 64);
  const matrixScore = emptyGrid(score);
  for (let i = 0; i < ELEMENTS.length; i++) matrixScore[i]![i] = 0.5;
  const elements = Object.fromEntries(ELEMENTS.map((el) => [el, {
    count: 5120,
    wins: score === 0.5 ? 1920 : 2560,
    losses: score === 0.5 ? 1920 : 1280,
    draws: score === 0.5 ? 1280 : 1280,
    score,
  }])) as PolicyReport["elements"];
  return {
    matches: 25600,
    draws: 5862,
    drawRate: 0.228984375,
    elements,
    matrix: {
      count,
      wins,
      losses,
      draws,
      score: matrixScore,
      p1Score: matrixScore,
    },
  };
}

function fixtureMatchups(score = 0.5): MatchupReport {
  return {
    ticket: "B02",
    level: 5,
    format: "1v1",
    statuses: true,
    seeds: 128,
    seedStart: 0,
    seats: "both",
    drawScore: 0.5,
    identities: "row slot A vs column slot D; seat swap keeps those creatures",
    elements: ELEMENTS,
    policies: {
      strike: fixturePolicy(score),
      ai: fixturePolicy(score),
    },
  };
}

function fixtureUncertainty(score = 0.5): UncertaintyReport {
  const interval = { score, lo: score, hi: score, width: 0 };
  const elements = Object.fromEntries(ELEMENTS.map((el) => [el, interval])) as UncertaintyReport["policies"]["strike"]["elements"];
  return {
    ticket: "B03",
    level: 5,
    format: "1v1",
    statuses: true,
    method: "paired percentile bootstrap by seed",
    cluster: "one seed; both seats and the mirrored ordered pair stay together",
    drawScore: 0.5,
    reportSeeds: { start: 0, count: 128, endExclusive: 128 },
    reservedSeeds: { start: 128, count: 128, endExclusive: 256, used: false },
    replicates: 2000,
    intervalLevel: 0.95,
    bootstrapSeed: 0xb03,
    constantScoreFixture: { ...interval, seeds: 128, expectedWidth: 0 },
    policies: {
      strike: { elements },
      ai: { elements },
    },
  };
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

function hostFixture(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), "wildloom-season-live-"));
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
  function wait(ms: number, ...clients: Client[]) {
    let left = ms;
    while (left > 0) {
      const slice = Math.min(HEARTBEAT_MS, left);
      t.mock.timers.tick(slice);
      left -= slice;
      for (const c of clients) if (c.readyState === 1) c.request({ t: "heartbeat" });
    }
  }
  return { directory, telemetry: seasonTelemetryPath(directory), connect, tick, wait };
}

test("recording a finished friendly match stores pick and win counts with sample sizes", () => {
  const recorded = recordFinishedMatch(emptySeasonTelemetry("2026-12-29T00:00:00.000Z"), {
    matchId: "friendly-1",
    format: "friendly",
    p1Elements: ["TH", "TH", "AQ"],
    p2Elements: ["MI", "GA", "FL"],
    result: "p1",
  });
  assert.equal(recorded.duplicate, false);
  assert.equal(recorded.snapshot.friendly.matches, 1);
  assert.equal(recorded.snapshot.friendly.appearances, 6);
  assert.equal(recorded.snapshot.friendly.elements.Ember.picks, 2);
  assert.equal(recorded.snapshot.friendly.elements.Ember.wins, 2);
  assert.equal(recorded.snapshot.friendly.elements.Stone.losses, 1);
  assert.equal(recorded.snapshot.wild.matches, 0);
  const again = recordFinishedMatch(recorded.snapshot, {
    matchId: "friendly-1",
    format: "friendly",
    p1Elements: ["TH"],
    p2Elements: ["AQ"],
    result: "p2",
  });
  assert.equal(again.duplicate, true);
  assert.equal(again.snapshot.friendly.matches, 1);
});

test("recording a finished wild hunt counts the trainer roster only", () => {
  const recorded = recordFinishedMatch(emptySeasonTelemetry("2026-12-29T00:00:00.000Z"), {
    matchId: "wild-1",
    format: "wild",
    p1Elements: ["MI", "MI", "MI"],
    p2Elements: ["TH"],
    result: "p1",
  });
  assert.equal(recorded.snapshot.wild.matches, 1);
  assert.equal(recorded.snapshot.wild.appearances, 3);
  assert.equal(recorded.snapshot.wild.elements.Stone.picks, 3);
  assert.equal(recorded.snapshot.wild.elements.Stone.wins, 3);
  assert.equal(recorded.snapshot.wild.elements.Ember.picks, 0);
});

test("season telemetry files never store guest keys", () => {
  const dir = mkdtempSync(join(tmpdir(), "wildloom-season-live-file-"));
  const path = seasonTelemetryPath(dir);
  const recorded = recordFinishedMatch(emptySeasonTelemetry(), {
    matchId: "file-1",
    format: "friendly",
    p1Elements: ["LU"],
    p2Elements: ["VO"],
    result: "draw",
  });
  writeSeasonTelemetry(path, recorded.snapshot);
  const json = readFileSync(path, "utf8");
  const key = "ab".repeat(32);
  assert.equal(json.includes(key), false);
  assert.equal(json.includes(createHash("sha256").update(key).digest("hex")), false);
  const loaded = loadSeasonTelemetry(path);
  assert.ok(loaded);
  assert.equal(loaded!.friendly.matches, 1);
  assert.equal(loaded!.friendly.draws, 1);
  assert.equal(loaded!.friendly.elements.Lux.draws, 1);
  rmSync(dir, { recursive: true, force: true });
});

test("season report publishes live sample counts when telemetry is present", () => {
  let snapshot = emptySeasonTelemetry("2026-12-29T00:00:00.000Z");
  snapshot = recordFinishedMatch(snapshot, {
    matchId: "pub-friendly",
    format: "friendly",
    p1Elements: ["TH", "AQ"],
    p2Elements: ["MI", "GA"],
    result: "p1",
  }).snapshot;
  snapshot = recordFinishedMatch(snapshot, {
    matchId: "pub-wild",
    format: "wild",
    p1Elements: ["FL", "FL"],
    p2Elements: ["CY"],
    result: "p2",
  }).snapshot;
  const report = buildSeasonReport({
    matchups: fixtureMatchups(0.5),
    uncertainty: fixtureUncertainty(0.5),
    telemetry: snapshot,
    generatedAt: "2026-12-29T00:00:00.000Z",
  });
  assert.equal(rankedLive(), false);
  assert.equal(report.governance.rankedLive, false);
  assert.equal(report.livePickTelemetry, true);
  assert.equal(report.live.available, true);
  if (!report.live.available) throw new Error("expected live publication");
  assert.equal(report.live.ranked, false);
  assert.equal(report.live.matches, 2);
  assert.ok(report.live.sampleCount >= 2);
  assert.equal(report.live.friendly.matches, 1);
  assert.ok(report.live.friendly.sampleCount >= 1);
  assert.equal(report.live.wild.matches, 1);
  assert.ok(report.live.wild.sampleCount >= 1);
  const ember = report.live.friendly.elements.find((row) => row.element === "TH");
  assert.ok(ember);
  assert.equal(ember!.pickRate.source, "live");
  assert.equal(ember!.pickRate.sampleCount, 4);
  assert.equal(ember!.pickRate.uncertainty, null);
  assert.equal(ember!.winRate.sampleCount, 1);
  assert.equal(ember!.winRate.uncertainty, null);
  assert.equal(ember!.wins, 1);
  const bloom = report.live.wild.elements.find((row) => row.element === "FL");
  assert.ok(bloom);
  assert.equal(bloom!.pickRate.source, "live");
  assert.equal(bloom!.pickRate.sampleCount, 2);
  assert.equal(bloom!.pickRate.uncertainty, null);
  assert.equal(bloom!.winRate.sampleCount, 2);
  assert.equal(bloom!.winRate.uncertainty, null);
  assert.equal(bloom!.losses, 2);
  const text = formatSeasonReport(report);
  assert.match(text, /ranked=off/);
  assert.match(text, /Live matches 2/);
  assert.match(text, /sample /);
});

test("season report falls back to simulation counts when live telemetry is absent", () => {
  const report = buildSeasonReport({
    matchups: fixtureMatchups(0.5),
    uncertainty: fixtureUncertainty(0.5),
    telemetry: null,
    generatedAt: "2026-12-29T00:00:00.000Z",
  });
  assert.equal(report.livePickTelemetry, false);
  assert.equal(report.live.available, false);
  if (report.live.available) throw new Error("expected simulation fallback");
  assert.equal(report.live.fallback, "simulation");
  const strike = report.simulation.policies.strike.elements[0]!;
  assert.equal(strike.pickRate.source, "simulation");
  assert.ok(strike.pickRate.sampleCount > 0);
  assert.ok(strike.winRate.sampleCount > 0);
  const text = formatSeasonReport(report);
  assert.match(text, /fall back to simulation sample counts/);
});

test("generator ingests a live telemetry file and still keeps ranked off", () => {
  const dir = mkdtempSync(join(tmpdir(), "wildloom-season-live-gen-"));
  const matchupPath = join(dir, "balance-matchups.json");
  const uncertaintyPath = join(dir, "balance-uncertainty.json");
  const telemetryPath = join(dir, "season-telemetry.json");
  writeFileSync(matchupPath, `${JSON.stringify(fixtureMatchups(0.5), null, 2)}\n`);
  writeFileSync(uncertaintyPath, `${JSON.stringify(fixtureUncertainty(0.5), null, 2)}\n`);
  const snapshot = recordFinishedMatch(emptySeasonTelemetry(), {
    matchId: "gen-1",
    format: "friendly",
    p1Elements: ["AE"],
    p2Elements: ["MI"],
    result: "p2",
  }).snapshot;
  writeSeasonTelemetry(telemetryPath, snapshot);
  const report = generateSeasonReport({
    matchupPath,
    uncertaintyPath,
    telemetryPath,
    includeSurvey: false,
    outPath: "",
    generatedAt: "2026-12-29T00:00:00.000Z",
  });
  assert.equal(report.livePickTelemetry, true);
  assert.equal(report.live.available, true);
  assert.equal(report.governance.rankedLive, false);
  if (!report.live.available) throw new Error("expected live publication");
  assert.equal(report.live.friendly.matches, 1);
  const ferro = report.live.friendly.elements.find((row) => row.element === "MI");
  assert.ok(ferro);
  assert.equal(ferro!.winRate.sampleCount, 1);
  assert.equal(ferro!.winRate.uncertainty, null);
  assert.equal(ferro!.wins, 1);
  rmSync(dir, { recursive: true, force: true });
});

test("Wilson live intervals stay null below the sample floor and cover the rate above it", () => {
  assert.equal(LIVE_UNCERTAINTY_MIN_SAMPLES, 30);
  assert.equal(liveRateUncertainty(1, 1), null);
  assert.equal(liveRateUncertainty(14, LIVE_UNCERTAINTY_MIN_SAMPLES - 1), null);
  const even = wilsonScoreInterval(50, 100);
  assert.ok(even.lo < 0.5 && even.hi > 0.5);
  assert.ok(Math.abs(even.lo - 0.4038315303659956) < 1e-12);
  assert.ok(Math.abs(even.hi - 0.5961684696340044) < 1e-12);
  const published = liveRateUncertainty(50, 100);
  assert.ok(published);
  assert.equal(published!.method, LIVE_UNCERTAINTY_METHOD);
  assert.equal(published!.level, LIVE_UNCERTAINTY_LEVEL);
  assert.equal(published!.lo, even.lo);
  assert.equal(published!.hi, even.hi);
  const halfDraw = liveRateUncertainty(15, 30);
  assert.ok(halfDraw);
  assert.ok(halfDraw!.lo < 0.5 && halfDraw!.hi > 0.5);
  const small = wilsonScoreInterval(15, 30);
  const large = wilsonScoreInterval(50, 100);
  assert.ok(large.width < small.width);
});

test("season report publishes Wilson intervals for live rates once samples are large enough", () => {
  let snapshot = emptySeasonTelemetry("2026-12-29T00:00:00.000Z");
  for (let i = 0; i < LIVE_UNCERTAINTY_MIN_SAMPLES; i++) {
    snapshot = recordFinishedMatch(snapshot, {
      matchId: `live-friendly-${i}`,
      format: "friendly",
      p1Elements: ["TH"],
      p2Elements: ["AQ"],
      result: i < 18 ? "p1" : i < 24 ? "draw" : "p2",
    }).snapshot;
    snapshot = recordFinishedMatch(snapshot, {
      matchId: `live-wild-${i}`,
      format: "wild",
      p1Elements: ["FL"],
      p2Elements: ["CY"],
      result: i < 20 ? "p1" : "p2",
    }).snapshot;
  }
  const report = buildSeasonReport({
    matchups: fixtureMatchups(0.5),
    uncertainty: fixtureUncertainty(0.5),
    telemetry: snapshot,
    generatedAt: "2026-12-29T00:00:00.000Z",
  });
  assert.equal(rankedLive(), false);
  assert.equal(report.live.available, true);
  if (!report.live.available) throw new Error("expected live publication");
  assert.match(report.live.reason, /Wilson score interval/);
  assert.match(report.live.reason, /Open Arena bouts are excluded/);
  const ember = report.live.friendly.elements.find((row) => row.element === "TH");
  assert.ok(ember);
  assert.equal(ember!.pickRate.sampleCount, 60);
  assert.ok(ember!.pickRate.uncertainty);
  assert.equal(ember!.pickRate.uncertainty!.method, LIVE_UNCERTAINTY_METHOD);
  assert.equal(ember!.pickRate.uncertainty!.level, LIVE_UNCERTAINTY_LEVEL);
  assert.ok(ember!.pickRate.uncertainty!.lo <= ember!.pickRate.rate);
  assert.ok(ember!.pickRate.uncertainty!.hi >= ember!.pickRate.rate);
  assert.equal(ember!.winRate.sampleCount, 30);
  assert.equal(ember!.wins, 18);
  assert.equal(ember!.draws, 6);
  assert.equal(ember!.winRate.rate, (18 + 0.5 * 6) / 30);
  assert.ok(ember!.winRate.uncertainty);
  assert.equal(ember!.winRate.uncertainty!.method, LIVE_UNCERTAINTY_METHOD);
  assert.ok(ember!.winRate.uncertainty!.lo <= ember!.winRate.rate);
  assert.ok(ember!.winRate.uncertainty!.hi >= ember!.winRate.rate);
  const bloom = report.live.wild.elements.find((row) => row.element === "FL");
  assert.ok(bloom);
  assert.equal(bloom!.winRate.sampleCount, 30);
  assert.ok(bloom!.winRate.uncertainty);
  const frost = report.live.wild.elements.find((row) => row.element === "CY");
  assert.ok(frost);
  assert.equal(frost!.pickRate.sampleCount, 30);
  assert.equal(frost!.pickRate.rate, 0);
  assert.ok(frost!.pickRate.uncertainty);
  assert.equal(frost!.winRate.sampleCount, 0);
  assert.equal(frost!.winRate.uncertainty, null);
  const text = formatSeasonReport(report);
  assert.match(text, /Wilson score interval/);
  assert.match(text, /Ember: pick /);
  assert.match(text, /\[/);
  const json = JSON.stringify(report.live);
  assert.equal(json.includes("guest"), false);
});

test("host records a finished wild match into season telemetry", (t) => {
  const { directory, telemetry, connect, tick } = hostFixture(t);
  const team = [1, 2, 3].map(seed => ({ seed, element: "MI" as const }));
  const key = "e";
  const file = join(directory, createHash("sha256").update(key.repeat(64)).digest("hex") + ".json");
  writeFileSync(file, JSON.stringify({ name: "Bee", team, level: 5, xp: 99, visited: [], seen: ["MI"] }));
  const a = connect(key);
  tick();
  a.request({ t: "meet", id: "-24:56" });
  let { duel } = a.last("duel");
  for (let n = 0; !duel.result && n < 40; n++) {
    if (duel.replacing) {
      const active = duel.mine.findIndex(unit => unit.active);
      let target = -1;
      for (let i = 1; i < duel.mine.length; i++) {
        const idx = (active + i) % duel.mine.length;
        if (duel.mine[idx]!.hp > 0) { target = idx; break; }
      }
      a.request({ t: "act", id: duel.id, turn: duel.turn, move: "switch", ...(target >= 0 ? { target } : {}) });
    } else {
      a.request({ t: "act", id: duel.id, turn: duel.turn, move: n % 2 ? "setup" : "strike" });
    }
    duel = a.last("duel").duel;
  }
  assert.ok(duel.result);
  assert.equal(existsSync(telemetry), true);
  const snapshot = loadSeasonTelemetry(telemetry);
  assert.ok(snapshot);
  assert.equal(snapshot!.wild.matches, 1);
  assert.equal(snapshot!.wild.appearances, 3);
  assert.equal(snapshot!.wild.elements.Stone.picks, 3);
  assert.equal(snapshot!.friendly.matches, 0);
  const json = readFileSync(telemetry, "utf8");
  assert.equal(json.includes(key.repeat(64)), false);
  assert.equal(rankedLive(), false);
});

test("fleeing a wild hunt does not publish a finished sample", (t) => {
  const { telemetry, connect, tick } = hostFixture(t);
  const a = connect("a");
  a.request({ t: "choose", name: "Maple", index: 2 });
  tick();
  a.request({ t: "meet", id: "-24:56" });
  const { duel } = a.last("duel");
  a.request({ t: "flee", id: duel.id });
  assert.equal(existsSync(telemetry), false);
});

test("Open Arena practice stays available and is excluded from live pick counts", (t) => {
  const { telemetry, connect, tick } = hostFixture(t);
  const a = connect("b");
  a.request({ t: "choose", name: "Scout", index: 1 });
  tick();
  a.request({ t: "arena-enter" });
  a.request({ t: "arena-team", elements: ["TH", "CY", "MI"] });
  a.request({ t: "arena-practice" });
  const duel = a.last("duel").duel;
  assert.equal(duel.arena, true);
  for (let n = 0; !a.last("duel").duel.result && n < 80; n++) {
    const current = a.last("duel").duel;
    if (current.replacing) {
      a.request({ t: "act", id: current.id, turn: current.turn, move: "switch" });
    } else {
      a.request({ t: "act", id: current.id, turn: current.turn, move: n % 2 ? "setup" : "strike" });
    }
  }
  assert.ok(a.last("duel").duel.result);
  assert.equal(existsSync(telemetry), false);
  a.request({ t: "arena-leave" });
  tick();
});

test("host finished-match hook writes beside the save directory", () => {
  const dir = mkdtempSync(join(tmpdir(), "wildloom-season-live-hook-"));
  const replayDir = join(dir, "replays");
  const first = recordHostFinishedMatch({
    matchId: "hook-1",
    replayDir,
    format: "friendly",
    p1Elements: ["AQ"],
    p2Elements: ["TH"],
    result: "p1",
  });
  assert.equal(first.duplicate, false);
  const loaded = loadSeasonTelemetry(seasonTelemetryPath(dir));
  assert.ok(loaded);
  assert.equal(loaded!.friendly.matches, 1);
  assert.equal(loaded!.friendly.elements.Tide.wins, 1);
  const second = recordHostFinishedMatch({
    matchId: "hook-1",
    replayDir,
    format: "friendly",
    p1Elements: ["AQ"],
    p2Elements: ["TH"],
    result: "p1",
  });
  assert.equal(second.duplicate, true);
  rmSync(dir, { recursive: true, force: true });
});
