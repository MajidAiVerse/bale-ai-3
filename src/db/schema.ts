import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  real,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
  bigint,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const CHANNELS = ["web", "bale"] as const;
export type Channel = (typeof CHANNELS)[number];

export const MESSAGE_STATUSES = [
  "RECEIVED",
  "QUEUED",
  "PROCESSING",
  "SENT",
  "FAILED",
  "RETRYING",
] as const;
export type MessageStatus = (typeof MESSAGE_STATUSES)[number];

export const JOB_STATUSES = [
  "PENDING",
  "ACTIVE",
  "COMPLETED",
  "FAILED",
  "DEAD",
] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

const now = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

/* ------------------------------------------------------------------ auth */

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    passwordHash: text("password_hash").notNull(),
    role: varchar("role", { length: 16 }).notNull().default("USER"),
    disabled: boolean("disabled").notNull().default(false),
    createdAt: now(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("users_email_uidx").on(t.email)],
);

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    ip: text("ip"),
    userAgent: text("user_agent"),
    createdAt: now(),
  },
  (t) => [uniqueIndex("sessions_token_uidx").on(t.tokenHash), index("sessions_user_idx").on(t.userId)],
);

/* ------------------------------------------------------------ conversation */

export const conversations = pgTable(
  "conversations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    channel: varchar("channel", { length: 8 }).notNull().default("web"),
    title: text("title").notNull().default("گفتگوی تازه"),
    /** For the bale channel this is the chat id; conversations are never shared across channels. */
    externalKey: varchar("external_key", { length: 64 }),
    createdAt: now(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    index("conversations_user_idx").on(t.userId, t.channel, t.updatedAt),
    uniqueIndex("conversations_channel_ext_uidx").on(t.channel, t.externalKey),
  ],
);

export const messages = pgTable(
  "messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    channel: varchar("channel", { length: 8 }).notNull().default("web"),
    direction: varchar("direction", { length: 8 }).notNull(), // in | out
    status: varchar("status", { length: 16 }).notNull().default("RECEIVED"),
    content: text("content").notNull(),
    providerMessageId: text("provider_message_id"),
    externalId: text("external_id"),
    error: text("error"),
    createdAt: now(),
  },
  (t) => [
    index("messages_conversation_idx").on(t.conversationId, t.createdAt),
    index("messages_status_idx").on(t.status),
  ],
);

export const channelIdentities = pgTable(
  "channel_identities",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    channel: varchar("channel", { length: 8 }).notNull(),
    /** 64-bit signed ids from Bale (docs: up to 52 significant bits). */
    externalUserId: bigint("external_user_id", { mode: "number" }),
    chatId: bigint("chat_id", { mode: "number" }).notNull(),
    displayName: text("display_name"),
    username: text("username"),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    conversationId: uuid("conversation_id").references(() => conversations.id, {
      onDelete: "set null",
    }),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: now(),
  },
  (t) => [uniqueIndex("channel_identity_uidx").on(t.channel, t.chatId, t.externalUserId)],
);

/* ------------------------------------------------------- integration/core */

export const processedUpdates = pgTable(
  "processed_updates",
  {
    id: serial("id").primaryKey(),
    channel: varchar("channel", { length: 8 }).notNull(),
    /** Which bot/instance the update belongs to (never the token). */
    source: varchar("source", { length: 64 }).notNull(),
    updateId: bigint("update_id", { mode: "number" }).notNull(),
    payloadHash: text("payload_hash"),
    createdAt: now(),
  },
  (t) => [uniqueIndex("processed_updates_uidx").on(t.channel, t.source, t.updateId)],
);

