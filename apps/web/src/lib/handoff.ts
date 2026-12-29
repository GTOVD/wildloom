// Issue a short-lived HMAC handoff after Auth.js has already authenticated
// the user. The gameserver verifies this token with the same AUTH_SECRET.
import { createHmac, randomBytes } from "node:crypto";

export const HANDOFF_AUD = "wildloom-expedition-handoff";
export const HANDOFF_TTL_MS = 5 * 60 * 1000;
export const HANDOFF_VERSION = 1;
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

export function isAccountId(value: string): boolean {
  return ACCOUNT_ID.test(value);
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
  const signature = createHmac("sha256", secret).update(payload).digest();
  return `${payload}.${b64url(signature)}`;
}
