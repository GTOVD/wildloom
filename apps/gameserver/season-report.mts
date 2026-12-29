// F11: seasonal publication from existing B02/B03 balance JSON and the C09
// habitat survey. From apps/gameserver: node --import tsx season-report.mts
// Ranked stays off. If Open Arena is wired, this report leaves it available.
// If it is not live yet, the report records that it stays planned. This
// generator never enables a ladder, matchmaking or a live pick-rate feed.
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { GENERATION_VERSION, RULESET_ID } from "@wildloom/protocol";
import { DAZE_MULT, ELEMENTS, type Element } from "./src/arcadeBattle.js";
import { rankedGateOpen, rankedLive } from "./src/rankedGate.js";
import type { MatchupPolicy, MatchupReport, PolicyReport } from "./balance-matchups.js";
import type { Interval, UncertaintyReport } from "./balance-uncertainty.js";
import { DEFAULT_SEED, surveyWorld, type HabitatAudit } from "./survey.mts";

export const F11_TICKET = "F11" as const;
export const MAX_ADDITIONAL_LEVEL_CAPS = 2;
export const FRIENDLY_LEVEL_CAP = 5;
export const SEASON_REPORT_FILE = "season-report.json";

const HERE = dirname(fileURLToPath(import.meta.url));
const POLICIES = ["strike", "ai"] as const;

export type RateSource = "simulation" | "survey" | "live";

export interface PublishedRate {
  source: RateSource;
  condition: string;
  rate: number;
  sampleCount: number;
  uncertainty: {
    method: string;
    level: number;
    lo: number;
    hi: number;
    width: number;
  } | null;
}

export interface ElementPublication {
  element: Element;
  pickRate: PublishedRate;
  winRate: PublishedRate;
  wins: number;
  losses: number;
  draws: number;
}

export interface ConditionalCell {
  attacker: Element;
  defender: Element;
  winRate: PublishedRate;
  wins: number;
  losses: number;
  draws: number;
}

export interface SurveyFamilyRate {
  family: string;
  camps: number;
  pickRate: PublishedRate;
}

export interface OpenArenaStatus {
  live: boolean;
  status: "available" | "planned";
  ticket: "E14";
  modulesPresent: boolean;
  format: "open-arena" | null;
  level: number | null;
  note: string;
}

export interface SeasonGovernance {
  rankedLive: boolean;
  rankedGate: "pass" | "fail";
  openArena: OpenArenaStatus;
  levelCaps: {
    liveFriendly: typeof FRIENDLY_LEVEL_CAP;
    maxAdditional: typeof MAX_ADDITIONAL_LEVEL_CAPS;
    additional: number[];
    voteOpen: false;
    note: string;
  };
}

export interface SeasonReport {
  ticket: typeof F11_TICKET;
  publication: "seasonal-balance";
  ruleset: string;
  generation: number;
  generatedAt: string;
  livePickTelemetry: false;
  sources: {
    matchups: "balance-matchups.json";
    uncertainty: "balance-uncertainty.json";
    survey: "surveyWorld";
    wildDifficulty: "console-only; not ingested";
  };
  patch: {
    id: "B08";
    coefficient: "DAZE_MULT";
    value: number;
    rationale: string;
    source: "docs/ARCADE-MATH.md";
  };
  governance: SeasonGovernance;
  simulation: {
    level: 5;
    format: "1v1";
    statuses: true;
    seeds: number;
    seedStart: number;
    seats: "both";
    drawScore: 0.5;
    pickRateNote: string;
    policies: Record<MatchupPolicy, {
      matches: number;
      draws: number;
      drawRate: number;
      elements: ElementPublication[];
      conditional: ConditionalCell[];
    }>;
  };
  survey: {
    seed: string;
    camps: number;
    families: SurveyFamilyRate[];
    residentFamilies: SurveyFamilyRate[];
    inaccessible: string[];
    rareUnreached: string[];
  } | null;
  live: {
    available: false;
    reason: string;
  };
}

const pct = (x: number): string => `${(100 * x).toFixed(2)}%`;

function gameserverDir(): string {
  return HERE;
}

export function defaultMatchupPath(): string {
  return join(gameserverDir(), "balance-matchups.json");
}

export function defaultUncertaintyPath(): string {
  return join(gameserverDir(), "balance-uncertainty.json");
}

export function defaultSeasonReportPath(): string {
  return join(gameserverDir(), SEASON_REPORT_FILE);
}

