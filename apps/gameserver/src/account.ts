// F06 — optional account attach for Expedition guests.
// Ownership is the 64-hex guest key. Account identity comes only from a
// verified handoff. Collections are never merged, and never matched by name.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { inspect } from "./ecology.js";
import { verifyHandoff, isAccountId } from "./handoff.js";
import {
  cloneSave, defaultWrite, emptySave, load, serialize, writeAtomic,
  type Save, type SaveWriter,
} from "./save.js";

export const GUEST_KEY = /^[0-9a-f]{64}$/;
export type AccountChoice = "guest" | "account";

export type CollectionPreview = {
  empty: boolean;
  name: string;
  level: number;
  xp: number;
  roster: { seed: number; element: string; generation: number; name: string }[];
};

export type AccountPreview = {
  ok: true;
  bound: boolean;
  conflict: boolean;
  needsChoice: boolean;
  guest: CollectionPreview;
  account: CollectionPreview;
};

export type AccountAttachResult = {
  ok: true;
  idempotent: boolean;
  kept: AccountChoice | "same";
  digest: string;
  preview: AccountPreview;
};

type Bindings = { version: 1; guests: Record<string, string> };

export class AccountError extends Error {
  status: number;
  preview?: AccountPreview;
  constructor(status: number, message: string, preview?: AccountPreview) {
    super(message);
    this.status = status;
    this.preview = preview;
  }
}

export function guestDigest(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

export function guestSavePath(directory: string, digest: string): string {
  return join(directory, `${digest}.json`);
}

export function accountSavePath(directory: string, accountId: string): string {
  if (!isAccountId(accountId)) throw new AccountError(400, "Invalid account id");
  return join(directory, "accounts", `${accountId}.json`);
}

export function bindingsPath(directory: string): string {
  return join(directory, "bindings.json");
}

function emptyBindings(): Bindings {
  return { version: 1, guests: {} };
}

export function readBindings(directory: string): Bindings {
  const file = bindingsPath(directory);
  if (!existsSync(file)) return emptyBindings();
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw new AccountError(500, "Host could not read account bindings");
  }
  if (!raw || typeof raw !== "object") throw new AccountError(500, "Host could not read account bindings");
  const guests = (raw as Bindings).guests;
  if ((raw as Bindings).version !== 1 || !guests || typeof guests !== "object") {
    throw new AccountError(500, "Host could not read account bindings");
  }
  const clean: Record<string, string> = {};
  for (const [digest, accountId] of Object.entries(guests)) {
    if (!/^[0-9a-f]{64}$/.test(digest) || typeof accountId !== "string" || !isAccountId(accountId)) {
      throw new AccountError(500, "Host could not read account bindings");
    }
    clean[digest] = accountId;
  }
  return { version: 1, guests: clean };
}

export function boundAccount(directory: string, digest: string): string | undefined {
  return readBindings(directory).guests[digest];
}

/** Drop one guest digest from bindings. Does not delete account save files. */
export function unbindGuest(directory: string, digest: string): {
  unbound: boolean;
  accountId?: string;
  remainingForAccount: number;
} {
  if (!/^[0-9a-f]{64}$/.test(digest)) throw new AccountError(400, "Invalid guest digest");
  const bindings = readBindings(directory);
  const accountId = bindings.guests[digest];
  if (!accountId) return { unbound: false, remainingForAccount: 0 };
  delete bindings.guests[digest];
  writeTextAtomic(bindingsPath(directory), JSON.stringify(bindings));
  const remainingForAccount = Object.values(bindings.guests).filter(id => id === accountId).length;
  return { unbound: true, accountId, remainingForAccount };
}

/** Play file is the account save when this guest digest is bound. */
export function resolvePlayFile(directory: string, digest: string): string {
  const accountId = boundAccount(directory, digest);
  return accountId ? accountSavePath(directory, accountId) : guestSavePath(directory, digest);
}

export function digestsBoundToAccount(directory: string, accountId: string): string[] {
  if (!isAccountId(accountId)) throw new AccountError(400, "Invalid account id");
  return Object.entries(readBindings(directory).guests)
    .filter(([, id]) => id === accountId)
    .map(([digest]) => digest);
}

