/** Private-link helpers for the expedition world menu and join URL. */

const CODE = /^[A-HJ-NP-Z2-9]{8}$/;

export function normalizeInviteCode(raw: unknown): string | undefined {
  if (typeof raw !== "string") return;
  const code = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  return CODE.test(code) ? code : undefined;
}

export function inviteCodeFromSearch(search: string): string | undefined {
  try {
    return normalizeInviteCode(new URLSearchParams(search).get("invite"));
  } catch {
    return;
  }
}

export function privateInviteHref(pageOrigin: string, worldOrigin: string, code: string): string {
  const invite = normalizeInviteCode(code);
  if (!invite) return "";
  return `${pageOrigin}/?world=${encodeURIComponent(worldOrigin)}&invite=${encodeURIComponent(invite)}`;
}
