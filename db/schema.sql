CREATE TABLE "ai_provider_settings" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"display_name" text DEFAULT 'سازگار با OpenAI' NOT NULL,
	"base_url" text,
	"api_key_enc" text,
	"api_key_masked" text,
	"model" text,
	"system_prompt" text,
	"temperature" real DEFAULT 0.7 NOT NULL,
	"max_tokens" integer DEFAULT 1024 NOT NULL,
	"request_timeout" integer DEFAULT 45000 NOT NULL,
	"max_context_messages" integer DEFAULT 12 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "app_settings" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"app_name" text DEFAULT 'دستیار من' NOT NULL,
	"brand_mark" text DEFAULT 'د' NOT NULL,
	"welcome_text" text DEFAULT 'سلام! من دستیار هوش مصنوعی شما هستم.' NOT NULL,
	"accent_color" text DEFAULT '#0E7C7B' NOT NULL,
	"theme" varchar(8) DEFAULT 'light' NOT NULL,
	"public_signup" boolean DEFAULT false NOT NULL,
	"login_rate_limit" integer DEFAULT 8 NOT NULL,
	"chat_rate_limit" integer DEFAULT 20 NOT NULL,
	"context_messages" integer DEFAULT 12 NOT NULL,
	"debug_log_content" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "audit_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"actor_user_id" uuid,
	"actor_email" text,
	"action" varchar(64) NOT NULL,
	"target_type" varchar(32),
	"target_id" text,
	"request_id" text,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "bale_settings" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"bot_token_enc" text,
	"bot_name" text,
	"bot_username" text,
	"mode" varchar(12) DEFAULT 'webhook' NOT NULL,
	"webhook_url" text,
	"webhook_registered_at" timestamp with time zone,
	"last_get_me_at" timestamp with time zone,
	"send_rate_per_second" real DEFAULT 2 NOT NULL,
	"send_burst" integer DEFAULT 5 NOT NULL,
	"max_send_attempts" integer DEFAULT 5 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "channel_identities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"channel" varchar(8) NOT NULL,
	"external_user_id" bigint,
	"chat_id" bigint NOT NULL,
	"display_name" text,
	"username" text,
	"user_id" uuid,
	"conversation_id" uuid,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "conversations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid,
	"channel" varchar(8) DEFAULT 'web' NOT NULL,
	"title" text DEFAULT 'گفتگوی تازه' NOT NULL,
	"external_key" varchar(64),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);

CREATE TABLE "job_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"type" varchar(48) NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" varchar(16) DEFAULT 'PENDING' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 5 NOT NULL,
	"run_at" timestamp with time zone DEFAULT now() NOT NULL,
	"locked_at" timestamp with time zone,
	"locked_by" text,
	"last_error" text,
	"conversation_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"conversation_id" uuid NOT NULL,
	"channel" varchar(8) DEFAULT 'web' NOT NULL,
	"direction" varchar(8) NOT NULL,
	"status" varchar(16) DEFAULT 'RECEIVED' NOT NULL,
	"content" text NOT NULL,
	"provider_message_id" text,
	"external_id" text,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "outbox_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"channel" varchar(8) DEFAULT 'bale' NOT NULL,
	"conversation_id" uuid,
	"chat_id" bigint,
	"content" text NOT NULL,
	"status" varchar(16) DEFAULT 'QUEUED' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"dedupe_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone
);

CREATE TABLE "processed_updates" (
	"id" serial PRIMARY KEY NOT NULL,
	"channel" varchar(8) NOT NULL,
	"source" varchar(64) NOT NULL,
	"update_id" bigint NOT NULL,
	"payload_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"ip" text,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "setup_state" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"status" varchar(16) DEFAULT 'PENDING' NOT NULL,
	"webhook_secret_hash" text,
	"webhook_secret_enc" text,
	"ready_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"password_hash" text NOT NULL,
	"role" varchar(16) DEFAULT 'USER' NOT NULL,
	"disabled" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "worker_heartbeats" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"last_beat_at" timestamp with time zone DEFAULT now() NOT NULL,
	"mode" varchar(12) DEFAULT 'queue' NOT NULL,
	"pid" integer
);

ALTER TABLE "channel_identities" ADD CONSTRAINT "channel_identities_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "channel_identities" ADD CONSTRAINT "channel_identities_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "messages" ADD CONSTRAINT "messages_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "outbox_messages" ADD CONSTRAINT "outbox_messages_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
CREATE INDEX "audit_logs_created_idx" ON "audit_logs" USING btree ("created_at");
CREATE UNIQUE INDEX "channel_identity_uidx" ON "channel_identities" USING btree ("channel","chat_id","external_user_id");
CREATE INDEX "conversations_user_idx" ON "conversations" USING btree ("user_id","channel","updated_at");
CREATE UNIQUE INDEX "conversations_channel_ext_uidx" ON "conversations" USING btree ("channel","external_key");
CREATE INDEX "job_records_claim_idx" ON "job_records" USING btree ("status","run_at");
CREATE INDEX "job_records_conversation_idx" ON "job_records" USING btree ("conversation_id");
CREATE INDEX "messages_conversation_idx" ON "messages" USING btree ("conversation_id","created_at");
CREATE INDEX "messages_status_idx" ON "messages" USING btree ("status");
CREATE UNIQUE INDEX "outbox_dedupe_uidx" ON "outbox_messages" USING btree ("dedupe_key");
CREATE INDEX "outbox_status_idx" ON "outbox_messages" USING btree ("status","created_at");
CREATE UNIQUE INDEX "processed_updates_uidx" ON "processed_updates" USING btree ("channel","source","update_id");
CREATE UNIQUE INDEX "sessions_token_uidx" ON "sessions" USING btree ("token_hash");
CREATE INDEX "sessions_user_idx" ON "sessions" USING btree ("user_id");
CREATE UNIQUE INDEX "users_email_uidx" ON "users" USING btree ("email");
