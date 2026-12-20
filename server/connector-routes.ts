import type { Express, Request, Response } from "express";
import { z } from "zod";
import { isConnectorId } from "@shared/connectors/types";
import { mayWrite } from "./db";
import { listCatalog } from "./connectors/registry";
import {
  deleteUserConnector,
  listUserConnectors,
  patchUserConnector,
  sendUserTest,
  upsertUserConnector,
} from "./connectors/connector-service";

const upsertBodySchema = z.object({
  accountLabel: z.string().max(120).optional(),
  chatId: z.string().max(32).optional(),
  phoneNumber: z.string().max(32).optional(),
  credential: z.record(z.unknown()).optional(),
});

const patchBodySchema = z.object({
  accountLabel: z.string().max(120).optional(),
  status: z.enum(["active", "disabled"]).optional(),
});

const TEST_SEND_WINDOW_MS = 10 * 60 * 1000;
const TEST_SEND_MAX_PER_WINDOW = 3;
const testSendHistory = new Map<string, number[]>();

export function checkTestSendRateLimit(userId: string, provider: string, now = Date.now()): boolean {
  const key = `${userId}:${provider}`;
  const recent = (testSendHistory.get(key) ?? []).filter((ts) => now - ts < TEST_SEND_WINDOW_MS);
  if (recent.length >= TEST_SEND_MAX_PER_WINDOW) {
    testSendHistory.set(key, recent);
    return false;
  }
  recent.push(now);
  testSendHistory.set(key, recent);
  if (testSendHistory.size > 2000) {
    testSendHistory.forEach((list, k) => {
      if (list.every((ts) => now - ts >= TEST_SEND_WINDOW_MS)) {
        testSendHistory.delete(k);
      }
    });
  }
  return true;
}

export function resetTestSendRateLimitForTest(): void {
  testSendHistory.clear();
}

function requireUserId(req: Request, res: Response): string | null {
  if (!req.userId) {
    res.status(401).json({ message: "Sign in required" });
    return null;
  }
  return req.userId;
}

function parseProviderParam(param: string, res: Response) {
  if (!isConnectorId(param)) {
    res.status(400).json({ message: "Unknown connector provider" });
    return null;
  }
  return param;
}

export function registerConnectorRoutes(app: Express): void {
  app.get("/api/connectors/catalog", (_req: Request, res: Response) => {
    res.json({ catalog: listCatalog() });
  });

  app.get("/api/connectors/mine", async (req: Request, res: Response) => {
    const userId = requireUserId(req, res);
    if (!userId) return;
    const connectors = await listUserConnectors(userId);
    res.json({ connectors });
  });

  app.put("/api/connectors/mine/:provider", async (req: Request, res: Response) => {
    const userId = requireUserId(req, res);
    if (!userId) return;
    if (!mayWrite()) return res.status(403).json({ message: "Connector changes are disabled on previews" });
    const provider = parseProviderParam(req.params.provider, res);
    if (!provider) return;
    // Phone (SMS) and Signal require inbound ownership verification so users cannot send texts to arbitrary numbers.
    if (provider === "phone" || provider === "signal") {
      return res.status(400).json({
        message: `To connect ${provider}, request a verification code from /api/connectors/${provider}/connect-token and send it from your device.`,
      });
    }
    const parsed = upsertBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: parsed.error.flatten() });
    }
    const credential =
      provider === "telegram"
        ? { chatId: parsed.data.chatId ?? parsed.data.credential?.chatId }
        : parsed.data.credential;
    const out = await upsertUserConnector({
      userId,
      provider,
      accountLabel: parsed.data.accountLabel ?? "",
      credential,
    });
    if (!out.ok) {
      return res.status(out.status ?? 400).json({ message: out.message });
    }
    res.json({ connector: out.connector });
  });

  app.patch("/api/connectors/mine/:provider", async (req: Request, res: Response) => {
    const userId = requireUserId(req, res);
    if (!userId) return;
    if (!mayWrite()) return res.status(403).json({ message: "Connector changes are disabled on previews" });
    const provider = parseProviderParam(req.params.provider, res);
    if (!provider) return;
    const parsed = patchBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: parsed.error.flatten() });
    }
    const out = await patchUserConnector({
      userId,
      provider,
      accountLabel: parsed.data.accountLabel,
      status: parsed.data.status,
    });
    if (!out.ok) {
      return res.status(out.status ?? 400).json({ message: out.message });
    }
    res.json({ connector: out.connector });
  });

  app.delete("/api/connectors/mine/:provider", async (req: Request, res: Response) => {
    const userId = requireUserId(req, res);
    if (!userId) return;
    if (!mayWrite()) return res.status(403).json({ message: "Connector changes are disabled on previews" });
    const provider = parseProviderParam(req.params.provider, res);
    if (!provider) return;
    const out = await deleteUserConnector(userId, provider);
    if (!out.ok) {
      return res.status(out.status ?? 400).json({ message: out.message });
    }
    res.json({ ok: true });
  });

  app.post("/api/connectors/mine/:provider/test", async (req: Request, res: Response, next) => {
    const userId = requireUserId(req, res);
    if (!userId) return;
    if (!mayWrite()) return res.status(403).json({ message: "Connector tests are disabled on previews" });
    const provider = parseProviderParam(req.params.provider, res);
    if (!provider) return;
    if (!checkTestSendRateLimit(userId, provider)) {
      return res.status(429).json({
        message: "Too many test messages. Please wait a few minutes before sending another.",
      });
    }
    try {
      const out = await sendUserTest(userId, provider);
      if (!out.ok) {
        return res.status(out.status ?? 502).json({ message: out.reason });
      }
      res.json({ ok: true, channel: provider, detail: out.detail });
    } catch (e) {
      next(e);
    }
  });
}
