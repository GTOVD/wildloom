// Guest-key save deletion. The raw key stays in the POST body; files are
// named by SHA-256 digest. Indexed replays this guest played in are erased
// through a host-only participant sidecar. Public replay JSON never stores
// the key or digest.
import { existsSync, unlinkSync } from "node:fs";
import {
  AccountError, accountSavePath, boundAccount, guestDigest, guestSavePath,
  unbindGuest, GUEST_KEY,
} from "./account.js";
import { configuredReplayDirectory, deleteReplaysForDigest } from "./replay.js";

export class GuestDeleteError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export type GuestDeleteResult = {
  ok: true;
  deletedGuestSave: boolean;
  unboundAccount: boolean;
  deletedAccountSave: boolean;
  deletedReplays: number;
};

function removeFile(file: string): boolean {
  let removed = false;
  for (const path of [file, `${file}.tmp`]) {
    if (!existsSync(path)) continue;
    unlinkSync(path);
    removed = true;
  }
  return removed;
}

function requireKey(guestKey: unknown): string {
  if (typeof guestKey !== "string" || !GUEST_KEY.test(guestKey)) {
    throw new GuestDeleteError(400, "Confirm ownership with this browser's guest key.");
  }
  return guestKey;
}

/** Delete the guest save for this key and indexed replays they played in. */
export function deleteGuestSave({
  directory, guestKey, confirm, forgetGuest, replayDirectory,
}: {
  directory: string;
  guestKey: unknown;
  confirm: unknown;
  forgetGuest?: (digest: string) => void;
  replayDirectory?: string;
}): GuestDeleteResult {
  if (confirm !== true) {
    throw new GuestDeleteError(400, "Confirm deletion of this guest save.");
  }
  const key = requireKey(guestKey);
  const digest = guestDigest(key);
  forgetGuest?.(digest);

  let deletedGuestSave = false;
  let unboundAccount = false;
  let deletedAccountSave = false;
  let deletedReplays = 0;
  try {
    deletedGuestSave = removeFile(guestSavePath(directory, digest));
    const accountId = boundAccount(directory, digest);
    if (accountId) {
      const unbound = unbindGuest(directory, digest);
      unboundAccount = unbound.unbound;
      if (unbound.remainingForAccount === 0) {
        deletedAccountSave = removeFile(accountSavePath(directory, accountId));
      }
    }
    deletedReplays = deleteReplaysForDigest(
      replayDirectory ?? configuredReplayDirectory(directory),
      digest,
    );
  } catch (error) {
    if (error instanceof GuestDeleteError) throw error;
    if (error instanceof AccountError) {
      throw new GuestDeleteError(error.status, error.message);
    }
    throw new GuestDeleteError(500, "Host could not delete this guest save.");
  }
  return { ok: true, deletedGuestSave, unboundAccount, deletedAccountSave, deletedReplays };
}
