// F11 seasonal publication. Ranked stays off. From apps/gameserver:
// node --import tsx --test test-season.mts
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ELEMENTS } from "./src/arcadeBattle.js";
import type { MatchupPolicy, MatchupReport, PolicyReport } from "./balance-matchups.js";
import type { UncertaintyReport } from "./balance-uncertainty.js";
import {
  FRIENDLY_LEVEL_CAP,
  MAX_ADDITIONAL_LEVEL_CAPS,
  buildSeasonReport,
  detectOpenArena,
  formatSeasonReport,
  generateSeasonReport,
  loadMatchupReport,
} from "./season-report.mts";
import { rankedGateOpen, rankedLive } from "./src/rankedGate.js";
import {
  LIVE_UNCERTAINTY_METHOD,
  LIVE_UNCERTAINTY_MIN_SAMPLES,
  emptySeasonTelemetry,
  recordFinishedMatch,
} from "./src/seasonTelemetry.js";
import { DEFAULT_SEED, surveyWorld } from "./survey.mts";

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

test("season report publishes sample counts, uncertainty and keeps ranked off", () => {
  const report = buildSeasonReport({
    matchups: fixtureMatchups(0.5),
    uncertainty: fixtureUncertainty(0.5),
    generatedAt: "2026-12-28T00:00:00.000Z",
  });
  assert.equal(report.ticket, "F11");
  assert.equal(report.livePickTelemetry, false);
  assert.equal(report.live.available, false);
  assert.equal(rankedLive(), false);
  assert.equal(rankedGateOpen(), false);
  assert.equal(report.governance.rankedLive, false);
  assert.equal(report.governance.rankedGate, "fail");
  const arena = detectOpenArena();
  assert.equal(report.governance.openArena.status, arena.status);
  assert.equal(report.governance.openArena.live, arena.live);
  if (!arena.live) assert.equal(report.governance.openArena.status, "planned");
  assert.equal(report.governance.levelCaps.liveFriendly, FRIENDLY_LEVEL_CAP);
  assert.equal(report.governance.levelCaps.maxAdditional, MAX_ADDITIONAL_LEVEL_CAPS);
  assert.equal(report.governance.levelCaps.voteOpen, false);
  assert.deepEqual(report.governance.levelCaps.additional, []);
  assert.equal(report.patch.coefficient, "DAZE_MULT");
  assert.ok(report.patch.rationale.includes("0.78"));
  for (const policy of ["strike", "ai"] as MatchupPolicy[]) {
    const row = report.simulation.policies[policy];
    assert.equal(row.elements.length, ELEMENTS.length);
    const pickSum = row.elements.reduce((sum, el) => sum + el.pickRate.rate, 0);
    assert.ok(Math.abs(pickSum - 1) < 1e-12);
    for (const el of row.elements) {
      assert.equal(el.pickRate.sampleCount, 5120 * ELEMENTS.length);
      assert.equal(el.winRate.sampleCount, 5120);
      assert.equal(el.winRate.rate, 0.5);
      assert.equal(el.winRate.uncertainty?.method, "paired percentile bootstrap by seed");
      assert.equal(el.winRate.uncertainty?.level, 0.95);
      assert.equal(el.wins + el.losses + el.draws, 5120);
    }
    assert.equal(row.conditional.length, ELEMENTS.length ** 2);
    const cell = row.conditional.find((item) => item.attacker === "TH" && item.defender === "AQ");
    assert.ok(cell);
    assert.equal(cell!.winRate.sampleCount, 256);
    assert.equal(cell!.winRate.uncertainty, null);
  }
  const text = formatSeasonReport(report);
  assert.match(text, /ranked=off/);
  assert.match(text, new RegExp(`Open Arena: ${arena.status}`));
  assert.match(text, /vote closed/);
});

test("Open Arena stays available when the live host and client expose it", () => {
  const planned = detectOpenArena({
    hostSource: "friendly duel only",
    clientSource: "journal",
    modulesPresent: true,
  });
  assert.equal(planned.live, false);
  assert.equal(planned.status, "planned");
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
    additionalLevelCaps: [25],
    openArena: available,
  });
  assert.equal(report.governance.openArena.live, true);
  assert.equal(report.governance.rankedLive, false);
  assert.deepEqual(report.governance.levelCaps.additional, [25]);
});

test("survey encounter rates are a camp census, not live picks", () => {
  const survey = surveyWorld(DEFAULT_SEED);
  const report = buildSeasonReport({
    matchups: fixtureMatchups(0.5),
    uncertainty: fixtureUncertainty(0.5),
    survey,
    generatedAt: "2026-12-28T00:00:00.000Z",
  });
  assert.ok(report.survey);
  assert.equal(report.survey!.seed, DEFAULT_SEED);
  assert.equal(report.survey!.camps, survey.camps.length);
  assert.ok(report.survey!.residentFamilies.length > 0);
  for (const row of report.survey!.residentFamilies) {
    assert.equal(row.pickRate.source, "survey");
    assert.equal(row.pickRate.sampleCount, survey.camps.length);
    assert.equal(row.pickRate.uncertainty, null);
    assert.ok(row.camps >= 1 && row.camps <= survey.camps.length);
  }
});

