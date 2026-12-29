import { MAX_WINDOW, WIDEN_EVERY_MS, ratingWindow } from "./window";
import { stakesFor, type StakeSubject } from "./stakes";
import type {
  MatchPreview,
  OpponentKind,
  QueuePhase,
  QueuePreview,
  QueueTicket,
  SeatPhase,
} from "./types";

export interface PreviewOpponent extends StakeSubject {
  kind: OpponentKind;
  phase: SeatPhase;
}

function kindOf(subject: QueueTicket | PreviewOpponent): OpponentKind {
  return "kind" in subject && subject.kind ? subject.kind : "human";
}

function subjectOf(subject: QueueTicket | PreviewOpponent): StakeSubject {
  return {
    playerId: subject.playerId,
    phase: subject.phase,
    publicRating: subject.publicRating,
    placementGamesPlayed:
      "placementGamesPlayed" in subject
        ? subject.placementGamesPlayed
        : undefined,
    kind: kindOf(subject),
  };
}

export function queuePreview(ticket: QueueTicket, now: number): QueuePreview {
  const waitMs = Math.max(0, now - ticket.queuedAt);
  const window = ratingWindow(waitMs);
  const elapsedInStep = waitMs % WIDEN_EVERY_MS;
  const nextWidenMs =
    window >= MAX_WINDOW ? null : WIDEN_EVERY_MS - elapsedInStep;

  return {
    playerId: ticket.playerId,
    game: ticket.game,
    format: ticket.format,
    waitMs,
    window,
    publicRating: ticket.publicRating,
    phase: ticket.phase,
    opponent: null,
    stakes: null,
    nextWidenMs,
  };
}

export function previewMatch(
  player: QueueTicket | PreviewOpponent,
  opponent: QueueTicket | PreviewOpponent,
  waitMs: number,
): MatchPreview {
  const phase: QueuePhase =
    player.phase === "placement" ? "placement" : "established";

  return {
    playerId: player.playerId,
    waitMs,
    window: ratingWindow(waitMs),
    publicRating: player.publicRating,
    phase,
    opponent: {
      playerId: opponent.playerId,
      kind: kindOf(opponent),
      phase: opponent.phase,
      publicRating: opponent.publicRating,
    },
    stakes: stakesFor(subjectOf(player), subjectOf(opponent)),
  };
}
