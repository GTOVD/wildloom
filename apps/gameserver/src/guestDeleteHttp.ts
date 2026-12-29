// Guest save deletion. Guest keys travel in the POST body, never in the URL.
import type { Express, Request, Response } from "express";
import express from "express";
import { GuestDeleteError, deleteGuestSave, type GuestDeleteResult } from "./guestDelete.js";

export type GuestDeleteHttpContext = {
  directory: string;
  replayDirectory?: string;
  forgetGuest?: (digest: string) => void;
};

export type GuestDeleteHttpResult = {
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

function fail(status: number, error: string, origin?: string): GuestDeleteHttpResult {
  return { status, body: { error }, headers: corsHeaders(origin) };
}

function originOf(req: Request): string | undefined {
  return typeof req.headers.origin === "string" ? req.headers.origin : undefined;
}

export function guestDeleteHttpResponse(
  body: unknown,
  context: GuestDeleteHttpContext,
  origin?: string,
): GuestDeleteHttpResult {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return fail(400, "Invalid guest deletion request", origin);
  }
  const msg = body as Record<string, unknown>;
  try {
    const result: GuestDeleteResult = deleteGuestSave({
      directory: context.directory,
      guestKey: msg.guestKey,
      confirm: msg.confirm,
      forgetGuest: context.forgetGuest,
      replayDirectory: context.replayDirectory,
    });
    return {
      status: 200,
      body: result,
      headers: { ...corsHeaders(origin), "Content-Type": "application/json; charset=utf-8" },
    };
  } catch (error) {
    if (error instanceof GuestDeleteError) return fail(error.status, error.message, origin);
    return fail(500, "Host could not delete this guest save", origin);
  }
}

function apply(res: Response, result: GuestDeleteHttpResult): void {
  for (const [key, value] of Object.entries(result.headers)) res.setHeader(key, value);
  res.status(result.status).json(result.body);
}

export function mountGuestDeleteRoutes(app: Express, context: GuestDeleteHttpContext): void {
  app.options("/expedition/delete", (req: Request, res: Response) => {
    for (const [key, value] of Object.entries(corsHeaders(originOf(req)))) res.setHeader(key, value);
    res.status(204).end();
  });
  app.post("/expedition/delete", express.json({ limit: "4kb" }), (req: Request, res: Response) => {
    apply(res, guestDeleteHttpResponse(req.body, context, originOf(req)));
  });
}
