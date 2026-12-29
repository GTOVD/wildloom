// F02 read-only replay fetch. Serves redacted match logs by id. Never lists
// the save directory and never accepts a guest key.
import type { Express, Request, Response } from "express";
import { RULESET_ID } from "@wildloom/protocol";
import {
  configuredReplayDirectory, containsGuestSecret, isSafeReplayId,
  readPublicReplay, serializeReplay,
} from "./replay.js";

export type ReplayHttpResult = {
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

function corsHeaders(origin: string | undefined): Record<string, string> {
  return {
    ...PUBLIC_HEADERS,
    "Access-Control-Allow-Origin": origin || "*",
  };
}

function fail(status: number, error: string, origin?: string): ReplayHttpResult {
  return { status, body: { error }, headers: corsHeaders(origin) };
}

export function replayHttpResponse(
  id: string,
  directory = configuredReplayDirectory(),
  origin?: string,
): ReplayHttpResult {
  if (!isSafeReplayId(id)) return fail(400, "Invalid expedition replay id", origin);
  try {
    const replay = readPublicReplay(directory, id);
    const json = serializeReplay(replay);
    if (containsGuestSecret(json)) return fail(500, "Replay could not be served", origin);
    return {
      status: 200,
      body: {
        ...replay,
        supported: replay.ruleset === RULESET_ID,
        currentRuleset: RULESET_ID,
      },
      headers: {
        ...corsHeaders(origin),
        "Content-Type": "application/json; charset=utf-8",
      },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invalid expedition replay";
    if (message === "Missing expedition replay") return fail(404, message, origin);
    if (message === "Unsupported expedition replay version") return fail(422, message, origin);
    if (message === "Replay contains a guest key") return fail(500, "Replay could not be served", origin);
    return fail(422, message === "Invalid expedition replay id" ? message : "Invalid expedition replay", origin);
  }
}

function apply(res: Response, result: ReplayHttpResult): void {
  for (const [key, value] of Object.entries(result.headers)) res.setHeader(key, value);
  res.status(result.status).json(result.body);
}

export function mountReplayRoutes(app: Express, directory = configuredReplayDirectory()): void {
  app.options("/replays/:id", (req: Request, res: Response) => {
    const origin = typeof req.headers.origin === "string" ? req.headers.origin : undefined;
    for (const [key, value] of Object.entries(corsHeaders(origin))) res.setHeader(key, value);
    res.status(204).end();
  });
  app.get("/replays/:id", (req: Request, res: Response) => {
    const origin = typeof req.headers.origin === "string" ? req.headers.origin : undefined;
    const id = Array.isArray(req.params.id) ? req.params.id[0] ?? "" : req.params.id ?? "";
    apply(res, replayHttpResponse(id, directory, origin));
  });
}
