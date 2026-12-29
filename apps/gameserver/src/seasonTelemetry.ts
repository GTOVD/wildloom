// F11 live seasonal telemetry. Record friendly and wild pick/win counts as
// matches finish. Aggregates only: no guest keys, names, or trainer ids.
// Ranked stays off. Open Arena bouts are not mixed into these counts.
// Live rates publish a 95% Wilson score interval once the sample is large
// enough. B03 paired bootstrap needs per-seed clusters, which this store
// does not keep.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ELEMENTS, type Element } from "./arcadeBattle.js";
import type { Replay, ReplayDraft } from "./replay.js";

export const SEASON_TELEMETRY_VERSION = 1;
export const SEASON_TELEMETRY_FILE = "season-telemetry.json";
export const SEEN_MATCH_LIMIT = 4000;

/** 95% Wilson score interval for live pick and win rates. */
export const LIVE_UNCERTAINTY_METHOD = "Wilson score interval";
export const LIVE_UNCERTAINTY_LEVEL = 0.95;
/** Below this sample count the report keeps the count and publishes uncertainty: null. */
export const LIVE_UNCERTAINTY_MIN_SAMPLES = 30;
const WILSON_Z_95 = 1.959963984540054;

const GUEST_KEY = /[0-9a-f]{64}/i;
const MATCH_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

export type TelemetryFormat = "friendly" | "wild";
export type TelemetryResult = "p1" | "p2" | "draw";

export type ElementTally = {
  picks: number;
  wins: number;
  losses: number;
  draws: number;
};

export type FormatTally = {
  matches: number;
  draws: number;
  appearances: number;
  elements: Record<Element, ElementTally>;
};

export type SeasonTelemetrySnapshot = {
  version: typeof SEASON_TELEMETRY_VERSION;
  updatedAt: string;
  seen: string[];
  friendly: FormatTally;
  wild: FormatTally;
};

export type FinishedMatchTelemetry = {
  matchId: string;
  format: TelemetryFormat;
  p1Elements: readonly Element[];
  p2Elements: readonly Element[];
  result: TelemetryResult;
  at?: string;
};

export type LiveRateUncertainty = {
  method: typeof LIVE_UNCERTAINTY_METHOD;
  level: typeof LIVE_UNCERTAINTY_LEVEL;
  lo: number;
  hi: number;
  width: number;
};

export type TelemetryWriter = (file: string, data: string) => void;

export const defaultTelemetryWrite: TelemetryWriter = (file, data) => {
  writeFileSync(file, data, "utf8");
};

function invalid(message: string): never {
  throw new Error(message);
}

function emptyElement(): ElementTally {
  return { picks: 0, wins: 0, losses: 0, draws: 0 };
}

function emptyFormat(): FormatTally {
  const elements = {} as Record<Element, ElementTally>;
  for (const element of ELEMENTS) elements[element] = emptyElement();
  return { matches: 0, draws: 0, appearances: 0, elements };
}

export function emptySeasonTelemetry(updatedAt = new Date().toISOString()): SeasonTelemetrySnapshot {
  return {
    version: SEASON_TELEMETRY_VERSION,
    updatedAt,
    seen: [],
    friendly: emptyFormat(),
    wild: emptyFormat(),
  };
}

function assertMatchId(value: unknown): string {
  if (typeof value !== "string" || !MATCH_ID.test(value)) invalid("match id must be a short opaque id");
  if (GUEST_KEY.test(value)) invalid("match id must not be a guest key or save digest");
  return value;
}

function assertResult(value: unknown): TelemetryResult {
  if (value === "p1" || value === "p2" || value === "draw") return value;
  invalid("result must be p1, p2, or draw");
}

function assertFormat(value: unknown): TelemetryFormat {
  if (value === "friendly" || value === "wild") return value;
  invalid("format must be friendly or wild");
}

function assertElement(value: unknown): Element {
  if (typeof value === "string" && (ELEMENTS as readonly string[]).includes(value)) {
    return value as Element;
  }
  invalid("unknown element");
}

function cloneTally(tally: ElementTally): ElementTally {
  return { picks: tally.picks, wins: tally.wins, losses: tally.losses, draws: tally.draws };
}

function cloneFormat(format: FormatTally): FormatTally {
  const elements = {} as Record<Element, ElementTally>;
  for (const element of ELEMENTS) elements[element] = cloneTally(format.elements[element] ?? emptyElement());
  return {
    matches: format.matches,
    draws: format.draws,
    appearances: format.appearances,
    elements,
  };
}

export function cloneSeasonTelemetry(snapshot: SeasonTelemetrySnapshot): SeasonTelemetrySnapshot {
  return {
    version: SEASON_TELEMETRY_VERSION,
    updatedAt: snapshot.updatedAt,
    seen: [...snapshot.seen],
    friendly: cloneFormat(snapshot.friendly),
    wild: cloneFormat(snapshot.wild),
  };
}

