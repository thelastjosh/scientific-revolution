import type { Express, NextFunction, Request, Response } from "express";
import {
  FELLOWSHIP_COHORT,
  FELLOWSHIP_INVITE,
  FELLOWSHIP_ISSUE_AREAS,
  FELLOWSHIP_PRIMER,
} from "@shared/fellowship-pilot";
import { isAdminUser } from "../admin-access";
import { ensureFellowshipInvite, listFellowshipPeople } from "../fellowship-pilot/invite";

type Handler = (req: Request, res: Response) => Promise<unknown>;

function safe(fn: Handler) {
  return (req: Request, res: Response, next: NextFunction) => {
    fn(req, res).catch(next);
  };
}

function reviewerEmails(): Set<string> {
  return new Set(
    (process.env.FELLOWSHIP_REVIEWER_EMAILS ?? "")
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
  );
}

function canReview(req: Request): boolean {
  const u = req.user;
  if (!u) return false;
  return isAdminUser(u) || reviewerEmails().has((u.email ?? "").trim().toLowerCase());
}

export function registerFellowshipPilotRoutes(app: Express): void {
  app.get(
    "/api/fellowship/pilot",
    safe(async (req, res) => {
      const ready = await ensureFellowshipInvite();
      res.json({
        cohort: FELLOWSHIP_COHORT,
        issueAreas: FELLOWSHIP_ISSUE_AREAS,
        primer: FELLOWSHIP_PRIMER,
        inviteToken: ready ? FELLOWSHIP_INVITE.token : null,
        canReview: canReview(req),
      });
    }),
  );

  app.get(
    "/api/fellowship/people",
    safe(async (req, res) => {
      if (!req.user) return res.status(401).json({ message: "Sign in required" });
      if (!canReview(req)) return res.status(403).json({ message: "Reviewer access required" });
      res.json({ people: await listFellowshipPeople() });
    }),
  );
}