function removeSaveFile(file: string): boolean {
  let removed = false;
  for (const path of [file, `${file}.tmp`]) {
    if (!existsSync(path)) continue;
    unlinkSync(path);
    removed = true;
  }
  return removed;
}

export type AccountDeleteResult = {
  ok: true;
  unboundGuests: number;
  deletedAccountSave: boolean;
};

/**
 * Delete the linked Expedition account collection for a signed handoff.
 * Guest save files and guest keys stay. Guest play does not need this path.
 */
export function deleteAccountCollection({
  directory, secret, handoff, confirm, now = Date.now(),
  beforeDelete, afterDelete,
}: {
  directory: string;
  secret: string | undefined;
  handoff: unknown;
  confirm: unknown;
  now?: number;
  beforeDelete?: (digest: string) => void;
  afterDelete?: (digest: string) => void;
}): AccountDeleteResult {
  if (confirm !== true) {
    throw new AccountError(400, "Confirm deletion of this account collection.");
  }
  const claims = requireHandoff(secret, handoff, now);
  const digests = digestsBoundToAccount(directory, claims.sub);
  for (const digest of digests) beforeDelete?.(digest);

  const bindings = readBindings(directory);
  let unboundGuests = 0;
  for (const digest of digests) {
    if (bindings.guests[digest] !== claims.sub) continue;
    delete bindings.guests[digest];
    unboundGuests++;
  }
  if (unboundGuests) {
    writeTextAtomic(bindingsPath(directory), JSON.stringify(bindings));
  }
  const deletedAccountSave = removeSaveFile(accountSavePath(directory, claims.sub));
  for (const digest of digests) afterDelete?.(digest);
  return { ok: true, unboundGuests, deletedAccountSave };
}

function writeTextAtomic(file: string, data: string, write: SaveWriter = defaultWrite): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  write(tmp, data);
  renameSync(tmp, file);
}

function snapshotFile(file: string): string | undefined {
  if (!existsSync(file)) return undefined;
  return readFileSync(file, "utf8");
}

function restoreFile(file: string, previous: string | undefined): void {
  if (previous === undefined) {
    if (existsSync(file)) unlinkSync(file);
    return;
  }
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, previous, "utf8");
}

function readSave(file: string): Save {
  try {
    return load(file);
  } catch {
    throw new AccountError(422, "Host could not read this collection");
  }
}

function previewOf(save: Save): CollectionPreview {
  return {
    empty: save.team.length === 0,
    name: save.name,
    level: save.level,
    xp: save.xp,
    roster: save.team.map(unit => {
      const seen = inspect(unit, save.level);
      return {
        seed: unit.seed,
        element: unit.element,
        generation: unit.generation ?? seen.generation ?? 1,
        name: seen.name,
      };
    }),
  };
}

/** Identity comparison uses the serialized save, never trainer or creature names. */
export function collectionsEqual(a: Save, b: Save): boolean {
  if (a.team.length === 0 && b.team.length === 0) return true;
  if (a.team.length === 0 || b.team.length === 0) return false;
  return serialize(a) === serialize(b);
}

export function conflictBetween(guest: Save, account: Save): boolean {
  return guest.team.length > 0 && account.team.length > 0 && !collectionsEqual(guest, account);
}

function requireKey(guestKey: unknown): string {
  if (typeof guestKey !== "string" || !GUEST_KEY.test(guestKey)) {
    throw new AccountError(400, "Confirm ownership with this browser's guest key.");
  }
  return guestKey;
}

function requireHandoff(secret: string | undefined, handoff: unknown, now: number) {
  if (!secret) throw new AccountError(503, "Account linking is not configured on this host.");
  if (typeof handoff !== "string") throw new AccountError(401, "Signed handoff required.");
  try {
    return verifyHandoff(secret, handoff, now);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invalid handoff";
    throw new AccountError(401, message === "Expired handoff" ? message : "Invalid handoff");
  }
}

