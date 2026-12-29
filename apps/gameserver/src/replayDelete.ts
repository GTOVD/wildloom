// Participant replay deletion. Guest keys stay in the POST body. Public
// replay JSON never stores keys or digests; the host checks a sidecar index.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { GUEST_KEY, guestDigest } from "./account.js";
import {
  isSafeReplayId, removeStoredReplay, replayHasParticipant,
} from "./replay.js";

export class ReplayDeleteError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export type ReplayDeleteResult = {
  ok: true;
  deleted: boolean;
};

function requireKey(guestKey: unknown): string {
  if (typeof guestKey !== "string" || !GUEST_KEY.test(guestKey)) {
    throw new ReplayDeleteError(400, "Confirm ownership with this browser's guest key.");
  }
  return guestKey;
}

/** Delete one replay when the guest key belongs to a recorded participant. */
export function deleteReplayByParticipant({
  directory, id, guestKey, confirm,
}: {
  directory: string;
  id: unknown;
  guestKey: unknown;
  confirm: unknown;
}): ReplayDeleteResult {
  if (confirm !== true) {
    throw new ReplayDeleteError(400, "Confirm deletion of this replay.");
  }
  if (typeof id !== "string" || !isSafeReplayId(id)) {
    throw new ReplayDeleteError(400, "Invalid expedition replay id");
  }
  const digest = guestDigest(requireKey(guestKey));
  const file = join(directory, `${id}.json`);
  if (!existsSync(file)) {
    throw new ReplayDeleteError(404, "Missing expedition replay");
  }
  if (!replayHasParticipant(directory, id, digest)) {
    throw new ReplayDeleteError(403, "Only a participant can delete this replay.");
  }
  try {
    const deleted = removeStoredReplay(directory, id);
    return { ok: true, deleted };
  } catch {
    throw new ReplayDeleteError(500, "Host could not delete this replay.");
  }
}