function readJson<T>(path: string, label: string): T {
  if (!existsSync(path)) {
    throw new Error(
      `Missing ${label} at ${path}. Run pnpm --filter @wildloom/gameserver balance first.`,
    );
  }
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

export function loadMatchupReport(path = defaultMatchupPath()): MatchupReport {
  const report = readJson<MatchupReport>(path, "B02 matchup report");
  assert.equal(report.ticket, "B02");
  assert.equal(report.level, 5);
  assert.equal(report.format, "1v1");
  assert.deepEqual([...report.elements], [...ELEMENTS]);
  return report;
}

export function loadUncertaintyReport(path = defaultUncertaintyPath()): UncertaintyReport {
  const report = readJson<UncertaintyReport>(path, "B03 uncertainty report");
  assert.equal(report.ticket, "B03");
  assert.equal(report.reservedSeeds.used, false);
  return report;
}

function intervalOf(interval: Interval, method: string, level: number) {
  return {
    method,
    level,
    lo: interval.lo,
    hi: interval.hi,
    width: interval.width,
  };
}

function rate(opts: {
  source: RateSource;
  condition: string;
  rate: number;
  sampleCount: number;
  uncertainty: PublishedRate["uncertainty"];
}): PublishedRate {
  assert.ok(opts.sampleCount >= 0);
  assert.ok(opts.rate >= 0 && opts.rate <= 1);
  return opts;
}

export function detectOpenArena(opts: {
  hostSource?: string;
  clientSource?: string;
  modulesPresent?: boolean;
} = {}): OpenArenaStatus {
  const hostPath = join(HERE, "src", "expedition.ts");
  const clientPath = join(HERE, "..", "web", "src", "game", "expedition", "Expedition.tsx");
  const host = opts.hostSource ?? (existsSync(hostPath) ? readFileSync(hostPath, "utf8") : "");
  const client = opts.clientSource ?? (existsSync(clientPath) ? readFileSync(clientPath, "utf8") : "");
  const modulesPresent = opts.modulesPresent ?? (
    existsSync(join(HERE, "src", "arena.ts")) &&
    existsSync(join(HERE, "..", "web", "src", "game", "expedition", "Arena.tsx")) &&
    existsSync(join(HERE, "..", "..", "packages", "protocol", "src", "expeditionArena.ts"))
  );
  const live = host.includes("arena-enter") &&
    (client.includes("arena-enter") || client.includes("ArenaPanel") || client.includes("Open Arena"));
  if (live) {
    return {
      live: true,
      status: "available",
      ticket: "E14",
      modulesPresent,
      format: "open-arena",
      level: 50,
      note:
        "Open Arena stays available beside any voted level caps. Leaving it must not " +
        "overwrite earned collection or training. Ranked remaining off does not close this format.",
    };
  }
  return {
    live: false,
    status: "planned",
    ticket: "E14",
    modulesPresent,
    format: modulesPresent ? "open-arena" : null,
    level: modulesPresent ? 50 : null,
    note: modulesPresent
      ? "Open Arena modules exist, but the live host and client do not expose the format yet. " +
        "It stays planned. F11 does not remove those files or gate them on ranked."
      : "Open Arena is not implemented. Friendly duels remain the live PvP format. " +
        "When E14 ships, the format must stay available and leaving it must not overwrite earned collection or training.",
  };
}

function assertCapList(additional: readonly number[]): number[] {
  assert.ok(
    additional.length <= MAX_ADDITIONAL_LEVEL_CAPS,
    `a season may vote at most ${MAX_ADDITIONAL_LEVEL_CAPS} additional level caps`,
  );
  const caps = additional.map((cap) => {
    assert.ok(Number.isInteger(cap) && cap >= 1 && cap <= 100, `level cap ${cap} is outside 1-100`);
    assert.notEqual(cap, FRIENDLY_LEVEL_CAP, "the live friendly level-5 cap is already published");
    return cap;
  });
  assert.equal(new Set(caps).size, caps.length, "additional level caps must be distinct");
  return caps;
}

function familyRates(
  camps: HabitatAudit["camps"],
  key: "families" | "residentFamilies",
  condition: string,
): SurveyFamilyRate[] {
  const counts = new Map<string, number>();
  for (const camp of camps) {
    for (const family of camp[key]) counts.set(family, (counts.get(family) ?? 0) + 1);
  }
  const sampleCount = camps.length;
  return [...counts.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([family, n]) => ({
      family,
      camps: n,
      pickRate: rate({
        source: "survey",
        condition,
        rate: sampleCount === 0 ? 0 : n / sampleCount,
        sampleCount,
        uncertainty: null,
      }),
    }));
}

function publishPolicy(
  policy: MatchupPolicy,
  row: PolicyReport,
  uncertainty: UncertaintyReport,
): SeasonReport["simulation"]["policies"][MatchupPolicy] {
  const appearances = ELEMENTS.reduce((sum, el) => sum + row.elements[el].count, 0);
  assert.ok(appearances > 0);
  const method = uncertainty.method;
  const level = uncertainty.intervalLevel;
  const elements = ELEMENTS.map((el) => {
    const stats = row.elements[el];
    const interval = uncertainty.policies[policy].elements[el];
    assert.ok(Math.abs(interval.score - stats.score) < 1e-9, `${policy} ${el}: B02/B03 score mismatch`);
    return {
      element: el,
      pickRate: rate({
        source: "simulation",
        condition: `B02 ${policy} L5 1v1; every ordered pair is enumerated`,
        rate: stats.count / appearances,
        sampleCount: appearances,
        uncertainty: null,
      }),
      winRate: rate({
        source: "simulation",
        condition: `B02 ${policy} L5 1v1; score = win + 0.5 draw`,
        rate: stats.score,
        sampleCount: stats.count,
        uncertainty: intervalOf(interval, method, level),
      }),
      wins: stats.wins,
      losses: stats.losses,
      draws: stats.draws,
    } satisfies ElementPublication;
  });

  const conditional: ConditionalCell[] = [];
  for (let i = 0; i < ELEMENTS.length; i++) {
    for (let j = 0; j < ELEMENTS.length; j++) {
      const attacker = ELEMENTS[i]!;
      const defender = ELEMENTS[j]!;
      const count = row.matrix.count[i]![j]!;
      conditional.push({
        attacker,
        defender,
        winRate: rate({
          source: "simulation",
          condition: `B02 ${policy} ${attacker} vs ${defender}; both seats`,
          rate: row.matrix.score[i]![j]!,
          sampleCount: count,
          uncertainty: null,
        }),
        wins: row.matrix.wins[i]![j]!,
        losses: row.matrix.losses[i]![j]!,
        draws: row.matrix.draws[i]![j]!,
      });
    }
  }

  return {
    matches: row.matches,
    draws: row.draws,
    drawRate: row.drawRate,
    elements,
    conditional,
  };
}

export function buildSeasonReport(opts: {
  matchups: MatchupReport;
  uncertainty: UncertaintyReport;
  survey?: HabitatAudit | null;
  additionalLevelCaps?: readonly number[];
  generatedAt?: string;
  openArena?: OpenArenaStatus;
}): SeasonReport {
  const { matchups, uncertainty } = opts;
  assert.equal(matchups.seeds, uncertainty.reportSeeds.count);
  const additional = assertCapList(opts.additionalLevelCaps ?? []);
  const survey = opts.survey === undefined ? null : opts.survey;
  const openArena = opts.openArena ?? detectOpenArena();
  const liveRanked = rankedLive();
  assert.equal(liveRanked, false, "F11 publication must not run with ranked live");

  const policies = {} as SeasonReport["simulation"]["policies"];
  for (const policy of POLICIES) {
    policies[policy] = publishPolicy(policy, matchups.policies[policy], uncertainty);
  }

  return {
    ticket: F11_TICKET,
    publication: "seasonal-balance",
    ruleset: RULESET_ID,
    generation: GENERATION_VERSION,
    generatedAt: opts.generatedAt ?? new Date().toISOString(),
    livePickTelemetry: false,
    sources: {
      matchups: "balance-matchups.json",
      uncertainty: "balance-uncertainty.json",
      survey: "surveyWorld",
      wildDifficulty: "console-only; not ingested",
    },
    patch: {
      id: "B08",
      coefficient: "DAZE_MULT",
      value: DAZE_MULT,
      rationale:
        "B01 isolated always-strike Volt's lead to daze. B08 changes only DAZE_MULT from 0.7 to 0.78. " +
        "The patch is kept because the largest strike gap closes on report and holdout seeds and the " +
        "ticket constraints still hold. One coefficient does not put every element in 45-55% under AI.",
      source: "docs/ARCADE-MATH.md",
    },
    governance: {
      rankedLive: liveRanked,
      rankedGate: rankedGateOpen() ? "pass" : "fail",
      openArena,
      levelCaps: {
        liveFriendly: FRIENDLY_LEVEL_CAP,
        maxAdditional: MAX_ADDITIONAL_LEVEL_CAPS,
        additional,
        voteOpen: false,
        note:
          "A later season may add at most two extra level caps by vote. No vote is open while " +
          "ranked is off. Training downscale already exists for a format cap; live duels still " +
          "scale both parties to level 5.",
      },
    },
    simulation: {
      level: 5,
      format: "1v1",
      statuses: true,
      seeds: matchups.seeds,
      seedStart: matchups.seedStart,
      seats: "both",
      drawScore: 0.5,
      pickRateNote:
        "B02 enumerates every ordered element pair, so simulation pick rates are uniform by " +
        "construction. They are not player preference. Live pick rates stay unpublished until " +
        "ranked telemetry exists after F10.",
      policies,
    },
    survey: survey
      ? {
          seed: survey.seed,
          camps: survey.camps.length,
          families: familyRates(survey.camps, "families", "C09 habitat families per cohort camp"),
          residentFamilies: familyRates(
            survey.camps,
            "residentFamilies",
            "C09 resident families per cohort camp",
          ),
          inaccessible: [...survey.inaccessible],
          rareUnreached: [...survey.rareUnreached],
        }
      : null,
    live: {
      available: false,
      reason:
        "Ranked is off, the F10 gate is not fully pass, and Expedition does not record public pick or win telemetry.",
    },
  };
}

export function formatSeasonReport(report: SeasonReport): string {
  const lines: string[] = [];
  lines.push(
    `F11 seasonal report  ruleset=${report.ruleset}  generation=${report.generation}  ` +
      `ranked=${report.governance.rankedLive ? "on" : "off"}`,
  );
  lines.push(report.live.reason);
  lines.push(
    `Open Arena: ${report.governance.openArena.status} (${report.governance.openArena.ticket}). ` +
      report.governance.openArena.note,
  );
  lines.push(
    `Level caps: live friendly L${report.governance.levelCaps.liveFriendly}; ` +
      `additional ${report.governance.levelCaps.additional.join(", ") || "(none)"}; ` +
      `vote ${report.governance.levelCaps.voteOpen ? "open" : "closed"}; ` +
      `max additional ${report.governance.levelCaps.maxAdditional}.`,
  );
  lines.push(
    `Patch ${report.patch.id}: ${report.patch.coefficient}=${report.patch.value}. ${report.patch.rationale}`,
  );
  lines.push(report.simulation.pickRateNote);
  lines.push(
    `Simulation L${report.simulation.level} ${report.simulation.format}, seeds ` +
      `${report.simulation.seedStart}-${report.simulation.seedStart + report.simulation.seeds - 1}, both seats.`,
  );
  for (const policy of POLICIES) {
    const row = report.simulation.policies[policy];
    lines.push(`${policy}: matches ${row.matches}, draws ${pct(row.drawRate)}`);
    for (const el of row.elements) {
      const iv = el.winRate.uncertainty;
      const band = iv ? ` [${pct(iv.lo)}, ${pct(iv.hi)}]` : "";
      lines.push(
        `  ${el.element}: pick ${pct(el.pickRate.rate)} n=${el.pickRate.sampleCount}; ` +
          `win ${pct(el.winRate.rate)}${band} n=${el.winRate.sampleCount} ` +
          `(W${el.wins}/L${el.losses}/D${el.draws})`,
      );
    }
  }
  if (report.survey) {
    lines.push(`Survey seed=${report.survey.seed} camps=${report.survey.camps}`);
    lines.push(
      "resident families: " +
        report.survey.residentFamilies
          .map((row) => `${row.family} ${pct(row.pickRate.rate)} n=${row.pickRate.sampleCount}`)
          .join(", "),
    );
  } else {
    lines.push("Survey: omitted");
  }
  lines.push(`Wild difficulty: ${report.sources.wildDifficulty}`);
  return lines.join("\n");
}

export function writeSeasonReport(report: SeasonReport, outPath = defaultSeasonReportPath()): string {
  writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  return outPath;
}

export function generateSeasonReport(opts: {
  matchupPath?: string;
  uncertaintyPath?: string;
  surveySeed?: string;
  includeSurvey?: boolean;
  additionalLevelCaps?: readonly number[];
  outPath?: string;
  generatedAt?: string;
} = {}): SeasonReport {
  const matchups = loadMatchupReport(opts.matchupPath);
  const uncertainty = loadUncertaintyReport(opts.uncertaintyPath);
  const includeSurvey = opts.includeSurvey ?? true;
  const survey = includeSurvey ? surveyWorld(opts.surveySeed ?? DEFAULT_SEED) : null;
  const report = buildSeasonReport({
    matchups,
    uncertainty,
    survey,
    additionalLevelCaps: opts.additionalLevelCaps,
    generatedAt: opts.generatedAt,
  });
  if (opts.outPath !== "") writeSeasonReport(report, opts.outPath ?? defaultSeasonReportPath());
  return report;
}

const ranDirectly = (): boolean => {
  const entry = process.argv[1];
  if (!entry) return false;
  const href = pathToFileURL(resolve(entry)).href;
  return href === import.meta.url || href.toLowerCase() === import.meta.url.toLowerCase();
};

if (ranDirectly()) {
  try {
    const report = generateSeasonReport();
    console.log(formatSeasonReport(report));
    console.log(`Wrote ${defaultSeasonReportPath()}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
