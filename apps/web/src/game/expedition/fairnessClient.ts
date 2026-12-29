import {
  canonicalFairnessChoice, encodeCommitment, fairnessContext,
  type FairnessSeat, type Move,
} from "@wildloom/protocol";

export type LocalOpening = {
  matchId: string;
  turn: number;
  move: Move;
  target?: number;
  moveId?: string;
  nonce: string;
  commitment: string;
};

const storageKey = (matchId: string, turn: number, sendIn = false) =>
  sendIn ? `wildloom.commit.${matchId}.${turn}.sendin` : `wildloom.commit.${matchId}.${turn}`;

export function freshClientNonce(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), n => n.toString(16).padStart(2, "0")).join("");
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, "0")).join("");
}

export async function commitLocalChoice(
  matchId: string,
  turn: number,
  seat: FairnessSeat,
  move: Move,
  target?: number,
  moveId?: string,
  sendIn = false,
): Promise<LocalOpening> {
  const nonce = freshClientNonce();
  const choice = canonicalFairnessChoice(move, move === "switch" ? target ?? null : null, move === "switch" ? undefined : moveId);
  const commitment = await sha256Hex(encodeCommitment(fairnessContext(matchId, turn, seat), choice, nonce));
  const opening: LocalOpening = { matchId, turn, move, nonce, commitment, ...(target === undefined ? {} : { target }), ...(moveId ? { moveId } : {}) };
  try { sessionStorage.setItem(storageKey(matchId, turn, sendIn), JSON.stringify(opening)); } catch { /* resume can recommit only if the host still waits */ }
  return opening;
}

export function readLocalOpening(matchId: string, turn: number, sendIn = false): LocalOpening | undefined {
  try {
    const raw = sessionStorage.getItem(storageKey(matchId, turn, sendIn));
    if (!raw) return;
    const value = JSON.parse(raw) as LocalOpening;
    if (value.matchId !== matchId || value.turn !== turn || typeof value.nonce !== "string") return;
    return value;
  } catch {
    return;
  }
}

export function clearLocalOpening(matchId: string, turn: number, sendIn = false) {
  try { sessionStorage.removeItem(storageKey(matchId, turn, sendIn)); } catch { /* ignore */ }
}
