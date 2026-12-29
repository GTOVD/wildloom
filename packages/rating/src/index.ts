// @wildloom/rating - placement formula, published Elo (K=20), and F08
// storage helpers. No matchmaking or UI. Hosts own persistence.

export {
  DRAW_SCORE,
  ELO_K,
  ELO_SCALE,
  PLACEMENT_GAMES,
  PROVISIONAL_RATING,
  applyMatch,
  completePlacement,
  eloUpdate,
  expectedScore,
  isEstablished,
  isPlacing,
  outcomeScore,
  placementRating,
  playerRatingForOpponent,
  settleMatch,
} from "./rating";

export type {
  EstablishedPlayer,
  GameOutcome,
  MatchSettlement,
  PlacementGame,
  PlacingPlayer,
  RatedPlayer,
} from "./rating";

export {
  GUEST_KEY_PATTERN,
  RATING_STORE_VERSION,
  assertOutcome,
  assertToken,
  cloneRatedPlayer,
  cloneReceipt,
  createSerialQueue,
  emptyLedger,
  emptyRatedPlayer,
  ladderKey,
  ledgerRating,
  ratingKey,
  ratedPlayersEqual,
  readRatedPlayer,
  dropCalibrationBotRatingRows,
  isCalibrationBotRatingId,
  sameMatchPayload,
  settleLedger,
  settlePublishedOpponentLedger,
  validateMatchResult,
} from "./storage";

export type {
  LadderId,
  MatchResult,
  RatingLedger,
  RatingStore,
  SettlementReceipt,
  StoredRating,
} from "./storage";

export {
  createMemoryRatingStore,
  loadLedger,
  snapshotLedger,
} from "./memoryStore";

export const RATING_PACKAGE_VERSION = "0.2.0";
