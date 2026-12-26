CREATE TABLE IF NOT EXISTS "slack_interviews" (
  "id" text PRIMARY KEY,
  "sender" text NOT NULL,
  "invite_token" varchar(128) REFERENCES "onboarding_invites" ("token") ON DELETE CASCADE,
  "messages" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "resume_token" text UNIQUE,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "slack_events" (
  "id" text PRIMARY KEY,
  "status" text NOT NULL DEFAULT 'received',
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "slack_interviews" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "slack_interviews" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "slack_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "slack_events" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "slack_connector_codes" (
  "user_id" varchar PRIMARY KEY REFERENCES "users" ("id") ON DELETE CASCADE,
  "address" text NOT NULL,
  "digest" text,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "slack_connector_codes" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "slack_connector_codes" FORCE ROW LEVEL SECURITY;
