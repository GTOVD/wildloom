// Host-side expedition moderation. Guest keys are never stored; mutes, bans
// and reports use the same SHA-256 digest as save files. Moderator actions
// fail closed unless EXPEDITION_MOD_SECRET or EXPEDITION_MOD_ALLOWLIST is set.
import { createHash, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { guestDigest } from "./account.js";

export const MODERATION_FILE = "moderation.json";
export const REPORT_REASON_MAX = 200;
export const REPORT_LIMIT = 500;
export const REPORT_LIST_LIMIT = 50;
export const REVIEW_LIMIT = 500;
const HEX64 = /^[0-9a-f]{64}$/;
const REVIEW_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/;
const REVIEW_KIND = /^[a-z][a-z0-9_]{0,31}$/;
const GUEST_SECRET = /[0-9a-f]{64}/i;

export type ModerationAction = "mute" | "kick" | "ban" | "unmute" | "unban";
export type ModerationIntentTag = "report" | "modauth" | "flags" | "reports" | "dismiss" | ModerationAction;

export type ModerationReport = {
  id: string;
  at: number;
  from: string;
  target: string;
  reason: string;
  status: "open" | "closed";
};

/** Open integrity flag copied onto the book for moderator review. Never a ban. */
export type ModerationReview = {
  id: string;
  source: "integrity";
  kind: string;
  status: "open";
  disposition: "review";
  playerIds: [string, string];
  matchIds: string[];
  reason: string;
  at: number;
};

export type IntegrityReviewFlag = {
  id: string;
  kind: string;
  status?: string;
  disposition?: string;
  playerIds: readonly string[];
  matchIds: readonly string[];
  reason: string;
  at: number;
};

export type ModerationBook = {
  version: 1;
  muted: string[];
  banned: string[];
  reports: ModerationReport[];
  reviews: ModerationReview[];
};

export type ModerationConfig = {
  secret?: string;
  allowlist?: readonly string[] | string;
};

export type ResolvedModeration = {
  secret?: string;
  allowlist: Set<string>;
};

export function emptyModerationBook(): ModerationBook {
  return { version: 1, muted: [], banned: [], reports: [], reviews: [] };
}

export function moderationPath(directory: string): string {
  return join(directory, MODERATION_FILE);
}

export function isModerationIntent(t: unknown): t is ModerationIntentTag {
  return t === "report" || t === "modauth" || t === "flags" || t === "reports" || t === "dismiss"
    || t === "mute" || t === "kick" || t === "ban" || t === "unmute" || t === "unban";
}

export function moderationConfigured(config: ResolvedModeration): boolean {
  return !!config.secret || config.allowlist.size > 0;
}

/** Social intents a muted guest cannot send. PvE play stays open. */
export function mutedBlocks(t: unknown): boolean {
  return t === "challenge" || t === "accept" || t === "rematch" || t === "mint"
    || t === "redeem" || t === "chat";
}

function hashSecret(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

export function secretsEqual(left: string, right: string): boolean {
  if (!left || !right) return false;
  return timingSafeEqual(hashSecret(left), hashSecret(right));
}

function hex64(value: string): string | undefined {
  const next = value.trim().toLowerCase();
  return HEX64.test(next) ? next : undefined;
}

/** Accept 64-hex guest keys or digests. Keys are hashed; raw keys are not kept. */
export function parseAllowlist(raw: string | readonly string[] | undefined): Set<string> {
  const items = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(",") : [];
  const out = new Set<string>();
  for (const item of items) {
    const value = hex64(item);
    if (!value) continue;
    out.add(value);
    out.add(guestDigest(value));
  }
  return out;
}

export function configuredModeration(
  env: NodeJS.ProcessEnv = process.env,
  override: ModerationConfig = {},
): ResolvedModeration {
  const secret = (override.secret ?? env.EXPEDITION_MOD_SECRET)?.trim() || undefined;
  const allowlist = parseAllowlist(override.allowlist ?? env.EXPEDITION_MOD_ALLOWLIST);
  return { secret, allowlist };
}

/** Moderator if the guest digest is allowlisted, or the presented secret matches. */
export function isModerator(opts: {
  digest: string;
  secret?: unknown;
  configuredSecret?: string;
  allowlist: Set<string>;
}): boolean {
  if (opts.allowlist.has(opts.digest)) return true;
  if (!opts.configuredSecret || typeof opts.secret !== "string") return false;
  return secretsEqual(opts.secret, opts.configuredSecret);
}

export function cleanReason(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, REPORT_REASON_MAX);
}

function digestList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const digest = hex64(item);
    if (!digest || seen.has(digest)) continue;
    seen.add(digest);
    out.push(digest);
  }
  return out;
}

