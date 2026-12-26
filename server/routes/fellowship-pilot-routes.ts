import type { Express, Request } from "express";
import {
  FELLOWSHIP_COHORT,
  FELLOWSHIP_INVITE,
  FELLOWSHIP_ISSUE_AREAS,
  FELLOWSHIP_PRIMER,
} from "@shared/fellowship-pilot";
import { isFellowshipReviewer, requireRole } from "../admin-access";
import { recordRead } from "../admin-events";
import { safe } from "../auth-middleware";
import { logFailure } from "../errors";
import { ensureFellowshipInvite, isOnFellowshipList, listFellowshipPeople } from "../fellowship-pilot/invite";

/** Only ever about the person asking. `onList` is null when we couldn't find out. */
async function whoAsks(req: Request): Promise<{ id: string; onList: boolean | null } | null> {
  if (!req.userId) return null;
  const onList = await isOnFellowshipList(req.userId).catch((e) => {
    logFailure("fellowship/on-list", e);
    return null;
  });
  return { id: req.userId, onList };
}

function canReview(req: Request): boolean {
  return Boolean(req.user && isFellowshipReviewer(req.user));
}

export function registerFellowshipPilotRoutes(app: Express): void {
  app.get(
    "/api/fellowship/pilot",
    safe(async (req, res) => {
      const ready = await ensureFellowshipInvite();
      res.setHeader("Cache-Control", "private, no-store");
      res.json({
        cohort: FELLOWSHIP_COHORT,
        issueAreas: FELLOWSHIP_ISSUE_AREAS,
        primer: FELLOWSHIP_PRIMER,
        inviteToken: ready ? FELLOWSHIP_INVITE.token : null,
        canReview: canReview(req),
        you: await whoAsks(req),
      });
    }),
  );

  app.get(
    "/api/fellowship/people",
    requireRole("reviewer"),
    safe(async (req, res) => {
      const people = await listFellowshipPeople();
      await recordRead(req.userId, "fellowship_list_read");
      res.json({ people });
    }),
  );
}
