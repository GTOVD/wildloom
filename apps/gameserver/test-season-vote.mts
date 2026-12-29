// F11 closed level-cap vote. Ranked stays off. From apps/gameserver:
// node --import tsx --test test-season-vote.mts
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import express from "express";
import { ELEMENTS } from "./src/arcadeBattle.js";
import type { MatchupReport, PolicyReport } from "./balance-matchups.js";
import type { UncertaintyReport } from "./balance-uncertainty.js";
import {
  FRIENDLY_LEVEL_CAP,
  MAX_ADDITIONAL_LEVEL_CAPS,
  buildSeasonReport,
  detectOpenArena,
  formatSeasonReport,
  generateSeasonReport,
} from "./season-report.mts";
import { rankedLive } from "./src/rankedGate.js";
import {
  SeasonVoteError,
  buildClosedVoteRecord,
  castLevelCapBallot,
  defaultClosedVote,
  liveAdditionalLevelCaps,
  liveFriendlyLevelCap,
  loadSeasonVote,
  openSeasonVote,
  parseSeasonVote,
  writeSeasonVote,
} from "./src/seasonVote.js";
import {
  detectHostOpenArena,
  mountSeasonVoteRoutes,
  seasonVoteHttpResponse,
  seasonVoteInspect,
} from "./src/seasonVoteHttp.js";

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

test("default closed vote keeps the live friendly cap at level 5", () => {
  const vote = defaultClosedVote();
  assert.equal(vote.status, "closed");
  assert.equal(vote.voteOpen, false);
  assert.equal(vote.rankedLive, false);
  assert.equal(vote.liveFriendly, 5);
  assert.equal(vote.liveFriendly, FRIENDLY_LEVEL_CAP);
  assert.equal(vote.maxAdditional, MAX_ADDITIONAL_LEVEL_CAPS);
  assert.deepEqual(vote.additional, []);
  assert.deepEqual(vote.liveAdditional, []);
  assert.equal(vote.openArenaKept, true);
  assert.deepEqual(vote.ballots, []);
  assert.equal(liveFriendlyLevelCap(vote), 5);
  assert.deepEqual(liveAdditionalLevelCaps(vote), []);
  assert.equal(rankedLive(), false);
});

test("a closed vote record may list at most two additional level caps", () => {
  const one = buildClosedVoteRecord({ additional: [25] });
  assert.deepEqual(one.additional, [25]);
  assert.equal(one.voteOpen, false);
  assert.deepEqual(one.liveAdditional, []);
  const two = buildClosedVoteRecord({ additional: [25, 50] });
  assert.deepEqual(two.additional, [25, 50]);
  assert.equal(liveFriendlyLevelCap(two), 5);
  assert.deepEqual(liveAdditionalLevelCaps(two), []);
  assert.throws(
    () => buildClosedVoteRecord({ additional: [25, 50, 100] }),
    /at most 2 additional level caps/,
  );
});

test("a third extra cap is rejected by the season report", () => {
  const ok = buildSeasonReport({
    matchups: fixtureMatchups(0.5),
    uncertainty: fixtureUncertainty(0.5),
    additionalLevelCaps: [25, 50],
  });
  assert.deepEqual(ok.governance.levelCaps.additional, [25, 50]);
  assert.deepEqual(ok.governance.vote.additional, [25, 50]);
  assert.equal(ok.governance.vote.voteOpen, false);
  assert.equal(ok.governance.levelCaps.liveFriendly, 5);
  assert.throws(
    () => buildSeasonReport({
      matchups: fixtureMatchups(0.5),
      uncertainty: fixtureUncertainty(0.5),
      additionalLevelCaps: [25, 50, 100],
    }),
    /at most 2 additional level caps/,
  );
  assert.throws(
    () => buildClosedVoteRecord({ additional: [10, 20, 30] }),
    SeasonVoteError,
  );
});

