// F08 read-only rating inspect. Serves one player's stored rating or one
// settled match receipt. Never lists the store, never settles, and never
// accepts a guest key or save digest.
import { createHash } from "node:crypto";
import type { Express, Request, Response } from "express";
import {
  assertToken,
  emptyRatedPlayer,
  type RatedPlayer,
  type RatingStore,
  type SettlementReceipt,
} from "@wildloom/rating";

export const RATING_GAME = "expedition";
export const RATING_FORMAT = "ladder";

export type RatingHttpResult = {
  status: number;
  body: unknown;
  headers: Record<string, string>;
};

export type RatingInspect = {
  inspectRating(playerId: string, game?: string, format?: string): Promise<RatedPlayer>;
  inspectSettlement(matchId: string): Promise<SettlementReceipt | undefined>;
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

function fail(status: number, error: string, origin?: string): RatingHttpResult {
  return { status, body: { error }, headers: corsHeaders(origin) };
}

function ok(body: unknown, origin?: string): RatingHttpResult {
  return {
    status: 200,
    body,
    headers: {
      ...corsHeaders(origin),
      "Content-Type": "application/json; charset=utf-8",
    },
  };
}

/** Stable opaque rating id. Never the guest key or save digest. */
export function ratingPlayerId(stableId: string): string {
  if (typeof stableId !== "string" || !stableId) {
    throw new Error("Invalid rating subject");
  }
  return `r-${createHash("sha256").update(`wildloom-rating-v1:${stableId}`).digest("hex").slice(0, 32)}`;
}

export function configuredRatingDirectory(raw = process.env.EXPEDITION_RATINGS): string {
  const value = raw?.trim();
  return value || "data/ratings";
}

function readToken(value: unknown, label: string): string {
  return assertToken(value, label);
}

export async function ratingHttpResponse(
  playerId: string,
  store: RatingStore | RatingInspect,
  query: { game?: unknown; format?: unknown } = {},
  origin?: string,
): Promise<RatingHttpResult> {
  try {
    const id = readToken(playerId, "playerId");
    const game = query.game === undefined || query.game === "" ? RATING_GAME : readToken(query.game, "game");
    const format = query.format === undefined || query.format === "" ? RATING_FORMAT : readToken(query.format, "format");
    const player = "inspectRating" in store
      ? await store.inspectRating(id, game, format)
      : await store.getRating(id, game, format);
    return ok({ playerId: id, game, format, player }, origin);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invalid rating lookup";
    if (/guest key|save digest|opaque id/.test(message)) return fail(400, message, origin);
    return fail(422, "Invalid rating lookup", origin);
  }
}

export async function ratingSettlementHttpResponse(
  matchId: string,
  store: RatingStore | RatingInspect,
  origin?: string,
): Promise<RatingHttpResult> {
  try {
    const id = readToken(matchId, "match result id");
    const receipt = "inspectSettlement" in store
      ? await store.inspectSettlement(id)
      : await store.getSettlement(id);
    if (!receipt) return fail(404, "Missing rating settlement", origin);
    return ok({
      matchId: receipt.matchId,
      applied: false,
      game: receipt.game,
      format: receipt.format,
      playerId: receipt.playerId,
      opponentId: receipt.opponentId,
      outcome: receipt.outcome,
      playerBefore: receipt.playerBefore,
      opponentBefore: receipt.opponentBefore,
      playerAfter: receipt.playerAfter,
      opponentAfter: receipt.opponentAfter,
    }, origin);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invalid rating lookup";
    if (/guest key|save digest|opaque id/.test(message)) return fail(400, message, origin);
    return fail(422, "Invalid rating lookup", origin);
  }
}

export function emptyRatingInspect(): RatingInspect {
  return {
    async inspectRating() {
      return emptyRatedPlayer();
    },
    async inspectSettlement() {
      return undefined;
    },
  };
}

function apply(res: Response, result: RatingHttpResult): void {
  for (const [key, value] of Object.entries(result.headers)) res.setHeader(key, value);
  res.status(result.status).json(result.body);
}

function param(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

function originOf(req: Request): string | undefined {
  return typeof req.headers.origin === "string" ? req.headers.origin : undefined;
}

export function mountRatingInspectRoutes(app: Express, store: RatingStore | RatingInspect): void {
  app.options("/ratings/matches/:matchId", (req: Request, res: Response) => {
    const origin = originOf(req);
    for (const [key, value] of Object.entries(corsHeaders(origin))) res.setHeader(key, value);
    res.status(204).end();
  });
  app.get("/ratings/matches/:matchId", (req: Request, res: Response) => {
    void ratingSettlementHttpResponse(param(req.params.matchId), store, originOf(req))
      .then((result) => apply(res, result));
  });
  app.options("/ratings/:playerId", (req: Request, res: Response) => {
    const origin = originOf(req);
    for (const [key, value] of Object.entries(corsHeaders(origin))) res.setHeader(key, value);
    res.status(204).end();
  });
  app.get("/ratings/:playerId", (req: Request, res: Response) => {
    void ratingHttpResponse(param(req.params.playerId), store, {
      game: req.query.game,
      format: req.query.format,
    }, originOf(req)).then((result) => apply(res, result));
  });
}
