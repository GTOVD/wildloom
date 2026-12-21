-- CreateTable
CREATE TABLE "users" (
    "id" TEXT NOT NULL,
    "google_sub" TEXT,
    "email" TEXT,
    "email_verified" TIMESTAMP(3),
    "display_name" TEXT NOT NULL,
    "image" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "accounts" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "provider_account_id" TEXT NOT NULL,
    "refresh_token" TEXT,
    "access_token" TEXT,
    "expires_at" INTEGER,
    "token_type" TEXT,
    "scope" TEXT,
    "id_token" TEXT,
    "session_state" TEXT,

    CONSTRAINT "accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sessions" (
    "id" TEXT NOT NULL,
    "session_token" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "expires" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "verification_tokens" (
    "identifier" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "expires" TIMESTAMP(3) NOT NULL
);

-- CreateTable
CREATE TABLE "creatures" (
    "instance_id" TEXT NOT NULL,
    "owner_user_id" TEXT NOT NULL,
    "species_id" TEXT NOT NULL,
    "stage" INTEGER NOT NULL DEFAULT 1,
    "level" INTEGER NOT NULL DEFAULT 5,
    "nickname" TEXT,
    "is_starter" BOOLEAN NOT NULL DEFAULT false,
    "party_slot" INTEGER,
    "payload" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "creatures_pkey" PRIMARY KEY ("instance_id")
);

-- CreateTable
CREATE TABLE "move_instances" (
    "move_id" TEXT NOT NULL,
    "owner_creature_id" TEXT NOT NULL,
    "slot_index" INTEGER NOT NULL,
    "payload" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "move_instances_pkey" PRIMARY KEY ("move_id")
);

-- CreateTable
CREATE TABLE "world_sessions" (
    "room_id" TEXT NOT NULL,
    "seed" TEXT NOT NULL,
    "short_code" TEXT NOT NULL,
    "host_user_id" TEXT,
    "biome_layout" JSONB NOT NULL,
    "player_count" INTEGER NOT NULL DEFAULT 0,
    "is_public" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_active_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "world_sessions_pkey" PRIMARY KEY ("room_id")
);

-- CreateTable
CREATE TABLE "battle_logs" (
    "battle_id" TEXT NOT NULL,
    "attacker_user_id" TEXT,
    "defender_user_id" TEXT,
    "is_wild_battle" BOOLEAN NOT NULL DEFAULT false,
    "attacker_creature_ids" TEXT[],
    "defender_creature_ids" TEXT[],
    "biome" TEXT NOT NULL,
    "rng_seed" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "turns" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMP(3),

    CONSTRAINT "battle_logs_pkey" PRIMARY KEY ("battle_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_google_sub_key" ON "users"("google_sub");

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "accounts_provider_provider_account_id_key" ON "accounts"("provider", "provider_account_id");

-- CreateIndex
CREATE UNIQUE INDEX "sessions_session_token_key" ON "sessions"("session_token");

-- CreateIndex
CREATE UNIQUE INDEX "verification_tokens_token_key" ON "verification_tokens"("token");

-- CreateIndex
CREATE UNIQUE INDEX "verification_tokens_identifier_token_key" ON "verification_tokens"("identifier", "token");

-- CreateIndex
CREATE INDEX "creatures_owner_user_id_idx" ON "creatures"("owner_user_id");

-- CreateIndex
CREATE INDEX "creatures_owner_user_id_party_slot_idx" ON "creatures"("owner_user_id", "party_slot");

-- CreateIndex
CREATE INDEX "move_instances_owner_creature_id_idx" ON "move_instances"("owner_creature_id");

-- CreateIndex
CREATE UNIQUE INDEX "move_instances_owner_creature_id_slot_index_key" ON "move_instances"("owner_creature_id", "slot_index");

-- CreateIndex
CREATE UNIQUE INDEX "world_sessions_short_code_key" ON "world_sessions"("short_code");

-- CreateIndex
CREATE INDEX "battle_logs_attacker_user_id_idx" ON "battle_logs"("attacker_user_id");

-- CreateIndex
CREATE INDEX "battle_logs_defender_user_id_idx" ON "battle_logs"("defender_user_id");

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "creatures" ADD CONSTRAINT "creatures_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "move_instances" ADD CONSTRAINT "move_instances_owner_creature_id_fkey" FOREIGN KEY ("owner_creature_id") REFERENCES "creatures"("instance_id") ON DELETE CASCADE ON UPDATE CASCADE;