test("listed extra caps stay unpublished as live formats", () => {
  const vote = buildClosedVoteRecord({ additional: [25, 50] });
  assert.equal(liveFriendlyLevelCap(vote), 5);
  assert.deepEqual(liveAdditionalLevelCaps(vote), []);
  const host = readFileSync(new URL("./src/expedition.ts", import.meta.url), "utf8");
  assert.match(host, /second \? 5 : g\.save\.level/);
  assert.match(host, /trainedCreature\(first\.save, i, 5\)/);
  assert.match(host, /trainedCreature\(second\.save, i, 5\)/);
});

test("Open Arena stays available when extra caps are listed", () => {
  const available = detectOpenArena({
    hostSource: "if (msg.t === \"arena-enter\") enterArena()",
    clientSource: "ArenaPanel Open Arena arena-enter",
    modulesPresent: true,
  });
  assert.equal(available.live, true);
  assert.equal(available.status, "available");
  const report = buildSeasonReport({
    matchups: fixtureMatchups(0.5),
    uncertainty: fixtureUncertainty(0.5),
    vote: buildClosedVoteRecord({ additional: [25, 50] }),
    openArena: available,
  });
  assert.equal(report.governance.openArena.live, true);
  assert.equal(report.governance.openArena.status, "available");
  assert.equal(report.governance.vote.openArenaKept, true);
  assert.equal(report.governance.rankedLive, false);
  const liveArena = detectOpenArena();
  assert.equal(liveArena.live, true);
  assert.equal(liveArena.status, "available");
});

test("opening the vote or casting a ballot stays closed while ranked is off", () => {
  assert.equal(rankedLive(), false);
  assert.throws(() => openSeasonVote(), /no level-cap vote is open while ranked is off/);
  assert.throws(() => castLevelCapBallot(25), /the level-cap vote is closed/);
  assert.throws(
    () => parseSeasonVote({ ...defaultClosedVote(), voteOpen: true, status: "open" }),
    /no level-cap vote is open while ranked is off/,
  );
});

test("vote file round-trip rejects a third extra cap", () => {
  const dir = mkdtempSync(join(tmpdir(), "wildloom-season-vote-"));
  const path = join(dir, "season-vote.json");
  writeSeasonVote(buildClosedVoteRecord({ additional: [25, 50] }), path);
  const loaded = loadSeasonVote(path);
  assert.deepEqual(loaded.additional, [25, 50]);
  assert.equal(loaded.voteOpen, false);
  writeFileSync(path, `${JSON.stringify({
    ...defaultClosedVote(),
    additional: [25, 50, 100],
  }, null, 2)}\n`);
  assert.throws(() => loadSeasonVote(path), /at most 2 additional level caps/);
});

test("season generator reads a closed vote record without enabling ranked", () => {
  const dir = mkdtempSync(join(tmpdir(), "wildloom-season-vote-"));
  const matchupPath = join(dir, "balance-matchups.json");
  const uncertaintyPath = join(dir, "balance-uncertainty.json");
  const votePath = join(dir, "season-vote.json");
  writeFileSync(matchupPath, `${JSON.stringify(fixtureMatchups(0.5), null, 2)}\n`);
  writeFileSync(uncertaintyPath, `${JSON.stringify(fixtureUncertainty(0.5), null, 2)}\n`);
  writeSeasonVote(buildClosedVoteRecord({ additional: [25] }), votePath);
  const report = generateSeasonReport({
    matchupPath,
    uncertaintyPath,
    votePath,
    telemetryPath: join(dir, "missing-telemetry.json"),
    includeSurvey: false,
    outPath: "",
    generatedAt: "2026-12-29T00:00:00.000Z",
  });
  assert.equal(report.governance.rankedLive, false);
  assert.equal(report.governance.vote.status, "closed");
  assert.deepEqual(report.governance.vote.additional, [25]);
  assert.equal(report.governance.levelCaps.liveFriendly, 5);
  assert.deepEqual(report.governance.vote.liveAdditional, []);
  const text = formatSeasonReport(report);
  assert.match(text, /vote closed/);
  assert.match(text, /live friendly L5/);
});

