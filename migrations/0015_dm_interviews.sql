CREATE TABLE IF NOT EXISTS "dm_interviews" (
  "id" text PRIMARY KEY,
  "channel" varchar(24) NOT NULL,
  "external_chat_id" text NOT NULL,
  "external_sender_id" text NOT NULL,
  "invite_token" varchar(128) REFERENCES "onboarding_invites" ("token") ON DELETE CASCADE,
  "messages" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "cv_excerpt" text,
  "resume_token_hash" text UNIQUE,
  "turn_count" integer NOT NULL DEFAULT 0,
  "status" varchar(24) NOT NULL DEFAULT 'active',
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "dm_interviews_channel_chat_updated_idx"
  ON "dm_interviews" ("channel", "external_chat_id", "updated_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "dm_interviews_channel_sender_updated_idx"
  ON "dm_interviews" ("channel", "external_sender_id", "updated_at");
--> statement-breakpoint
ALTER TABLE "dm_interviews" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "dm_interviews" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "dm_events" (
  "id" varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  "channel" varchar(24) NOT NULL,
  "external_event_id" text NOT NULL,
  "interview_id" text REFERENCES "dm_interviews" ("id") ON DELETE SET NULL,
  "sender_id" text NOT NULL,
  "event_type" varchar(32) NOT NULL,
  "status" varchar(24) NOT NULL DEFAULT 'received',
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "dm_events_channel_external_event_uidx"
  ON "dm_events" ("channel", "external_event_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "dm_events_channel_type_created_idx"
  ON "dm_events" ("channel", "event_type", "created_at");
--> statement-breakpoint
ALTER TABLE "dm_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "dm_events" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "dm_connect_tokens" (
  "id" varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id" varchar NOT NULL REFERENCES "users" ("id") ON DELETE CASCADE,
  "provider" varchar(24) NOT NULL,
  "token_hash" text NOT NULL UNIQUE,
  "expires_at" timestamptz NOT NULL,
  "consumed_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "dm_connect_tokens_user_provider_idx"
  ON "dm_connect_tokens" ("user_id", "provider");
--> statement-breakpoint
ALTER TABLE "dm_connect_tokens" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "dm_connect_tokens" FORCE ROW LEVEL SECURITY;
