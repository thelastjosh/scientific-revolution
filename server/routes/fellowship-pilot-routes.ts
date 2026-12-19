import { createHash } from "crypto";
import type { Express, NextFunction, Request, Response } from "express";
import { z } from "zod";
import {
  FELLOWSHIP_COHORT,
  FELLOWSHIP_ISSUE_AREAS,
  FELLOWSHIP_PRESENCE_OPTIONS,
  FELLOWSHIP_HOPES,
  FELLOWSHIP_PRIMER,
  FELLOWSHIP_REFLECTION,
  FELLOWSHIP_REVIEW_STATUSES,
  fellowshipSubmissionSchema,
} from "@shared/fellowship-pilot";
import { isAdminUser } from "../admin-access";
import { fellowshipPilotMode, getFellowshipStore, withFlags } from "../fellowship-pilot/store";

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

function clientIpHash(req: Request): string | null {
  const fwd = req.headers["x-forwarded-for"];
  const ip =
    (typeof fwd === "string" ? fwd.split(",")[0]?.trim() : undefined) ||
    req.socket?.remoteAddress ||
    "";
  if (!ip) return null;
  const salt = process.env.SESSION_SECRET ?? "fellowship-pilot";
  return createHash("sha256").update(`${salt}:${ip}`).digest("hex").slice(0, 32);
}

/** Best effort only: serverless instances each keep their own window. */
const recentByIp = new Map<string, number[]>();
const RATE_WINDOW_MS = 60 * 60 * 1000;
const RATE_MAX = 5;

function rateLimited(ipHash: string | null): boolean {
  if (!ipHash) return false;
  const now = Date.now();
  const hits = (recentByIp.get(ipHash) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  if (hits.length >= RATE_MAX) {
    recentByIp.set(ipHash, hits);
    return true;
  }
  hits.push(now);
  recentByIp.set(ipHash, hits);
  return false;
}

const patchSchema = z.object({
  status: z.enum(FELLOWSHIP_REVIEW_STATUSES).optional(),
  reviewerNote: z.string().trim().max(2000).nullable().optional(),
});

export function registerFellowshipPilotRoutes(app: Express): void {
  app.get(
    "/api/fellowship/pilot",
    safe(async (req, res) => {
      let mode = fellowshipPilotMode();
      const store = getFellowshipStore();
      if (store) {
        try {
          await store.ready();
        } catch (e) {
          console.error("[fellowship-pilot] storage not ready", e);
          mode = "closed";
        }
      }
      res.json({
        mode,
        cohort: FELLOWSHIP_COHORT,
        issueAreas: FELLOWSHIP_ISSUE_AREAS,
        presenceOptions: FELLOWSHIP_PRESENCE_OPTIONS,
        primer: FELLOWSHIP_PRIMER,
        reflection: FELLOWSHIP_REFLECTION,
        hopes: FELLOWSHIP_HOPES,
        canReview: canReview(req),
      });
    }),
  );

  app.post(
    "/api/fellowship/applications",
    safe(async (req, res) => {
      const mode = fellowshipPilotMode();
      const store = getFellowshipStore();
      if (!store) {
        return res.status(503).json({ message: "Applications through Sourceful aren't open yet." });
      }
      if (mode === "postgres" && Date.now() > Date.parse(FELLOWSHIP_COHORT.deadlineIso)) {
        return res.status(410).json({ message: "Applications for this cohort have closed." });
      }
      const parsed = fellowshipSubmissionSchema.safeParse(req.body);
      if (!parsed.success) {
        const first = parsed.error.issues[0];
        const field = first?.path.join(".") || "form";
        return res.status(400).json({ message: `Please check ${field}: ${first?.message ?? "invalid"}` });
      }
      // Honeypot filled in: answer as if it worked and keep nothing.
      if (parsed.data.website && parsed.data.website.trim() !== "") {
        return res.status(201).json({ ok: true });
      }
      const ipHash = clientIpHash(req);
      if (rateLimited(ipHash)) {
        return res.status(429).json({ message: "Too many submissions from here. Please try again later." });
      }
      const result = await store.create(parsed.data, { ipHash });
      if (!result.ok) return res.status(result.status).json({ message: result.message });
      res.status(201).json({ ok: true });
    }),
  );

  app.get(
    "/api/fellowship/applications",
    safe(async (req, res) => {
      if (!req.user) return res.status(401).json({ message: "Sign in required" });
      if (!canReview(req)) return res.status(403).json({ message: "Reviewer access required" });
      const store = getFellowshipStore();
      if (!store) return res.json({ mode: fellowshipPilotMode(), applications: [] });
      const rows = await store.list();
      res.json({ mode: fellowshipPilotMode(), applications: withFlags(rows) });
    }),
  );

  app.patch(
    "/api/fellowship/applications/:id",
    safe(async (req, res) => {
      if (!req.user) return res.status(401).json({ message: "Sign in required" });
      if (!canReview(req)) return res.status(403).json({ message: "Reviewer access required" });
      const store = getFellowshipStore();
      if (!store) return res.status(503).json({ message: "The pilot is closed." });
      const parsed = patchSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "Invalid update" });
      const updated = await store.update(req.params.id, parsed.data);
      if (!updated) return res.status(404).json({ message: "Not found" });
      res.json({ application: withFlags([updated])[0] });
    }),
  );
}
