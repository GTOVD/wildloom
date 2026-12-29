// F11 read-only closed vote inspect. Serves the current vote record, the
// live friendly L5 cap, and Open Arena availability. Never opens ballots,
// never publishes extra caps as live formats, and never enables ranked.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Express, Request, Response } from "express";
import { rankedLive } from "./rankedGate.js";
import {
  FRIENDLY_LEVEL_CAP,
  SeasonVoteError,
  defaultClosedVote,
  liveAdditionalLevelCaps,
  liveFriendlyLevelCap,
  loadSeasonVote,
  type SeasonVoteRecord,
} from "./seasonVote.js";

export const SEASON_VOTE_HTTP_PATH = "/season-vote";

export type SeasonVoteOpenArena = {
  live: boolean;
  status: "available" | "planned";
};

export type SeasonVoteInspect = {
  vote: SeasonVoteRecord;
  liveFriendly: typeof FRIENDLY_LEVEL_CAP;
  liveAdditional: [];
  openArena: SeasonVoteOpenArena;
  ballotsClosed: true;
  rankedLive: false;
};

export type SeasonVoteHttpResult = {
  status: number;
  body: unknown;
  headers: Record<string, string>;
};

const PUBLIC_HEADERS = {
  "Cache-Control": "no-store",
  "Cross-Origin-Resource-Policy": "cross-origin",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  Vary: "Origin",
};

const HERE = dirname(fileURLToPath(import.meta.url));

function corsHeaders(origin: string | undefined): Record<string, string> {
  return {
    ...PUBLIC_HEADERS,
    "Access-Control-Allow-Origin": origin || "*",
  };
}

function fail(status: number, error: string, origin?: string): SeasonVoteHttpResult {
  return { status, body: { error }, headers: corsHeaders(origin) };
}

function ok(body: unknown, origin?: string): SeasonVoteHttpResult {
  return {
    status: 200,
    body,
    headers: {
      ...corsHeaders(origin),
      "Content-Type": "application/json; charset=utf-8",
    },
  };
}

export function defaultSeasonVotePath(): string {
  return join(HERE, "..", "season-vote.json");
}

function sourceHas(path: string, needle: string): boolean {
  return existsSync(path) && readFileSync(path, "utf8").includes(needle);
}

/** Live Open Arena stays available beside any listed extra caps. */
export function detectHostOpenArena(opts: {
  hostSource?: string;
  clientSource?: string;
} = {}): SeasonVoteOpenArena {
  const hostLive = opts.hostSource !== undefined
    ? opts.hostSource.includes("arena-enter")
    : sourceHas(join(HERE, "expedition.ts"), "arena-enter")
      || sourceHas(join(HERE, "expedition.js"), "arena-enter");
  const clientPath = join(HERE, "..", "..", "web", "src", "game", "expedition", "Expedition.tsx");
  const clientLive = opts.clientSource !== undefined
    ? opts.clientSource.includes("arena-enter")
      || opts.clientSource.includes("ArenaPanel")
      || opts.clientSource.includes("Open Arena")
    : sourceHas(clientPath, "arena-enter")
      || sourceHas(clientPath, "ArenaPanel")
      || sourceHas(clientPath, "Open Arena");
  if (hostLive && clientLive) return { live: true, status: "available" };
  return { live: false, status: "planned" };
}

export function readClosedSeasonVote(path = defaultSeasonVotePath()): SeasonVoteRecord {
  if (rankedLive()) {
    throw new SeasonVoteError("F11 vote record must not run with ranked live");
  }
  if (!existsSync(path)) return defaultClosedVote();
  return loadSeasonVote(path);
}

export function seasonVoteInspect(
  path = defaultSeasonVotePath(),
  openArena = detectHostOpenArena(),
): SeasonVoteInspect {
  const vote = readClosedSeasonVote(path);
  return {
    vote,
    liveFriendly: liveFriendlyLevelCap(vote),
    liveAdditional: liveAdditionalLevelCaps(vote),
    openArena,
    ballotsClosed: true,
    rankedLive: false,
  };
}

export function seasonVoteHttpResponse(
  path = defaultSeasonVotePath(),
  origin?: string,
  openArena = detectHostOpenArena(),
): SeasonVoteHttpResult {
  try {
    return ok(seasonVoteInspect(path, openArena), origin);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invalid season vote record";
    if (error instanceof SeasonVoteError) return fail(422, message, origin);
    return fail(422, "Invalid season vote record", origin);
  }
}

function apply(res: Response, result: SeasonVoteHttpResult): void {
  for (const [key, value] of Object.entries(result.headers)) res.setHeader(key, value);
  res.status(result.status).json(result.body);
}

function originOf(req: Request): string | undefined {
  return typeof req.headers.origin === "string" ? req.headers.origin : undefined;
}

export function mountSeasonVoteRoutes(
  app: Express,
  path = defaultSeasonVotePath(),
): void {
  app.options(SEASON_VOTE_HTTP_PATH, (req: Request, res: Response) => {
    const origin = originOf(req);
    for (const [key, value] of Object.entries(corsHeaders(origin))) res.setHeader(key, value);
    res.status(204).end();
  });
  app.get(SEASON_VOTE_HTTP_PATH, (req: Request, res: Response) => {
    apply(res, seasonVoteHttpResponse(path, originOf(req)));
  });
}
