// F06 HTTP attach. Guest keys travel in the POST body, never in the URL.
import type { Express, Request, Response } from "express";
import express from "express";
import {
  AccountError, attachAccount, deleteAccountCollection, guestDigest,
  previewAccountAttach, GUEST_KEY, type AccountDeleteResult, type AccountPreview,
} from "./account.js";
import { configuredHandoffSecret } from "./handoff.js";
import type { SaveWriter } from "./save.js";

export type AccountHttpContext = {
  directory: string;
  secret?: string;
  write?: SaveWriter;
  beforeAttach?: (digest: string) => void;
  afterAttach?: (digest: string) => void;
  beforeDelete?: (digest: string) => void;
  afterDelete?: (digest: string) => void;
};

export type AccountHttpResult = {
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

function fail(status: number, error: string, origin?: string, preview?: AccountPreview): AccountHttpResult {
  return { status, body: preview ? { error, preview } : { error }, headers: corsHeaders(origin) };
}

function originOf(req: Request): string | undefined {
  return typeof req.headers.origin === "string" ? req.headers.origin : undefined;
}

export function accountHttpResponse(
  body: unknown,
  context: AccountHttpContext,
  origin?: string,
): AccountHttpResult {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return fail(400, "Invalid account request", origin);
  }
  const msg = body as Record<string, unknown>;
  const secret = context.secret ?? configuredHandoffSecret();
  const step = msg.step === "attach" ? "attach" : "preview";
  try {
    if (step === "preview") {
      const preview = previewAccountAttach({
        directory: context.directory,
        secret,
        guestKey: msg.guestKey,
        handoff: msg.handoff,
      });
      return {
        status: 200,
        body: preview,
        headers: { ...corsHeaders(origin), "Content-Type": "application/json; charset=utf-8" },
      };
    }
    if (typeof msg.guestKey === "string" && GUEST_KEY.test(msg.guestKey)) {
      context.beforeAttach?.(guestDigest(msg.guestKey));
    }
    const result = attachAccount({
      directory: context.directory,
      secret,
      guestKey: msg.guestKey,
      handoff: msg.handoff,
      confirmOwnership: msg.confirmOwnership,
      choice: msg.choice,
      write: context.write,
    });
    context.afterAttach?.(result.digest);
    return {
      status: 200,
      body: result,
      headers: { ...corsHeaders(origin), "Content-Type": "application/json; charset=utf-8" },
    };
  } catch (error) {
    if (error instanceof AccountError) return fail(error.status, error.message, origin, error.preview);
    return fail(500, "Host could not complete account linking", origin);
  }
}

export function accountDeleteHttpResponse(
  body: unknown,
  context: AccountHttpContext,
  origin?: string,
): AccountHttpResult {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return fail(400, "Invalid account deletion request", origin);
  }
  const msg = body as Record<string, unknown>;
  const secret = context.secret ?? configuredHandoffSecret();
  try {
    const result: AccountDeleteResult = deleteAccountCollection({
      directory: context.directory,
      secret,
      handoff: msg.handoff,
      confirm: msg.confirm,
      beforeDelete: context.beforeDelete,
      afterDelete: context.afterDelete,
    });
    return {
      status: 200,
      body: result,
      headers: { ...corsHeaders(origin), "Content-Type": "application/json; charset=utf-8" },
    };
  } catch (error) {
    if (error instanceof AccountError) return fail(error.status, error.message, origin, error.preview);
    return fail(500, "Host could not delete this account collection", origin);
  }
}

function apply(res: Response, result: AccountHttpResult): void {
  for (const [key, value] of Object.entries(result.headers)) res.setHeader(key, value);
  res.status(result.status).json(result.body);
}

export function mountAccountRoutes(app: Express, context: AccountHttpContext): void {
  app.options("/expedition/account", (req: Request, res: Response) => {
    for (const [key, value] of Object.entries(corsHeaders(originOf(req)))) res.setHeader(key, value);
    res.status(204).end();
  });
  app.post("/expedition/account", express.json({ limit: "8kb" }), (req: Request, res: Response) => {
    apply(res, accountHttpResponse(req.body, context, originOf(req)));
  });
  app.options("/expedition/account/delete", (req: Request, res: Response) => {
    for (const [key, value] of Object.entries(corsHeaders(originOf(req)))) res.setHeader(key, value);
    res.status(204).end();
  });
  app.post("/expedition/account/delete", express.json({ limit: "8kb" }), (req: Request, res: Response) => {
    apply(res, accountDeleteHttpResponse(req.body, context, originOf(req)));
  });
}