function reviewToken(value: unknown): string | undefined {
  if (typeof value !== "string" || !REVIEW_ID.test(value) || GUEST_SECRET.test(value)) return undefined;
  return value;
}

function nextReportId(reports: readonly ModerationReport[], at: number): string {
  const used = new Set(reports.map(item => item.id));
  const stamp = Number.isFinite(at) ? Math.trunc(at) : 0;
  let n = 1;
  let id = `report:${stamp}:${n}`;
  while (used.has(id) || !reviewToken(id)) {
    n += 1;
    id = `report:${stamp}:${n}`;
  }
  return id;
}

function cloneReview(review: ModerationReview): ModerationReview {
  return {
    ...review,
    playerIds: [review.playerIds[0], review.playerIds[1]],
    matchIds: [...review.matchIds],
  };
}

/** Queue rule: open integrity flags become review items. Queuing never mutes or bans. */
export function parseIntegrityReview(raw: unknown): ModerationReview | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const flag = raw as IntegrityReviewFlag;
  const id = reviewToken(flag.id);
  if (!id || typeof flag.kind !== "string" || !REVIEW_KIND.test(flag.kind)) return undefined;
  if (flag.status !== undefined && flag.status !== "open") return undefined;
  if (flag.disposition !== undefined && flag.disposition !== "review") return undefined;
  if (!Array.isArray(flag.playerIds) || flag.playerIds.length < 2) return undefined;
  const left = reviewToken(flag.playerIds[0]);
  const right = reviewToken(flag.playerIds[1]);
  if (!left || !right || left === right) return undefined;
  const matchIds: string[] = [];
  if (Array.isArray(flag.matchIds)) {
    for (const item of flag.matchIds) {
      const matchId = reviewToken(item);
      if (!matchId) return undefined;
      matchIds.push(matchId);
    }
  }
  const reason = cleanReason(flag.reason);
  if (GUEST_SECRET.test(reason) || GUEST_SECRET.test(id)) return undefined;
  const at = typeof flag.at === "number" && Number.isFinite(flag.at) ? flag.at : 0;
  const playerIds: [string, string] = left < right ? [left, right] : [right, left];
  return {
    id,
    source: "integrity",
    kind: flag.kind,
    status: "open",
    disposition: "review",
    playerIds,
    matchIds,
    reason,
    at,
  };
}

function readReviews(raw: unknown): ModerationReview[] {
  if (!Array.isArray(raw)) return [];
  const out: ModerationReview[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const review = parseIntegrityReview(item);
    if (!review || seen.has(review.id)) continue;
    seen.add(review.id);
    out.push(review);
  }
  return out.slice(-REVIEW_LIMIT);
}

function readReports(raw: unknown): ModerationReport[] {
  if (!Array.isArray(raw)) return [];
  const out: ModerationReport[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const row = item as { id?: unknown; at?: unknown; from?: unknown; target?: unknown; reason?: unknown; status?: unknown };
    if (typeof row.at !== "number" || !Number.isFinite(row.at)) continue;
    if (typeof row.from !== "string" || typeof row.target !== "string") continue;
    const from = hex64(row.from);
    const target = hex64(row.target);
    if (!from || !target) continue;
    let id = reviewToken(row.id);
    if (!id || seen.has(id)) id = nextReportId(out, row.at);
    seen.add(id);
    out.push({
      id,
      at: row.at,
      from,
      target,
      reason: cleanReason(row.reason),
      status: row.status === "closed" ? "closed" : "open",
    });
  }
  return out.slice(-REPORT_LIMIT);
}

export function readModerationBook(directory: string): ModerationBook {
  const file = moderationPath(directory);
  if (!existsSync(file)) return emptyModerationBook();
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<ModerationBook>;
    return {
      version: 1,
      muted: digestList(raw.muted),
      banned: digestList(raw.banned),
      reports: readReports(raw.reports),
      reviews: readReviews(raw.reviews),
    };
  } catch {
    return emptyModerationBook();
  }
}

