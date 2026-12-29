import { previewMatch, queuePreview } from "./preview";
import { ratingWindow, MAX_WINDOW, WIDEN_EVERY_MS } from "./window";
import type {
  CalibrationBot,
  MatchmakingOptions,
  MatchProposal,
  MatchedSeat,
  OpponentKind,
  QueuePreview,
  QueueTicket,
  SeatPhase,
} from "./types";

export const CALIBRATION_BOT_AFTER_MS = 20_000;

export const DEFAULT_CALIBRATION_BOTS: readonly CalibrationBot[] = [
  { botId: "cal-1200", publicRating: 1200 },
  { botId: "cal-1350", publicRating: 1350 },
  { botId: "cal-1500", publicRating: 1500 },
  { botId: "cal-1650", publicRating: 1650 },
  { botId: "cal-1800", publicRating: 1800 },
];

interface LiveTicket extends QueueTicket {
  kind: OpponentKind;
}

function assertTicket(ticket: QueueTicket): void {
  if (!ticket.playerId) throw new RangeError("playerId is required");
  if (!ticket.game) throw new RangeError("game is required");
  if (!ticket.format) throw new RangeError("format is required");
  if (!Number.isFinite(ticket.publicRating)) {
    throw new RangeError("publicRating must be a finite number");
  }
  if (!Number.isFinite(ticket.queuedAt)) {
    throw new RangeError("queuedAt must be a finite number");
  }
}

function sameLadder(a: QueueTicket, b: QueueTicket): boolean {
  return a.game === b.game && a.format === b.format;
}

function waitMs(ticket: QueueTicket, now: number): number {
  return Math.max(0, now - ticket.queuedAt);
}

function poolsCompatible(
  a: QueueTicket,
  b: QueueTicket,
  placerIsolation: boolean,
): boolean {
  if (a.phase === b.phase) return true;
  if (placerIsolation) return false;
  const placer = a.phase === "placement" ? a : b;
  const established = a.phase === "established" ? a : b;
  if (placer.phase !== "placement" || established.phase !== "established") {
    return false;
  }
  return established.helperOptOut === false;
}

function proximityOk(a: QueueTicket, b: QueueTicket, now: number): boolean {
  const gap = Math.abs(a.publicRating - b.publicRating);
  const window = Math.min(
    ratingWindow(waitMs(a, now)),
    ratingWindow(waitMs(b, now)),
  );
  return gap <= window;
}

function seatFromTicket(
  ticket: LiveTicket,
  opponent: LiveTicket,
  now: number,
): MatchedSeat {
  const waited = waitMs(ticket, now);
  return {
    playerId: ticket.playerId,
    kind: ticket.kind,
    phase: ticket.kind === "calibration-bot" ? "bot" : ticket.phase,
    publicRating: ticket.publicRating,
    preview: previewMatch(
      {
        ...ticket,
        kind: ticket.kind,
        phase: ticket.kind === "calibration-bot" ? "bot" : ticket.phase,
      },
      {
        ...opponent,
        kind: opponent.kind,
        phase: opponent.kind === "calibration-bot" ? "bot" : opponent.phase,
      },
      waited,
    ),
  };
}

function botTicket(
  bot: CalibrationBot,
  human: QueueTicket,
  now: number,
): LiveTicket {
  return {
    playerId: bot.botId,
    game: human.game,
    format: human.format,
    phase: "established",
    publicRating: bot.publicRating,
    helperOptOut: true,
    queuedAt: now,
    kind: "calibration-bot",
  };
}

export class MatchmakingQueue {
  private readonly tickets = new Map<string, LiveTicket>();
  private readonly nowFn: () => number;
  private readonly placerIsolation: boolean;
  private readonly bots: readonly CalibrationBot[];
  private readonly calibrationBotAfterMs: number;
  private readonly allowEstablishedBots: boolean;
  private matchSeq = 0;

  constructor(options: MatchmakingOptions = {}) {
    this.nowFn = options.now ?? (() => Date.now());
    this.placerIsolation = options.placerIsolation ?? true;
    this.bots = options.bots ?? DEFAULT_CALIBRATION_BOTS;
    this.calibrationBotAfterMs =
      options.calibrationBotAfterMs ?? CALIBRATION_BOT_AFTER_MS;
    this.allowEstablishedBots = options.allowEstablishedBots ?? false;
  }

  size(): number {
    return this.tickets.size;
  }

  snapshot(): QueueTicket[] {
    return [...this.tickets.values()].map(({ kind: _kind, ...ticket }) => ticket);
  }