test("a season may list at most two additional level caps", () => {
  const ok = buildSeasonReport({
    matchups: fixtureMatchups(0.5),
    uncertainty: fixtureUncertainty(0.5),
    additionalLevelCaps: [25, 50],
  });
  assert.deepEqual(ok.governance.levelCaps.additional, [25, 50]);
  assert.throws(
    () => buildSeasonReport({
      matchups: fixtureMatchups(0.5),
      uncertainty: fixtureUncertainty(0.5),
      additionalLevelCaps: [25, 50, 100],
    }),
    /at most 2 additional level caps/,
  );
});

test("missing balance JSON fails with a regenerate hint", () => {
  const dir = mkdtempSync(join(tmpdir(), "wildloom-season-"));
  assert.throws(
    () => loadMatchupReport(join(dir, "balance-matchups.json")),
    /Run pnpm --filter @wildloom\/gameserver balance first/,
  );
});

test("live publication keeps sample counts and adds Wilson uncertainty when n is large enough", () => {
  let small = emptySeasonTelemetry("2026-12-29T00:00:00.000Z");
  small = recordFinishedMatch(small, {
    matchId: "season-small",
    format: "friendly",
    p1Elements: ["TH"],
    p2Elements: ["AQ"],
    result: "p1",
  }).snapshot;
  const smallReport = buildSeasonReport({
    matchups: fixtureMatchups(0.5),
    uncertainty: fixtureUncertainty(0.5),
    telemetry: small,
    generatedAt: "2026-12-29T00:00:00.000Z",
  });
  assert.equal(smallReport.live.available, true);
  if (!smallReport.live.available) throw new Error("expected live publication");
  const smallEmber = smallReport.live.friendly.elements.find((row) => row.element === "TH");
  assert.ok(smallEmber);
  assert.equal(smallEmber!.pickRate.sampleCount, 2);
  assert.equal(smallEmber!.pickRate.uncertainty, null);
  assert.equal(smallEmber!.winRate.sampleCount, 1);
  assert.equal(smallEmber!.winRate.uncertainty, null);

  let large = emptySeasonTelemetry("2026-12-29T00:00:00.000Z");
  for (let i = 0; i < LIVE_UNCERTAINTY_MIN_SAMPLES; i++) {
    large = recordFinishedMatch(large, {
      matchId: `season-large-${i}`,
      format: "friendly",
      p1Elements: ["MI"],
      p2Elements: ["GA"],
      result: i % 2 === 0 ? "p1" : "p2",
    }).snapshot;
  }
  const largeReport = buildSeasonReport({
    matchups: fixtureMatchups(0.5),
    uncertainty: fixtureUncertainty(0.5),
    telemetry: large,
    generatedAt: "2026-12-29T00:00:00.000Z",
  });
  assert.equal(largeReport.governance.rankedLive, false);
  assert.equal(largeReport.patch.coefficient, "DAZE_MULT");
  assert.ok(largeReport.patch.rationale.includes("0.78"));
  assert.equal(largeReport.governance.levelCaps.maxAdditional, MAX_ADDITIONAL_LEVEL_CAPS);
  assert.equal(largeReport.governance.vote.voteOpen, false);
  assert.equal(largeReport.governance.openArena.status, detectOpenArena().status);
  assert.equal(largeReport.live.available, true);
  if (!largeReport.live.available) throw new Error("expected live publication");
  const stone = largeReport.live.friendly.elements.find((row) => row.element === "MI");
  assert.ok(stone);
  assert.equal(stone!.pickRate.source, "live");
  assert.equal(stone!.pickRate.sampleCount, 60);
  assert.equal(stone!.winRate.sampleCount, 30);
  assert.equal(stone!.winRate.uncertainty?.method, LIVE_UNCERTAINTY_METHOD);
  assert.ok(stone!.pickRate.uncertainty);
  assert.ok(stone!.winRate.uncertainty);
  const strike = largeReport.simulation.policies.strike.elements[0]!;
  assert.equal(strike.winRate.uncertainty?.method, "paired percentile bootstrap by seed");
});

test("generator reads existing JSON snapshots without enabling ranked", () => {
  const dir = mkdtempSync(join(tmpdir(), "wildloom-season-"));
  const matchupPath = join(dir, "balance-matchups.json");
  const uncertaintyPath = join(dir, "balance-uncertainty.json");
  writeFileSync(matchupPath, `${JSON.stringify(fixtureMatchups(0.5), null, 2)}\n`);
  writeFileSync(uncertaintyPath, `${JSON.stringify(fixtureUncertainty(0.5), null, 2)}\n`);
  const report = generateSeasonReport({
    matchupPath,
    uncertaintyPath,
    telemetryPath: join(dir, "missing-telemetry.json"),
    includeSurvey: false,
    outPath: "",
    generatedAt: "2026-12-28T00:00:00.000Z",
  });
  assert.equal(report.survey, null);
  assert.equal(report.governance.rankedLive, false);
  assert.equal(report.sources.wildDifficulty, "console-only; not ingested");
});
