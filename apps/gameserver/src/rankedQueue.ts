// Expedition ranked queue. Tickets are accepted only when rankedLive() is true.
// Ranked stays off on this tree. Nearby friendly duels stay unrated.
// Guest keys and save digests are never used as queue player IDs.
// A stubbed-live human pairing starts the existing duel path. A stubbed-live
// calibration-bot pairing uses the same team preview / bring path, with the
// bot locking a legal team automatically.

import {
  MatchmakingQueue,
  ticketFromRatedPlayer,
  type MatchPreview,
  type QueuePreview,
  type QueueTicket,
} from "@wildloom/matchmaking";
import { emptyRatedPlayer, type RatedPlayer } from "@wildloom/rating";
import type {
  RankedMatchPreview,
  RankedQueueIntent,
  RankedQueuePreview,
} from "@wildloom/protocol";
import { rankedLive } from "./rankedGate.js";
import { RATING_FORMAT, RATING_GAME } from "./ratingHttp.js";

export const RANKED_QUEUE_CLOSED =
  "Ranked queue is closed. Nearby duels stay unrated.";
export const RANKED_QUEUE_GAME = RATING_GAME;
export const RANKED_QUEUE_FORMAT = RATING_FORMAT;
const WAIT_REFRESH_MS = 1_000;

export type RankedQueueSeat = {
  /** Session id used to find the guest. */
  id: string;
  /** Opaque rating id. Never a guest key or save digest. */
  playerId: string;
  send: (event: { t: "queue"; preview: RankedQueuePreview | RankedMatchPreview } | { t: "notice"; line: string }) => void;
};

export type RankedHumanPairing = {
  kind: "human";
  firstGuestId: string;
  secondGuestId: string;
};

export type RankedBotPairing = {
  kind: "calibration-bot";
  guestId: string;
  botId: string;
  publicRating: number;
};

export type RankedPairing = RankedHumanPairing | RankedBotPairing;

type Hold = {
  guestId: string;
  playerId: string;
  preview: RankedQueuePreview | RankedMatchPreview;
  sentWaitMs: number;
  ticket?: QueueTicket;
  parked?: boolean;
};

function asQueuePreview(preview: QueuePreview): RankedQueuePreview {
  return preview;
}

function asMatchPreview(preview: MatchPreview): RankedMatchPreview {
  return preview;
}