  enqueue(ticket: QueueTicket, now = this.nowFn()): QueuePreview {
    assertTicket(ticket);
    if (this.tickets.has(ticket.playerId)) {
      throw new Error(`player ${ticket.playerId} is already queued`);
    }
    const stored: LiveTicket = {
      ...ticket,
      helperOptOut: ticket.helperOptOut ?? true,
      kind: "human",
    };
    this.tickets.set(stored.playerId, stored);
    return queuePreview(stored, now);
  }

  dequeue(playerId: string): boolean {
    return this.tickets.delete(playerId);
  }

  preview(playerId: string, now = this.nowFn()): QueuePreview {
    const ticket = this.tickets.get(playerId);
    if (!ticket) throw new Error(`player ${playerId} is not queued`);
    return queuePreview(ticket, now);
  }

  tick(now = this.nowFn()): MatchProposal[] {
    const unmatched = new Set(this.tickets.keys());
    const proposals: MatchProposal[] = [];
    const humans = [...this.tickets.values()];

    const pairs: Array<{ a: LiveTicket; b: LiveTicket; gap: number }> = [];
    for (let i = 0; i < humans.length; i += 1) {
      const left = humans[i]!;
      for (let j = i + 1; j < humans.length; j += 1) {
        const right = humans[j]!;
        if (!sameLadder(left, right)) continue;
        if (!poolsCompatible(left, right, this.placerIsolation)) continue;
        if (!proximityOk(left, right, now)) continue;
        pairs.push({
          a: left,
          b: right,
          gap: Math.abs(left.publicRating - right.publicRating),
        });
      }
    }

    pairs.sort((left, right) => {
      if (left.gap !== right.gap) return left.gap - right.gap;
      const leftWait =
        waitMs(left.a, now) + waitMs(left.b, now);
      const rightWait =
        waitMs(right.a, now) + waitMs(right.b, now);
      if (leftWait !== rightWait) return rightWait - leftWait;
      const leftKey = [left.a.playerId, left.b.playerId].sort().join(":");
      const rightKey = [right.a.playerId, right.b.playerId].sort().join(":");
      return leftKey.localeCompare(rightKey);
    });

    for (const pair of pairs) {
      if (!unmatched.has(pair.a.playerId) || !unmatched.has(pair.b.playerId)) {
        continue;
      }
      unmatched.delete(pair.a.playerId);
      unmatched.delete(pair.b.playerId);
      proposals.push(this.propose(pair.a, pair.b, now));
    }

    const remaining = humans.filter((ticket) => unmatched.has(ticket.playerId));
    for (const seeker of remaining) {
      if (!unmatched.has(seeker.playerId)) continue;
      const waited = waitMs(seeker, now);
      if (waited < this.calibrationBotAfterMs) continue;
      if (seeker.phase === "established" && !this.allowEstablishedBots) continue;
      const hasCompatibleHuman = remaining.some((other) => {
        if (other.playerId === seeker.playerId) return false;
        if (!unmatched.has(other.playerId)) return false;
        if (!sameLadder(seeker, other)) return false;
        return poolsCompatible(seeker, other, this.placerIsolation);
      });
      if (hasCompatibleHuman) continue;
      const window = ratingWindow(waited);
      const bot = this.closestBot(seeker.publicRating, window);
      if (!bot) continue;
      const opponent = botTicket(bot, seeker, now);
      unmatched.delete(seeker.playerId);
      proposals.push(this.propose(seeker, opponent, now));
    }

    for (const proposal of proposals) {
      this.tickets.delete(proposal.a.playerId);
      this.tickets.delete(proposal.b.playerId);
    }

    return proposals;
  }

  private closestBot(
    publicRating: number,
    window: number,
  ): CalibrationBot | null {
    let best: CalibrationBot | null = null;
    let bestGap = Number.POSITIVE_INFINITY;
    for (const bot of this.bots) {
      const gap = Math.abs(bot.publicRating - publicRating);
      if (gap > window) continue;
      if (
        gap < bestGap ||
        (gap === bestGap && best !== null && bot.botId < best.botId)
      ) {
        best = bot;
        bestGap = gap;
      }
    }
    return best;
  }

  private propose(
    a: LiveTicket,
    b: LiveTicket,
    now: number,
  ): MatchProposal {
    this.matchSeq += 1;
    const gap = Math.abs(a.publicRating - b.publicRating);
    const windowUsed = Math.min(
      ratingWindow(waitMs(a, now)),
      ratingWindow(waitMs(b, now)),
    );
    return {
      matchId: `mm-${this.matchSeq}`,
      game: a.game,
      format: a.format,
      a: seatFromTicket(a, b, now),
      b: seatFromTicket(b, a, now),
      ratingGap: gap,
      windowUsed,
    };
  }
}
