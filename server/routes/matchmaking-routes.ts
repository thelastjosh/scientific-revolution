import type { Express, Request, Response } from "express";
import {
  acceptMatchProposal,
  declineMatchProposal,
  getProposalByToken,
  getTaskMatchmakingStatus,
  runMatchmakingDemo,
  submitTaskForMatching,
} from "../matchmaking/runner";
import { DEMO_OWNER_EMAIL, DEMO_TASK_ID, getMatchmakingMetrics, listMatchmakingRuns } from "../matchmaking/metrics-service";
import { requireRole } from "../admin-access";
import { recordChange } from "../admin-events";
import { safe } from "../auth-middleware";
import { getDb } from "../db";
import { networkTasks, users } from "@shared/schema";
import { and, eq } from "drizzle-orm";

export function registerMatchmakingRoutes(app: Express): void {
  app.post("/api/tasks/:id/submit-for-matching", async (req: Request, res: Response) => {
    if (!req.userId) return res.status(401).json({ message: "Sign in required" });
    const result = await submitTaskForMatching({
      taskId: req.params.id,
      ownerUserId: req.userId,
    });
    if (!result.ok) {
      return res.status(result.status).json({ message: result.message });
    }
    res.json({
      decision: result.decision,
      runId: result.runId,
      matchmaking: result.status,
    });
  });

  app.get("/api/tasks/:id/matchmaking", async (req: Request, res: Response) => {
    if (!req.userId) return res.status(401).json({ message: "Sign in required" });
    const db = getDb();
    if (!db) return res.status(503).json({ message: "Database is not configured" });
    const taskRows = await db
      .select({ id: networkTasks.id })
      .from(networkTasks)
      .where(
        and(eq(networkTasks.id, req.params.id), eq(networkTasks.ownerUserId, req.userId)),
      )
      .limit(1);
    if (!taskRows[0]) return res.status(404).json({ message: "Task not found" });
    const status = await getTaskMatchmakingStatus(req.params.id);
    res.json({ matchmaking: status });
  });

  app.get("/api/matchmaking/offer/:token", async (req: Request, res: Response) => {
    const offer = await getProposalByToken(req.params.token);
    if (!offer) return res.status(404).json({ message: "Offer not found" });
    res.json({ offer });
  });

  app.post("/api/matchmaking/offer/:token/accept", async (req: Request, res: Response) => {
    const result = await acceptMatchProposal({ token: req.params.token });
    if (!result.ok) {
      return res.status(result.status).json({ message: result.message });
    }
    res.json({ ok: true, taskId: result.taskId, taskEmailSent: result.taskEmailSent });
  });

  app.post("/api/matchmaking/offer/:token/decline", async (req: Request, res: Response) => {
    const result = await declineMatchProposal({ token: req.params.token });
    if (!result.ok) {
      return res.status(result.status).json({ message: result.message });
    }
    res.json({ ok: true, taskId: result.taskId });
  });

  app.get("/api/admin/matchmaking/metrics", requireRole("admin"), async (req: Request, res: Response) => {
    const { timeZone } = req.query;
    const metrics = await getMatchmakingMetrics({ timeZone: typeof timeZone === "string" ? timeZone : undefined });
    res.json({ metrics });
  });

  app.get("/api/admin/matchmaking/runs", requireRole("admin"), async (req: Request, res: Response) => {
    const limit = req.query.limit ? Number(req.query.limit) : 50;
    const offset = req.query.offset ? Number(req.query.offset) : 0;
    const data = await listMatchmakingRuns({ limit, offset });
    res.json(data);
  });

  /** Dev helper: reset task + submit for matching, return offer URLs (no auth session needed in script; admin-only here). */
  app.post("/api/admin/matchmaking/demo", requireRole("admin"), safe(async (req, res) => {
    const taskId =
      typeof req.body?.taskId === "string" && req.body.taskId.trim()
        ? req.body.taskId.trim()
        : DEMO_TASK_ID;
    // No task has a longer one, and this goes into the record.
    if (taskId.length > 32) return res.status(400).json({ message: "Task ID is too long" });
    const reset = req.body?.reset !== false;

    const db = getDb();
    if (!db) return res.status(503).json({ message: "Database is not configured" });

    const ownerRows = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, DEMO_OWNER_EMAIL))
      .limit(1);
    const owner = ownerRows[0];
    if (!owner) {
      return res.status(404).json({
        message: "Demo owner not found. Run npm run db:seed first.",
      });
    }

    const result = await recordChange(
      {
        actorUserId: req.userId,
        eventType: "matchmaking_demo_run",
        targetType: "task",
        targetId: taskId,
        payload: { reset },
      },
      () => runMatchmakingDemo({ taskId, ownerUserId: owner.id, reset }),
    );
    if (!result.ok) {
      return res.status(400).json({ message: result.message });
    }
    res.json({ demo: result });
  }));
}
