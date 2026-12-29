import {
  isEstablished,
  isPlacing,
  type RatedPlayer,
  type RatingStore,
} from "@wildloom/rating";

import { publicRatingOf } from "./stakes";
import type { QueueTicket } from "./types";

export interface TicketRequest {
  playerId: string;
  game: string;
  format: string;
  queuedAt: number;
  helperOptOut?: boolean;
}

/** Build a queue ticket from an F07/F08 rated player snapshot. */
export function ticketFromRatedPlayer(
  request: TicketRequest,
  player: RatedPlayer,
): QueueTicket {
  const placing = isPlacing(player);
  return {
    playerId: request.playerId,
    game: request.game,
    format: request.format,
    phase: placing ? "placement" : "established",
    publicRating: publicRatingOf(player),
    placementGamesPlayed: placing ? player.games.length : undefined,
    helperOptOut: request.helperOptOut ?? true,
    queuedAt: request.queuedAt,
  };
}

/** Read the isolated (game, format) rating and snapshot it for the queue. */
export async function ticketFromStore(
  store: RatingStore,
  request: TicketRequest,
): Promise<QueueTicket> {
  const player = await store.getRating(
    request.playerId,
    request.game,
    request.format,
  );
  if (!isPlacing(player) && !isEstablished(player)) {
    throw new RangeError("rating store returned an unknown player phase");
  }
  return ticketFromRatedPlayer(request, player);
}
