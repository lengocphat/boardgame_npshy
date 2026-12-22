-- CreateEnum
CREATE TYPE "RoomStatus" AS ENUM ('LOBBY', 'IN_GAME', 'CLOSED');

-- CreateTable
CREATE TABLE "players" (
    "id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "nickname" VARCHAR(32) NOT NULL,
    "avatar" VARCHAR(16) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "players_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rooms" (
    "id" UUID NOT NULL,
    "code" VARCHAR(8) NOT NULL,
    "game_id" VARCHAR(32) NOT NULL,
    "host_id" UUID NOT NULL,
    "settings" JSONB NOT NULL DEFAULT '{}',
    "status" "RoomStatus" NOT NULL DEFAULT 'LOBBY',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rooms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "room_players" (
    "room_id" UUID NOT NULL,
    "player_id" UUID NOT NULL,
    "nickname" VARCHAR(32) NOT NULL,
    "avatar" VARCHAR(16) NOT NULL,
    "is_ready" BOOLEAN NOT NULL DEFAULT false,
    "last_seen" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "joined_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "left_at" TIMESTAMP(3),
    "kicked" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "room_players_pkey" PRIMARY KEY ("room_id","player_id")
);

-- CreateTable
CREATE TABLE "game_sessions" (
    "id" UUID NOT NULL,
    "room_id" UUID NOT NULL,
    "game_id" VARCHAR(32) NOT NULL,
    "phase" VARCHAR(32) NOT NULL,
    "round" INTEGER NOT NULL DEFAULT 0,
    "public_state" JSONB NOT NULL,
    "settings" JSONB NOT NULL,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMP(3),

    CONSTRAINT "game_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "game_players" (
    "session_id" UUID NOT NULL,
    "player_id" UUID NOT NULL,
    "seat_order" INTEGER NOT NULL,
    "is_alive" BOOLEAN NOT NULL DEFAULT true,
    "score" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "game_players_pkey" PRIMARY KEY ("session_id","player_id")
);

-- CreateTable
CREATE TABLE "game_private_data" (
    "session_id" UUID NOT NULL,
    "player_id" UUID NOT NULL,
    "role" VARCHAR(16) NOT NULL,
    "word" VARCHAR(64),

    CONSTRAINT "game_private_data_pkey" PRIMARY KEY ("session_id","player_id")
);

-- CreateTable
CREATE TABLE "game_actions" (
    "id" BIGSERIAL NOT NULL,
    "session_id" UUID NOT NULL,
    "player_id" UUID,
    "round" INTEGER NOT NULL,
    "type" VARCHAR(32) NOT NULL,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "game_actions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "game_votes" (
    "session_id" UUID NOT NULL,
    "round" INTEGER NOT NULL,
    "revote" BOOLEAN NOT NULL DEFAULT false,
    "voter_id" UUID NOT NULL,
    "target_id" UUID NOT NULL,
    "cast_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "game_votes_pkey" PRIMARY KEY ("session_id","round","revote","voter_id")
);

-- CreateTable
CREATE TABLE "game_results" (
    "session_id" UUID NOT NULL,
    "room_id" UUID NOT NULL,
    "payload" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "game_results_pkey" PRIMARY KEY ("session_id")
);

-- CreateTable
CREATE TABLE "word_categories" (
    "id" VARCHAR(32) NOT NULL,
    "name_en" VARCHAR(64) NOT NULL,
    "name_vi" VARCHAR(64) NOT NULL,

    CONSTRAINT "word_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "word_pairs" (
    "id" BIGSERIAL NOT NULL,
    "category_id" VARCHAR(32) NOT NULL,
    "lang" VARCHAR(5) NOT NULL,
    "civilian" VARCHAR(64) NOT NULL,
    "undercover" VARCHAR(64) NOT NULL,

    CONSTRAINT "word_pairs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "player_statistics" (
    "player_id" UUID NOT NULL,
    "games_played" INTEGER NOT NULL DEFAULT 0,
    "wins" INTEGER NOT NULL DEFAULT 0,
    "losses" INTEGER NOT NULL DEFAULT 0,
    "total_points" INTEGER NOT NULL DEFAULT 0,
    "as_civilian" INTEGER NOT NULL DEFAULT 0,
    "as_undercover" INTEGER NOT NULL DEFAULT 0,
    "as_mr_white" INTEGER NOT NULL DEFAULT 0,
    "mr_white_guess_wins" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "player_statistics_pkey" PRIMARY KEY ("player_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "players_token_hash_key" ON "players"("token_hash");

-- CreateIndex
CREATE UNIQUE INDEX "rooms_code_key" ON "rooms"("code");

-- CreateIndex
CREATE INDEX "rooms_code_idx" ON "rooms"("code");

-- CreateIndex
CREATE INDEX "rooms_expires_at_status_idx" ON "rooms"("expires_at", "status");

-- CreateIndex
CREATE INDEX "room_players_room_id_idx" ON "room_players"("room_id");

-- CreateIndex
CREATE INDEX "game_sessions_room_id_started_at_idx" ON "game_sessions"("room_id", "started_at");

-- CreateIndex
CREATE INDEX "game_actions_session_id_id_idx" ON "game_actions"("session_id", "id");

-- CreateIndex
CREATE INDEX "game_results_room_id_created_at_idx" ON "game_results"("room_id", "created_at");

-- CreateIndex
CREATE INDEX "word_pairs_lang_category_id_idx" ON "word_pairs"("lang", "category_id");

-- CreateIndex
CREATE UNIQUE INDEX "word_pairs_lang_civilian_undercover_key" ON "word_pairs"("lang", "civilian", "undercover");

-- AddForeignKey
ALTER TABLE "rooms" ADD CONSTRAINT "rooms_host_id_fkey" FOREIGN KEY ("host_id") REFERENCES "players"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "room_players" ADD CONSTRAINT "room_players_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "rooms"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "room_players" ADD CONSTRAINT "room_players_player_id_fkey" FOREIGN KEY ("player_id") REFERENCES "players"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "game_sessions" ADD CONSTRAINT "game_sessions_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "rooms"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "game_players" ADD CONSTRAINT "game_players_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "game_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "game_players" ADD CONSTRAINT "game_players_player_id_fkey" FOREIGN KEY ("player_id") REFERENCES "players"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "game_private_data" ADD CONSTRAINT "game_private_data_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "game_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "game_private_data" ADD CONSTRAINT "game_private_data_player_id_fkey" FOREIGN KEY ("player_id") REFERENCES "players"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "game_actions" ADD CONSTRAINT "game_actions_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "game_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "game_actions" ADD CONSTRAINT "game_actions_player_id_fkey" FOREIGN KEY ("player_id") REFERENCES "players"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "game_votes" ADD CONSTRAINT "game_votes_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "game_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "game_votes" ADD CONSTRAINT "game_votes_voter_id_fkey" FOREIGN KEY ("voter_id") REFERENCES "players"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "game_votes" ADD CONSTRAINT "game_votes_target_id_fkey" FOREIGN KEY ("target_id") REFERENCES "players"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "game_results" ADD CONSTRAINT "game_results_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "game_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "game_results" ADD CONSTRAINT "game_results_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "rooms"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "word_pairs" ADD CONSTRAINT "word_pairs_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "word_categories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "player_statistics" ADD CONSTRAINT "player_statistics_player_id_fkey" FOREIGN KEY ("player_id") REFERENCES "players"("id") ON DELETE CASCADE ON UPDATE CASCADE;
