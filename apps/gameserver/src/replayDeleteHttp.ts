// Replay deletion by participant guest key. Keys travel in the POST body.
import type { Express, Request, Response } from "express";
import express from "express";
import { ReplayDeleteError, deleteReplayByParticipant, type ReplayDeleteResult } from "./replayDelete.js";

export type ReplayDeleteHttpResult = {
  status: number;
  body: unknown;
  headers: Record<string, string>;
};

const PUBLIC_HEADERS = {
  "Cache-Control": "no-store",
  "Cross-Origin-Resource-Policy": "cross-origin",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type",
  Vary: "Origin",
};

function corsHeaders(origin: string | undefined): Record<string, string> {
  return {
    ...PUBLIC_HEADERS,
    "Access-Control-Allow-Origin": origin || "*",
  };
}

function fail(status: number, error: string, origin?: string): ReplayDeleteHttpResult {
  return { status, body: { error }, headers: corsHeaders(origin) };
}

function originOf(req: Request): string | undefined {
  return typeof req.headers.origin === "string" ? req.headers.origin : undefined;
}

function replayIdOf(req: Request): string {
  return Array.isArray(req.params.id) ? req.params.id[0] ?? "" : req.params.id ?? "";
}

export function replayDeleteHttpResponse(
  id: string,
  body: unknown,
  directory: string,
  origin?: string,
): ReplayDeleteHttpResult {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return fail(400, "Invalid replay deletion request", origin);
  }
  const msg = body as Record<string, unknown>;
  try {
    const result: ReplayDeleteResult = deleteReplayByParticipant({
      directory,
      id,
      guestKey: msg.guestKey,
      confirm: msg.confirm,
    });
    return {
      status: 200,
      body: result,
      headers: { ...corsHeaders(origin), "Content-Type": "application/json; charset=utf-8" },
    };
  } catch (error) {
    if (error instanceof ReplayDeleteError) return fail(error.status, error.message, origin);
    return fail(500, "Host could not delete this replay", origin);
  }
}

function apply(res: Response, result: ReplayDeleteHttpResult): void {
  for (const [key, value] of Object.entries(result.headers)) res.setHeader(key, value);
  res.status(result.status).json(result.body);
}

export function mountReplayDeleteRoutes(app: Express, directory: string): void {
  app.options("/replays/:id/delete", (req: Request, res: Response) => {
    for (const [key, value] of Object.entries(corsHeaders(originOf(req)))) res.setHeader(key, value);
    res.status(204).end();
  });
  app.post("/replays/:id/delete", express.json({ limit: "4kb" }), (req: Request, res: Response) => {
    apply(res, replayDeleteHttpResponse(replayIdOf(req), req.body, directory, originOf(req)));
  });
}
