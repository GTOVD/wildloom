/** F03 private links: expiring invite codes, mutual rematch, delayed public watch. */
import { randomBytes } from "node:crypto";
import {
  INVITE_CODE_LEN, INVITE_CODE_MS, REMATCH_MS, SPECTATE_DELAY_MS,
  type Companion, type Duel, type Move,
} from "@wildloom/protocol";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export type InviteCode = { code: string; from: string; until: number };
export type RematchOffer = { id: string; vs: string; until: number; want: boolean };
export type WatchFrame = { at: number; duel: Duel };

export function mintInviteCode(): string {
  const bytes = randomBytes(INVITE_CODE_LEN);
  let out = "";
  for (const b of bytes) out += ALPHABET[b % ALPHABET.length];
  return out;
}

export function normalizeInviteCode(raw: unknown): string | undefined {
  if (typeof raw !== "string") return;
  const code = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (code.length !== INVITE_CODE_LEN) return;
  if (![...code].every(ch => ALPHABET.includes(ch))) return;
  return code;
}

export function createInviteBook() {
  const codes = new Map<string, InviteCode>();
  const byHost = new Map<string, string>();
  const forget = (entry: InviteCode) => {
    codes.delete(entry.code);
    if (byHost.get(entry.from) === entry.code) byHost.delete(entry.from);
  };
  return {
    mint(from: string, now: number): InviteCode {
      const prev = byHost.get(from);
      if (prev) codes.delete(prev);
      let code = mintInviteCode();
      while (codes.has(code)) code = mintInviteCode();
      const entry = { code, from, until: now + INVITE_CODE_MS };
      codes.set(code, entry);
      byHost.set(from, code);
      return entry;
    },
    peek(raw: unknown, now: number): InviteCode | undefined {
      const code = normalizeInviteCode(raw);
      if (!code) return;
      const entry = codes.get(code);
      if (!entry) return;
      if (entry.until < now) {
        forget(entry);
        return;
      }
      return entry;
    },
    consume(raw: unknown, now: number): InviteCode | undefined {
      const entry = this.peek(raw, now);
      if (!entry) return;
      forget(entry);
      return entry;
    },
    dropHost(from: string) {
      const code = byHost.get(from);
      if (code) codes.delete(code);
      byHost.delete(from);
    },
    sweep(now: number) {
      for (const entry of [...codes.values()]) {
        if (entry.until < now) forget(entry);
      }
    },
  };
}

export function offerRematch(id: string, vs: string, now: number): RematchOffer {
  return { id, vs, until: now + REMATCH_MS, want: false };
}

export function rematchOpen(offer: RematchOffer | undefined, now: number): offer is RematchOffer {
  return !!offer && offer.until >= now;
}

/** Public spectator snapshot. Never copies pending locks, waiting flags or forecasts. */
export function publicWatchDuel(input: {
  id: string; turn: number; left: string; right: string;
  mine: Companion[]; theirs: Companion[]; lines: string[]; last: Move[]; result?: string;
}): Duel {
  const duel: Duel = {
    id: input.id,
    turn: input.turn,
    rival: `${input.left} vs ${input.right}`,
    wild: false,
    waiting: false,
    mine: input.mine,
    theirs: input.theirs,
    lines: input.lines,
    seconds: 0,
    last: input.last,
    spectating: true,
    names: [input.left, input.right],
  };
  if (input.result) duel.result = input.result;
  return duel;
}

export function delayedFrame(log: WatchFrame[], now: number, delay = SPECTATE_DELAY_MS): Duel | undefined {
  let chosen: Duel | undefined;
  for (const frame of log) {
    if (frame.at + delay <= now) chosen = frame.duel;
    else break;
  }
  return chosen;
}

export function watchKey(duel: Duel): string {
  return `${duel.id}:${duel.turn}:${duel.result ?? ""}:${duel.last.join(",")}:${duel.mine.map(u => u.hp).join(",")}:${duel.theirs.map(u => u.hp).join(",")}`;
}

export function publicLast(left?: Move | null, right?: Move | null): Move[] {
  return left && right ? [left, right] : [];
}

export function containsSecret(payload: unknown): boolean {
  const text = JSON.stringify(payload);
  return /"pending"|"pendingTarget"|"inviteCode"/.test(text);
}
