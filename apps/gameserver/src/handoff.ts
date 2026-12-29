// Signed Auth.js handoff tokens. The web app issues them; this host verifies
// them with the same AUTH_SECRET. Guest keys never appear in the token.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const HANDOFF_AUD = "wildloom-expedition-handoff";
export const HANDOFF_TTL_MS = 5 * 60 * 1000;
export const HANDOFF_VERSION = 1;
const CLOCK_SKEW_MS = 60_000;
const ACCOUNT_ID = /^[A-Za-z0-9_-]{1,128}$/;

export type HandoffClaims = {
  v: typeof HANDOFF_VERSION;
  sub: string;
  aud: typeof HANDOFF_AUD;
  iat: number;
  exp: number;
  nonce: string;
};

function b64url(data: Buffer | string): string {
  return Buffer.from(data).toString("base64url");
}

function hmac(secret: string, payload: string): Buffer {
  return createHmac("sha256", secret).update(payload).digest();
}

export function isAccountId(value: string): boolean {
  return ACCOUNT_ID.test(value);
}

export function configuredHandoffSecret(
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const secret = env.AUTH_SECRET?.trim() || env.EXPEDITION_HANDOFF_SECRET?.trim();
  if (secret) return secret;
  if (env.NODE_ENV !== "production") return "dev-only-secret-please-change";
  return undefined;
}

export function signHandoff(
  secret: string,
  userId: string,
  now = Date.now(),
  nonce = randomBytes(16).toString("hex"),
): string {
  if (!secret) throw new Error("Missing handoff secret");
  if (!isAccountId(userId)) throw new Error("Invalid account id");
  const claims: HandoffClaims = {
    v: HANDOFF_VERSION,
    sub: userId,
    aud: HANDOFF_AUD,
    iat: now,
    exp: now + HANDOFF_TTL_MS,
    nonce,
  };
  const payload = b64url(JSON.stringify(claims));
  return `${payload}.${b64url(hmac(secret, payload))}`;
}

export function verifyHandoff(secret: string, token: string, now = Date.now()): HandoffClaims {
  if (!secret) throw new Error("Missing handoff secret");
  if (typeof token !== "string" || token.length < 16 || token.length > 2048) {
    throw new Error("Invalid handoff");
  }
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) throw new Error("Invalid handoff");
  const [payload, signature] = parts;
  let actual: Buffer;
  try {
    actual = Buffer.from(signature, "base64url");
  } catch {
    throw new Error("Invalid handoff");
  }
  const expected = hmac(secret, payload);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    throw new Error("Invalid handoff");
  }
  let claims: unknown;
  try {
    claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    throw new Error("Invalid handoff");
  }
  if (!claims || typeof claims !== "object") throw new Error("Invalid handoff");
  const c = claims as Record<string, unknown>;
  if (c.v !== HANDOFF_VERSION || c.aud !== HANDOFF_AUD) throw new Error("Invalid handoff");
  if (typeof c.sub !== "string" || !isAccountId(c.sub)) throw new Error("Invalid handoff");
  if (typeof c.nonce !== "string" || !/^[0-9a-f]{32}$/.test(c.nonce)) throw new Error("Invalid handoff");
  if (typeof c.iat !== "number" || typeof c.exp !== "number") throw new Error("Invalid handoff");
  if (!Number.isFinite(c.iat) || !Number.isFinite(c.exp)) throw new Error("Invalid handoff");
  if (c.exp <= c.iat || c.exp - c.iat > HANDOFF_TTL_MS + CLOCK_SKEW_MS) throw new Error("Invalid handoff");
  if (c.iat - now > CLOCK_SKEW_MS) throw new Error("Invalid handoff");
  if (now >= c.exp) throw new Error("Expired handoff");
  return {
    v: HANDOFF_VERSION,
    sub: c.sub,
    aud: HANDOFF_AUD,
    iat: c.iat,
    exp: c.exp,
    nonce: c.nonce,
  };
}