test("read-only vote inspect keeps ballots closed and extra caps unpublished", () => {
  const dir = mkdtempSync(join(tmpdir(), "wildloom-season-vote-"));
  const missing = join(dir, "missing-season-vote.json");
  const fallback = seasonVoteInspect(missing);
  assert.equal(fallback.vote.status, "closed");
  assert.equal(fallback.vote.voteOpen, false);
  assert.equal(fallback.liveFriendly, 5);
  assert.deepEqual(fallback.liveAdditional, []);
  assert.equal(fallback.ballotsClosed, true);
  assert.equal(fallback.rankedLive, false);
  assert.equal(rankedLive(), false);

  const path = join(dir, "season-vote.json");
  writeSeasonVote(buildClosedVoteRecord({ additional: [25, 50] }), path);
  const inspect = seasonVoteInspect(path, detectHostOpenArena());
  assert.deepEqual(inspect.vote.additional, [25, 50]);
  assert.deepEqual(inspect.vote.liveAdditional, []);
  assert.deepEqual(inspect.liveAdditional, []);
  assert.equal(inspect.liveFriendly, 5);
  assert.equal(inspect.vote.openArenaKept, true);
  assert.equal(inspect.openArena.live, true);
  assert.equal(inspect.openArena.status, "available");
  assert.deepEqual(inspect.vote.ballots, []);

  const planned = seasonVoteHttpResponse(path, undefined, {
    live: false,
    status: "planned",
  });
  assert.equal(planned.status, 200);
  assert.equal((planned.body as { openArena: { status: string } }).openArena.status, "planned");

  writeFileSync(path, `${JSON.stringify({
    ...defaultClosedVote(),
    additional: [25, 50, 100],
  }, null, 2)}\n`);
  const rejected = seasonVoteHttpResponse(path);
  assert.equal(rejected.status, 422);
  assert.match(String((rejected.body as { error: string }).error), /at most 2 additional level caps/);
});

test("GET /season-vote serves the closed record without opening ballots", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "wildloom-season-vote-http-"));
  const path = join(dir, "season-vote.json");
  writeSeasonVote(buildClosedVoteRecord({ additional: [25] }), path);
  const app = express();
  mountSeasonVoteRoutes(app, path);
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = "http://localhost:3000";
  const ok = await fetch(`http://127.0.0.1:${address.port}/season-vote`, { headers: { Origin: origin } });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("access-control-allow-origin"), origin);
  assert.equal(ok.headers.get("cross-origin-resource-policy"), "cross-origin");
  const body = await ok.json() as {
    vote: { status: string; voteOpen: boolean; additional: number[]; liveAdditional: number[]; ballots: unknown[] };
    liveFriendly: number;
    liveAdditional: number[];
    openArena: { live: boolean; status: string };
    ballotsClosed: boolean;
    rankedLive: boolean;
  };
  assert.equal(body.vote.status, "closed");
  assert.equal(body.vote.voteOpen, false);
  assert.deepEqual(body.vote.additional, [25]);
  assert.deepEqual(body.vote.liveAdditional, []);
  assert.deepEqual(body.vote.ballots, []);
  assert.equal(body.liveFriendly, 5);
  assert.deepEqual(body.liveAdditional, []);
  assert.equal(body.openArena.live, true);
  assert.equal(body.openArena.status, "available");
  assert.equal(body.ballotsClosed, true);
  assert.equal(body.rankedLive, false);
  assert.equal(rankedLive(), false);

  const posted = await fetch(`http://127.0.0.1:${address.port}/season-vote`, {
    method: "POST",
    headers: { "content-type": "application/json", Origin: origin },
    body: JSON.stringify({ cap: 25 }),
  });
  assert.equal(posted.status, 404);
  assert.throws(() => openSeasonVote(), /no level-cap vote is open while ranked is off/);
  assert.throws(() => castLevelCapBallot(25), /the level-cap vote is closed/);
});
