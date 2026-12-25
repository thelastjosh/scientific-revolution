import type { Express, Request, Response } from "express";
import { z } from "zod";
import {
  decideOnOffer,
  getTaskAgentState,
  offerTaskToAgent,
  recordAgentAnswer,
  TASK_ANSWER_PATH,
} from "./agent-offer-service";
import { logFailure } from "./errors";
import { plainText, taskAnswerBodySchema } from "./network-agent/contract";
import { verifyAgentForOrganization } from "./network-routes";

const offerId = z.string().uuid();
const resultId = z.string().max(128);
const decisionSchema = z.discriminatedUnion("decision", [
  z.object({ decision: z.literal("accept"), offerId, resultId }),
  z.object({ decision: z.literal("return"), offerId, resultId, note: plainText(2000) }),
  z.object({ decision: z.literal("withdraw"), offerId }),
]);

function sendError(res: Response, e: unknown) {
  const { status, message } = e as { status?: number; message?: string };
  if (typeof status === "number") return res.status(status).json({ message });
  logFailure("agent-offer", e);
  return res.status(500).json({ message: "Something went wrong with the agent's offer" });
}

export function registerAgentOfferRoutes(app: Express): void {
  app.get("/api/tasks/:id/agent-offer", async (req: Request, res: Response) => {
    if (!req.userId) return res.status(401).json({ message: "Sign in required" });
    try {
      res.setHeader("Cache-Control", "private, no-store");
      return res.json(await getTaskAgentState(req.params.id, req.userId));
    } catch (e) {
      return sendError(res, e);
    }
  });

  app.post("/api/tasks/:id/agent-offer", async (req: Request, res: Response) => {
    if (!req.userId) return res.status(401).json({ message: "Sign in required" });
    try {
      await offerTaskToAgent(req.params.id, req.userId);
      return res.status(201).json(await getTaskAgentState(req.params.id, req.userId));
    } catch (e) {
      return sendError(res, e);
    }
  });

  app.post("/api/tasks/:id/agent-offer/decision", async (req: Request, res: Response) => {
    if (!req.userId) return res.status(401).json({ message: "Sign in required" });
    const parsed = decisionSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Say what to do with the agent's work" });
    try {
      await decideOnOffer(req.params.id, req.userId, parsed.data);
      return res.json(await getTaskAgentState(req.params.id, req.userId));
    } catch (e) {
      return sendError(res, e);
    }
  });

  // Only /api paths reach the server on the live site, so agents are told to use that one.
  app.post(["/internal/network/task-answer", TASK_ANSWER_PATH], async (req: Request, res: Response) => {
    const parsed = taskAnswerBodySchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: parsed.error.flatten() });
    try {
      if (!(await verifyAgentForOrganization(req, parsed.data.organizationId))) {
        return res.status(401).json({ message: "Invalid or missing agent signature" });
      }
      return res.json({ ok: true, ...(await recordAgentAnswer(parsed.data)) });
    } catch (e) {
      return sendError(res, e);
    }
  });
}