function readCount(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    invalid(`${label} must be a non-negative integer`);
  }
  return value;
}

function readFormat(raw: unknown, label: string): FormatTally {
  if (!raw || typeof raw !== "object") invalid(`Invalid ${label} telemetry`);
  const value = raw as Record<string, unknown>;
  const elementsRaw = value.elements;
  if (!elementsRaw || typeof elementsRaw !== "object") invalid(`Invalid ${label} elements`);
  const format = emptyFormat();
  format.matches = readCount(value.matches, `${label} matches`);
  format.draws = readCount(value.draws, `${label} draws`);
  format.appearances = readCount(value.appearances, `${label} appearances`);
  for (const element of ELEMENTS) {
    const row = (elementsRaw as Record<string, unknown>)[element];
    if (row === undefined) continue;
    if (!row || typeof row !== "object") invalid(`Invalid ${label} ${element}`);
    const tally = row as Record<string, unknown>;
    format.elements[element] = {
      picks: readCount(tally.picks, `${label} ${element} picks`),
      wins: readCount(tally.wins, `${label} ${element} wins`),
      losses: readCount(tally.losses, `${label} ${element} losses`),
      draws: readCount(tally.draws, `${label} ${element} draws`),
    };
  }
  return format;
}

export function validateSeasonTelemetry(raw: unknown): SeasonTelemetrySnapshot {
  if (!raw || typeof raw !== "object") invalid("Invalid season telemetry");
  const value = raw as Record<string, unknown>;
  if (typeof value.version === "number" && value.version > SEASON_TELEMETRY_VERSION) {
    throw new Error("Unsupported season telemetry version");
  }
  if (value.version !== SEASON_TELEMETRY_VERSION) invalid("Invalid season telemetry");
  const seen = Array.isArray(value.seen) ? value.seen.map((id) => assertMatchId(id)) : [];
  return {
    version: SEASON_TELEMETRY_VERSION,
    updatedAt: typeof value.updatedAt === "string" ? value.updatedAt : new Date().toISOString(),
    seen,
    friendly: readFormat(value.friendly, "friendly"),
    wild: readFormat(value.wild, "wild"),
  };
}

export function telemetryHasSamples(snapshot: SeasonTelemetrySnapshot | null | undefined): boolean {
  if (!snapshot) return false;
  return snapshot.friendly.matches + snapshot.wild.matches > 0;
}

/**
 * Wilson score interval for a binomial proportion. `successes` may be
 * fractional so a live win-rate draw can count as half a win, matching
 * the published score. Bounds stay in [0, 1].
 */
export function wilsonScoreInterval(
  successes: number,
  sampleCount: number,
): { lo: number; hi: number; width: number } {
  if (!Number.isFinite(successes) || !Number.isInteger(sampleCount) || sampleCount <= 0) {
    invalid("Wilson interval needs a positive integer sample count");
  }
  if (successes < 0 || successes > sampleCount) {
    invalid("Wilson successes must lie between 0 and the sample count");
  }
  const n = sampleCount;
  const p = successes / n;
  const z = WILSON_Z_95;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const margin = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  const lo = Math.max(0, center - margin);
  const hi = Math.min(1, center + margin);
  return { lo, hi, width: hi - lo };
}

/** Live pick/win uncertainty, or null when the sample is too small. */
export function liveRateUncertainty(
  successes: number,
  sampleCount: number,
): LiveRateUncertainty | null {
  if (!Number.isInteger(sampleCount) || sampleCount < LIVE_UNCERTAINTY_MIN_SAMPLES) {
    return null;
  }
  const interval = wilsonScoreInterval(successes, sampleCount);
  return {
    method: LIVE_UNCERTAINTY_METHOD,
    level: LIVE_UNCERTAINTY_LEVEL,
    lo: interval.lo,
    hi: interval.hi,
    width: interval.width,
  };
}

export function seasonTelemetryPath(directory: string): string {
  return join(directory, SEASON_TELEMETRY_FILE);
}

export function telemetryDirectoryForReplays(replayDir: string): string {
  return dirname(replayDir);
}

export function defaultSeasonTelemetryPath(
  saves = process.env.EXPEDITION_SAVES || "data/expedition",
  explicit = process.env.EXPEDITION_SEASON_TELEMETRY,
): string {
  const override = explicit?.trim();
  if (override) return override;
  return seasonTelemetryPath(saves);
}

export function loadSeasonTelemetry(path: string): SeasonTelemetrySnapshot | null {
  if (!existsSync(path)) return null;
  return validateSeasonTelemetry(JSON.parse(readFileSync(path, "utf8")));
}

