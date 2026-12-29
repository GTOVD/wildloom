-- F08 isolated (game, format) ratings and unique match result IDs.

CREATE TABLE "ladder_ratings" (
    "player_id" TEXT NOT NULL,
    "game" TEXT NOT NULL,
    "format" TEXT NOT NULL,
    "phase" TEXT NOT NULL,
    "rating" DOUBLE PRECISION,
    "games" JSONB NOT NULL DEFAULT '[]',
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ladder_ratings_pkey" PRIMARY KEY ("player_id","game","format")
);

CREATE TABLE "rating_match_results" (
    "id" TEXT NOT NULL,
    "game" TEXT NOT NULL,
    "format" TEXT NOT NULL,
    "player_id" TEXT NOT NULL,
    "opponent_id" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "player_before" JSONB NOT NULL,
    "opponent_before" JSONB NOT NULL,
    "player_after" JSONB NOT NULL,
    "opponent_after" JSONB NOT NULL,
    "settled_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rating_match_results_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ladder_ratings_game_format_idx" ON "ladder_ratings"("game", "format");

CREATE INDEX "rating_match_results_game_format_idx" ON "rating_match_results"("game", "format");

CREATE INDEX "rating_match_results_player_id_idx" ON "rating_match_results"("player_id");

CREATE INDEX "rating_match_results_opponent_id_idx" ON "rating_match_results"("opponent_id");
