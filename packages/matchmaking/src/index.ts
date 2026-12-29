// @wildloom/matchmaking — public-rating proximity queue (F09).
// Live ranked play stays behind RANKED_MATCHMAKING_LIVE.

export {
  RANKED_MATCHMAKING_LIVE,
  rankedMatchmakingEnabled,
} from "./flag";

export {
  BASE_WINDOW,
  MAX_WINDOW,
  WIDEN_EVERY_MS,
  WIDEN_STEP,
  ratingWindow,
} from "./window";

export {
  CALIBRATION_BOT_AFTER_MS,
  DEFAULT_CALIBRATION_BOTS,
  MatchmakingQueue,
} from "./queue";

export { publicRatingOf, stakesFor } from "./stakes";
export { previewMatch, queuePreview } from "./preview";
export { ticketFromRatedPlayer, ticketFromStore } from "./ticket";
export type { TicketRequest } from "./ticket";

export {
  formatSimReport,
  runAllSimulations,
  runCalibrationBotSim,
  runHelperOptOutSim,
  runPlacerIsolationSim,
  runSparseQueueSim,
} from "./simulate";

export type {
  CalibrationBotSimResult,
  HelperOptOutSimResult,
  MatchmakingSimReport,
  PlacerIsolationSimResult,
  SparseQueueSimResult,
} from "./simulate";

export type {
  CalibrationBot,
  MatchmakingOptions,
  MatchPreview,
  MatchProposal,
  MatchedSeat,
  OpponentKind,
  OpponentPreview,
  QueuePhase,
  QueuePreview,
  QueueTicket,
  SeatPhase,
  StakesPreview,
} from "./types";

export const MATCHMAKING_PACKAGE_VERSION = "0.1.0";