export function writeModerationBook(directory: string, book: ModerationBook): void {
  const file = moderationPath(directory);
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(book, null, 2)}\n`, "utf8");
  renameSync(tmp, file);
}

export function createModerationStore(directory: string, config: ResolvedModeration) {
  let book = readModerationBook(directory);

  function persist() {
    writeModerationBook(directory, book);
  }

  function remember(list: "muted" | "banned", digest: string) {
    if (!HEX64.test(digest) || book[list].includes(digest)) return;
    book = { ...book, [list]: [...book[list], digest] };
    persist();
  }

  function forget(list: "muted" | "banned", digest: string) {
    if (!HEX64.test(digest) || !book[list].includes(digest)) return false;
    book = { ...book, [list]: book[list].filter(item => item !== digest) };
    persist();
    return true;
  }

  return {
    config,
    snapshot: () => book,
    isMuted: (digest: string) => book.muted.includes(digest),
    isBanned: (digest: string) => book.banned.includes(digest),
    mute(digest: string) { remember("muted", digest); },
    ban(digest: string) { remember("banned", digest); },
    unmute(digest: string) { return forget("muted", digest); },
    unban(digest: string) { return forget("banned", digest); },
    report(entry: { at: number; from: string; target: string; reason: string; id?: string }) {
      const requested = reviewToken(entry.id);
      const id = requested && !book.reports.some(item => item.id === requested)
        ? requested
        : nextReportId(book.reports, entry.at);
      const next: ModerationReport = {
        id,
        at: entry.at,
        from: entry.from,
        target: entry.target,
        reason: entry.reason,
        status: "open",
      };
      book = { ...book, reports: [...book.reports, next].slice(-REPORT_LIMIT) };
      persist();
      return next;
    },
    queueIntegrityFlag(flag: IntegrityReviewFlag) {
      const review = parseIntegrityReview(flag);
      if (!review) return undefined;
      const reviews = book.reviews.filter((item) => item.id !== review.id);
      reviews.push(review);
      book = { ...book, reviews: reviews.slice(-REVIEW_LIMIT) };
      persist();
      return cloneReview(review);
    },
    queueIntegrityFlags(flags: readonly IntegrityReviewFlag[]) {
      const queued: ModerationReview[] = [];
      for (const flag of flags) {
        const review = parseIntegrityReview(flag);
        if (!review) continue;
        const reviews = book.reviews.filter((item) => item.id !== review.id);
        reviews.push(review);
        book = { ...book, reviews: reviews.slice(-REVIEW_LIMIT) };
        queued.push(cloneReview(review));
      }
      if (queued.length) persist();
      return queued;
    },
    listOpenReviews() {
      return book.reviews.filter((review) => review.status === "open").map(cloneReview);
    },
    listOpenFlags() {
      return book.reviews.filter((review) => review.status === "open").map(cloneReview);
    },
    listRecentReports(limit = REPORT_LIST_LIMIT) {
      const cap = Number.isInteger(limit) && limit > 0 ? Math.min(limit, REPORT_LIMIT) : REPORT_LIST_LIMIT;
      return book.reports.filter((report) => report.status !== "closed").slice(-cap).reverse().map((report) => ({
        id: report.id,
        at: report.at,
        from: report.from,
        target: report.target,
        reason: report.reason.replace(/[0-9a-f]{64}/gi, "[redacted]"),
      }));
    },
    dismissReview(id: unknown) {
      const token = reviewToken(id);
      if (!token) return false;
      if (!book.reviews.some((review) => review.id === token && review.status === "open")) return false;
      book = { ...book, reviews: book.reviews.filter((review) => review.id !== token) };
      persist();
      return true;
    },
    dismissReport(id: unknown) {
      const token = reviewToken(id);
      if (!token) return false;
      const current = book.reports.find((report) => report.id === token);
      if (!current || current.status === "closed") return false;
      book = {
        ...book,
        reports: book.reports.map((report) => report.id === token ? { ...report, status: "closed" as const } : report),
      };
      persist();
      return true;
    },
    reload() { book = readModerationBook(directory); },
    authorize(digest: string, secret?: unknown) {
      return isModerator({
        digest,
        secret,
        configuredSecret: config.secret,
        allowlist: config.allowlist,
      });
    },
  };
}

export type ModerationStore = ReturnType<typeof createModerationStore>;