export const aiProviderSettings = pgTable("ai_provider_settings", {
  id: integer("id").primaryKey().default(1),
  displayName: text("display_name").notNull().default("سازگار با OpenAI"),
  baseUrl: text("base_url"),
  apiKeyEnc: text("api_key_enc"),
  apiKeyMasked: text("api_key_masked"),
  model: text("model"),
  systemPrompt: text("system_prompt"),
  temperature: real("temperature").notNull().default(0.7),
  maxTokens: integer("max_tokens").notNull().default(1024),
  requestTimeout: integer("request_timeout").notNull().default(45000),
  maxContextMessages: integer("max_context_messages").notNull().default(12),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const baleSettings = pgTable("bale_settings", {
  id: integer("id").primaryKey().default(1),
  botTokenEnc: text("bot_token_enc"),
  botName: text("bot_name"),
  botUsername: text("bot_username"),
  mode: varchar("mode", { length: 12 }).notNull().default("webhook"),
  webhookUrl: text("webhook_url"),
  webhookRegisteredAt: timestamp("webhook_registered_at", { withTimezone: true }),
  lastGetMeAt: timestamp("last_get_me_at", { withTimezone: true }),
  /** Configurable outbound rate (per second). Not hard-coded. */
  sendRatePerSecond: real("send_rate_per_second").notNull().default(2),
  sendBurst: integer("send_burst").notNull().default(5),
  maxSendAttempts: integer("max_send_attempts").notNull().default(5),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const appSettings = pgTable("app_settings", {
  id: integer("id").primaryKey().default(1),
  appName: text("app_name").notNull().default("دستیار من"),
  brandMark: text("brand_mark").notNull().default("د"),
  welcomeText: text("welcome_text").notNull().default("سلام! من دستیار هوش مصنوعی شما هستم."),
  accentColor: text("accent_color").notNull().default("#0E7C7B"),
  theme: varchar("theme", { length: 8 }).notNull().default("light"),
  publicSignup: boolean("public_signup").notNull().default(false),
  loginRateLimit: integer("login_rate_limit").notNull().default(8),
  chatRateLimit: integer("chat_rate_limit").notNull().default(20),
  contextMessages: integer("context_messages").notNull().default(12),
  debugLogContent: boolean("debug_log_content").notNull().default(false),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const setupState = pgTable("setup_state", {
  id: integer("id").primaryKey().default(1),
  status: varchar("status", { length: 16 }).notNull().default("PENDING"), // PENDING | READY | DEGRADED
  webhookSecretHash: text("webhook_secret_hash"),
  /** Encrypted copy so an admin can re-register the webhook without re-creating it. */
  webhookSecretEnc: text("webhook_secret_enc"),
  readyAt: timestamp("ready_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: serial("id").primaryKey(),
    actorUserId: uuid("actor_user_id"),
    actorEmail: text("actor_email"),
    action: varchar("action", { length: 64 }).notNull(),
    targetType: varchar("target_type", { length: 32 }),
    targetId: text("target_id"),
    requestId: text("request_id"),
    /** Never contains secret values — enforced in audit(). */
    metadata: jsonb("metadata").notNull().default({}),
    createdAt: now(),
  },
  (t) => [index("audit_logs_created_idx").on(t.createdAt)],
);

export const jobRecords = pgTable(
  "job_records",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    type: varchar("type", { length: 48 }).notNull(),
    payload: jsonb("payload").notNull().default({}),
    status: varchar("status", { length: 16 }).notNull().default("PENDING"),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(5),
    runAt: timestamp("run_at", { withTimezone: true }).notNull().defaultNow(),
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    lockedBy: text("locked_by"),
    lastError: text("last_error"),
    conversationId: uuid("conversation_id"),
    createdAt: now(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("job_records_claim_idx").on(t.status, t.runAt),
    index("job_records_conversation_idx").on(t.conversationId),
  ],
);

export const outboxMessages = pgTable(
  "outbox_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    channel: varchar("channel", { length: 8 }).notNull().default("bale"),
    conversationId: uuid("conversation_id").references(() => conversations.id, {
      onDelete: "cascade",
    }),
    chatId: bigint("chat_id", { mode: "number" }),
    content: text("content").notNull(),
    status: varchar("status", { length: 16 }).notNull().default("QUEUED"),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    /** Makes outbound processing idempotent across ambiguous retries. */
    dedupeKey: text("dedupe_key"),
    createdAt: now(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("outbox_dedupe_uidx").on(t.dedupeKey),
    index("outbox_status_idx").on(t.status, t.createdAt),
  ],
);

export const workerHeartbeats = pgTable("worker_heartbeats", {
  id: integer("id").primaryKey().default(1),
  lastBeatAt: timestamp("last_beat_at", { withTimezone: true }).notNull().defaultNow(),
  mode: varchar("mode", { length: 12 }).notNull().default("queue"),
  pid: integer("pid"),
});

export type User = typeof users.$inferSelect;
export type Conversation = typeof conversations.$inferSelect;
export type Message = typeof messages.$inferSelect;
export type JobRecord = typeof jobRecords.$inferSelect;