export function createRankedQueue(options: {
  live?: boolean;
  now?: () => number;
  readRating?: (playerId: string) => Promise<RatedPlayer>;
} = {}) {
  const nowFn = options.now ?? (() => Date.now());
  const live = () => options.live ?? rankedLive();
  const queue = new MatchmakingQueue({ now: nowFn });
  const holds = new Map<string, Hold>();
  const guestsByPlayer = new Map<string, string>();

  function closed(seat: RankedQueueSeat) {
    seat.send({ t: "notice", line: RANKED_QUEUE_CLOSED });
  }

  function publish(
    seat: RankedQueueSeat,
    preview: RankedQueuePreview | RankedMatchPreview,
    ticket?: QueueTicket,
  ) {
    const previous = holds.get(seat.id);
    holds.set(seat.id, {
      guestId: seat.id,
      playerId: seat.playerId,
      preview,
      sentWaitMs: preview.waitMs,
      ticket: ticket ?? previous?.ticket,
      parked: false,
    });
    guestsByPlayer.set(seat.playerId, seat.id);
    seat.send({ t: "queue", preview });
  }

  function queued(playerId: string) {
    return queue.snapshot().some((ticket) => ticket.playerId === playerId);
  }

  function drop(guestId: string) {
    const held = holds.get(guestId);
    if (!held) return;
    queue.dequeue(held.playerId);
    holds.delete(guestId);
    guestsByPlayer.delete(held.playerId);
  }

  function park(guestId: string) {
    const held = holds.get(guestId);
    if (!held) return;
    if (held.preview.opponent) {
      drop(guestId);
      return;
    }
    const liveTicket = queue.snapshot().find((ticket) => ticket.playerId === held.playerId);
    if (liveTicket) held.ticket = liveTicket;
    if (!held.ticket) {
      drop(guestId);
      return;
    }
    queue.dequeue(held.playerId);
    guestsByPlayer.delete(held.playerId);
    held.parked = true;
  }

  function resume(seat: RankedQueueSeat) {
    if (!live()) return false;
    const held = holds.get(seat.id);
    if (!held) return false;
    if (held.preview.opponent) {
      seat.send({ t: "queue", preview: held.preview });
      return true;
    }
    if (held.parked) {
      const ticket = held.ticket;
      if (!ticket) {
        drop(seat.id);
        return false;
      }
      held.parked = false;
      guestsByPlayer.set(seat.playerId, seat.id);
      if (!queued(seat.playerId)) {
        publish(seat, asQueuePreview(queue.enqueue(ticket, nowFn())), ticket);
      } else {
        publish(seat, asQueuePreview(queue.preview(seat.playerId, nowFn())), ticket);
      }
      return true;
    }
    if (queued(seat.playerId)) {
      publish(seat, asQueuePreview(queue.preview(seat.playerId, nowFn())));
      return true;
    }
    seat.send({ t: "queue", preview: held.preview });
    return true;
  }

  async function enqueue(seat: RankedQueueSeat) {
    const now = nowFn();
    if (queued(seat.playerId)) {
      publish(seat, asQueuePreview(queue.preview(seat.playerId, now)));
      return;
    }
    const held = holds.get(seat.id);
    if (held?.preview.opponent) {
      seat.send({ t: "queue", preview: held.preview });
      return;
    }
    if (held?.parked) {
      resume(seat);
      return;
    }
    const player = options.readRating
      ? await options.readRating(seat.playerId)
      : emptyRatedPlayer();
    if (!live()) {
      closed(seat);
      return;
    }
    const ticket = ticketFromRatedPlayer(
      {
        playerId: seat.playerId,
        game: RANKED_QUEUE_GAME,
        format: RANKED_QUEUE_FORMAT,
        queuedAt: nowFn(),
      },
      player,
    );
    publish(seat, asQueuePreview(queue.enqueue(ticket, ticket.queuedAt)), ticket);
  }

  async function handle(seat: RankedQueueSeat, intent: RankedQueueIntent) {
    if (!live()) {
      closed(seat);
      return;
    }
    if (intent.t === "queue") {
      await enqueue(seat);
      return;
    }
    if (intent.t === "queueLeave") {
      const held = holds.has(seat.id) || queued(seat.playerId);
      drop(seat.id);
      seat.send({ t: "notice", line: held ? "Left the ranked queue." : "You are not in the ranked queue." });
      return;
    }
    const held = holds.get(seat.id);
    if (!held) {
      seat.send({ t: "notice", line: "You are not in the ranked queue." });
      return;
    }
    if (held.parked) {
      resume(seat);
      return;
    }
    if (held.preview.opponent) {
      seat.send({ t: "queue", preview: held.preview });
      return;
    }
    publish(seat, asQueuePreview(queue.preview(seat.playerId, nowFn())));
  }

  function tick(now: number, lookup: (guestId: string) => RankedQueueSeat | undefined) {
    const pairings: RankedPairing[] = [];
    if (!live()) return pairings;
    const proposals = queue.tick(now);
    for (const proposal of proposals) {
      for (const matched of [proposal.a, proposal.b]) {
        if (matched.kind !== "human") continue;
        const guestId = guestsByPlayer.get(matched.playerId);
        const seat = guestId ? lookup(guestId) : undefined;
        if (!seat) continue;
        publish(seat, asMatchPreview(matched.preview));
      }
      if (proposal.a.kind === "human" && proposal.b.kind === "human") {
        const firstGuestId = guestsByPlayer.get(proposal.a.playerId);
        const secondGuestId = guestsByPlayer.get(proposal.b.playerId);
        if (!firstGuestId || !secondGuestId) continue;
        if (!lookup(firstGuestId) || !lookup(secondGuestId)) continue;
        pairings.push({ kind: "human", firstGuestId, secondGuestId });
        continue;
      }
      const human = proposal.a.kind === "human" ? proposal.a : proposal.b.kind === "human" ? proposal.b : undefined;
      const bot = proposal.a.kind === "calibration-bot" ? proposal.a : proposal.b.kind === "calibration-bot" ? proposal.b : undefined;
      if (!human || !bot) continue;
      const guestId = guestsByPlayer.get(human.playerId);
      if (!guestId || !lookup(guestId)) continue;
      pairings.push({
        kind: "calibration-bot",
        guestId,
        botId: bot.playerId,
        publicRating: bot.publicRating,
      });
    }
    for (const ticket of queue.snapshot()) {
      const guestId = guestsByPlayer.get(ticket.playerId);
      const seat = guestId ? lookup(guestId) : undefined;
      const held = guestId ? holds.get(guestId) : undefined;
      if (!seat || !held || held.parked || held.preview.opponent) continue;
      const preview = asQueuePreview(queue.preview(ticket.playerId, now));
      if (preview.waitMs - held.sentWaitMs < WAIT_REFRESH_MS && preview.window === held.preview.window) {
        continue;
      }
      publish(seat, preview);
    }
    return pairings;
  }

  return {
    live,
    handle,
    tick,
    drop,
    park,
    resume,
    busy: (guestId: string) => holds.has(guestId),
    guestIdFor: (playerId: string) => guestsByPlayer.get(playerId),
    size: () => queue.size(),
  };
}