export function writeSeasonTelemetry(
  path: string,
  snapshot: SeasonTelemetrySnapshot,
  write: TelemetryWriter = defaultTelemetryWrite,
): string {
  mkdirSync(dirname(path), { recursive: true });
  const clean = validateSeasonTelemetry(snapshot);
  const json = `${JSON.stringify(clean, null, 2)}\n`;
  if (GUEST_KEY.test(json)) throw new Error("Season telemetry contains a guest key");
  const tmp = `${path}.tmp`;
  write(tmp, json);
  renameSync(tmp, path);
  return path;
}

function applyOutcome(tally: ElementTally, outcome: "win" | "loss" | "draw"): void {
  tally.picks += 1;
  if (outcome === "win") tally.wins += 1;
  else if (outcome === "loss") tally.losses += 1;
  else tally.draws += 1;
}

function seatOutcome(result: TelemetryResult, seat: "p1" | "p2"): "win" | "loss" | "draw" {
  if (result === "draw") return "draw";
  return result === seat ? "win" : "loss";
}

function recordSide(
  format: FormatTally,
  elements: readonly Element[],
  outcome: "win" | "loss" | "draw",
): void {
  for (const element of elements) {
    applyOutcome(format.elements[assertElement(element)]!, outcome);
    format.appearances += 1;
  }
}

/** Opening roster elements from a finished replay or draft. */
export function openingElements(side: { team: readonly { element: Element }[] }): Element[] {
  return side.team.map((creature) => assertElement(creature.element));
}

export function telemetryFromReplay(
  replay: Pick<Replay, "id" | "kind" | "p1" | "p2" | "terminal"> | Pick<ReplayDraft, "id" | "kind" | "p1" | "p2">,
  result: TelemetryResult | null,
  format?: TelemetryFormat,
): FinishedMatchTelemetry | null {
  if (result !== "p1" && result !== "p2" && result !== "draw") return null;
  const resolved = format ?? (replay.kind === "wild" ? "wild" : "friendly");
  return {
    matchId: replay.id,
    format: resolved,
    p1Elements: openingElements(replay.p1),
    p2Elements: openingElements(replay.p2),
    result,
  };
}

export function recordFinishedMatch(
  snapshot: SeasonTelemetrySnapshot,
  input: FinishedMatchTelemetry,
): { snapshot: SeasonTelemetrySnapshot; duplicate: boolean } {
  const matchId = assertMatchId(input.matchId);
  const formatName = assertFormat(input.format);
  const result = assertResult(input.result);
  if (snapshot.seen.includes(matchId)) {
    return { snapshot: cloneSeasonTelemetry(snapshot), duplicate: true };
  }
  const next = cloneSeasonTelemetry(snapshot);
  const format = next[formatName];
  format.matches += 1;
  if (result === "draw") format.draws += 1;
  if (formatName === "friendly") {
    recordSide(format, input.p1Elements, seatOutcome(result, "p1"));
    recordSide(format, input.p2Elements, seatOutcome(result, "p2"));
  } else {
    // Wild hunts publish the trainer roster as picks. The wild side is an
    // encounter, not a player pick, so it does not enter the pick tally.
    recordSide(format, input.p1Elements, seatOutcome(result, "p1"));
  }
  next.seen.push(matchId);
  if (next.seen.length > SEEN_MATCH_LIMIT) {
    next.seen = next.seen.slice(next.seen.length - SEEN_MATCH_LIMIT);
  }
  next.updatedAt = input.at ?? new Date().toISOString();
  return { snapshot: next, duplicate: false };
}

type HostStore = {
  snapshot: SeasonTelemetrySnapshot;
  path: string;
};

const hostStores = new Map<string, HostStore>();

function hostStore(directory: string): HostStore {
  const existing = hostStores.get(directory);
  if (existing) return existing;
  const path = seasonTelemetryPath(directory);
  const loaded = loadSeasonTelemetry(path) ?? emptySeasonTelemetry();
  const created = { snapshot: loaded, path };
  hostStores.set(directory, created);
  return created;
}

/** Host hook for a finished friendly duel or wild hunt. Never enables ranked. */
export function recordHostFinishedMatch(input: {
  matchId: string;
  replayDir: string;
  format: TelemetryFormat;
  p1Elements: readonly Element[];
  p2Elements: readonly Element[];
  result: TelemetryResult;
}): { duplicate: boolean; path: string } {
  const directory = telemetryDirectoryForReplays(input.replayDir);
  const store = hostStore(directory);
  const recorded = recordFinishedMatch(store.snapshot, {
    matchId: input.matchId,
    format: input.format,
    p1Elements: input.p1Elements,
    p2Elements: input.p2Elements,
    result: input.result,
  });
  store.snapshot = recorded.snapshot;
  if (!recorded.duplicate) writeSeasonTelemetry(store.path, store.snapshot);
  return { duplicate: recorded.duplicate, path: store.path };
}

export function readHostSeasonTelemetry(replayDir: string): SeasonTelemetrySnapshot {
  return cloneSeasonTelemetry(hostStore(telemetryDirectoryForReplays(replayDir)).snapshot);
}