function loadPair(directory: string, digest: string, accountId: string) {
  const guest = readSave(guestSavePath(directory, digest));
  const accountFile = accountSavePath(directory, accountId);
  const account = existsSync(accountFile) ? readSave(accountFile) : emptySave();
  return { guest, account, accountFile };
}

export function previewAccountAttach({
  directory, secret, guestKey, handoff, now = Date.now(),
}: {
  directory: string; secret: string | undefined; guestKey: unknown; handoff: unknown; now?: number;
}): AccountPreview {
  const key = requireKey(guestKey);
  const claims = requireHandoff(secret, handoff, now);
  const digest = guestDigest(key);
  const bound = boundAccount(directory, digest);
  if (bound && bound !== claims.sub) {
    throw new AccountError(409, "This guest is already linked to a different account.");
  }
  const { guest, account } = loadPair(directory, digest, claims.sub);
  const conflict = !bound && conflictBetween(guest, account);
  return {
    ok: true,
    bound: bound === claims.sub,
    conflict,
    needsChoice: conflict,
    guest: previewOf(guest),
    account: previewOf(account),
  };
}

function chosenSave(guest: Save, account: Save, choice: AccountChoice | undefined, conflict: boolean): {
  save: Save; kept: AccountChoice | "same";
} {
  if (conflict) {
    if (choice !== "guest" && choice !== "account") {
      throw new AccountError(409, "Choose which collection to keep.");
    }
    return { save: cloneSave(choice === "guest" ? guest : account), kept: choice };
  }
  if (guest.team.length && !account.team.length) return { save: cloneSave(guest), kept: "guest" };
  if (account.team.length && !guest.team.length) return { save: cloneSave(account), kept: "account" };
  if (collectionsEqual(guest, account)) {
    return { save: cloneSave(account.team.length ? account : guest), kept: "same" };
  }
  return { save: cloneSave(guest.team.length ? guest : account), kept: guest.team.length ? "guest" : "account" };
}

export function attachAccount({
  directory, secret, guestKey, handoff, confirmOwnership, choice, write = defaultWrite, now = Date.now(),
}: {
  directory: string; secret: string | undefined; guestKey: unknown; handoff: unknown;
  confirmOwnership: unknown; choice?: unknown; write?: SaveWriter; now?: number;
}): AccountAttachResult {
  if (confirmOwnership !== true) {
    throw new AccountError(400, "Confirm ownership before attaching this guest collection.");
  }
  const preview = previewAccountAttach({ directory, secret, guestKey, handoff, now });
  const key = requireKey(guestKey);
  const claims = requireHandoff(secret, handoff, now);
  const digest = guestDigest(key);
  if (preview.bound) {
    return { ok: true, idempotent: true, kept: "same", digest, preview };
  }
  if (choice !== undefined && choice !== "guest" && choice !== "account") {
    throw new AccountError(400, "Choice must be guest or account.");
  }
  if (preview.conflict && choice !== "guest" && choice !== "account") {
    throw new AccountError(409, "Choose which collection to keep.", preview);
  }
  const { guest, account, accountFile } = loadPair(directory, digest, claims.sub);
  const picked = chosenSave(guest, account, choice as AccountChoice | undefined, preview.conflict);
  const bindFile = bindingsPath(directory);
  const previousAccount = snapshotFile(accountFile);
  const previousBindings = snapshotFile(bindFile);
  try {
    mkdirSync(directory, { recursive: true });
    if (picked.save.team.length) {
      mkdirSync(dirname(accountFile), { recursive: true });
      writeAtomic(accountFile, picked.save, write);
    }
    const next = readBindings(directory);
    next.guests[digest] = claims.sub;
    writeTextAtomic(bindFile, JSON.stringify(next), write);
  } catch (error) {
    restoreFile(accountFile, previousAccount);
    restoreFile(bindFile, previousBindings);
    if (error instanceof AccountError) throw error;
    throw new AccountError(500, "Host could not attach this collection. Previous saves were restored.");
  }
  return {
    ok: true,
    idempotent: false,
    kept: picked.kept,
    digest,
    preview: previewAccountAttach({ directory, secret, guestKey, handoff, now }),
  };
}
