CREATE TABLE IF NOT EXISTS "email_interviews" (
  "id" text PRIMARY KEY,
  "sender" text NOT NULL,
  "invite_token" varchar(128) REFERENCES "onboarding_invites" ("token") ON DELETE CASCADE,
  "messages" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "resume_token" text UNIQUE,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "email_interviews" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "email_interviews" FORCE ROW LEVEL SECURITY;
