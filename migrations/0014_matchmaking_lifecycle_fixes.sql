-- Matchmaking lifecycle fixes (see lean/README.md).
-- New status for an accepted offer whose task was moved back to draft.
ALTER TYPE "matchmaking_proposal_status" ADD VALUE IF NOT EXISTS 'withdrawn';
--> statement-breakpoint
-- Offers past their expiry are no longer live.
UPDATE "matchmaking_proposals"
  SET "status" = 'expired', "responded_at" = now()
  WHERE "status" = 'pending' AND "expires_at" <= now();
--> statement-breakpoint
-- Live offers on tasks that are no longer draft cannot be accepted.
UPDATE "matchmaking_proposals" p
  SET "status" = 'expired', "responded_at" = now()
  FROM "network_tasks" t
  WHERE p."task_id" = t."id" AND p."status" = 'pending' AND t."status" <> 'draft';
--> statement-breakpoint
-- Keep only the newest live offer per task before adding the index.
UPDATE "matchmaking_proposals" p
  SET "status" = 'expired', "responded_at" = now()
  WHERE p."status" = 'pending'
    AND EXISTS (
      SELECT 1 FROM "matchmaking_proposals" q
      WHERE q."task_id" = p."task_id" AND q."status" = 'pending'
        AND (q."created_at", q."id") > (p."created_at", p."id")
    );
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "matchmaking_proposals_one_pending_uidx"
  ON "matchmaking_proposals" ("task_id")
  WHERE "status" = 'pending';
