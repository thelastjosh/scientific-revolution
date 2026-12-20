import type { Express, Request, Response } from "express";
import { mayWrite } from "../db";
import { getSignalConfig, getTelegramConfig, getTwilioConfig } from "./config";
import { dmStore } from "./store";
import {
  handleTelegramUpdate,
  verifyTelegramSecret,
  type TelegramUpdate,
} from "./adapters/telegram";
import {
  handleSignalWebhook,
  verifySignalSignature,
  type SignalWebhookPayload,
} from "./adapters/signal";
import {
  EMPTY_TWIML_RESPONSE,
  handleTwilioSmsWebhook,
  verifyTwilioSignature,
  type TwilioWebhookParams,
} from "./adapters/twilio-sms";

function getRawBodyBuffer(req: Request): Buffer | undefined {
  const raw = (req as Request & { rawBody?: unknown }).rawBody;
  return Buffer.isBuffer(raw) ? raw : undefined;
}

function getCanonicalTwilioUrl(req: Request, appBaseUrl: string): string {
  const override = process.env.TWILIO_WEBHOOK_URL?.trim();
  if (override && override.startsWith("https://")) {
    return override;
  }
  return `${appBaseUrl}${req.url}`;
}

export function registerDmRoutes(app: Express): void {
  // Authenticated 1-click Telegram connect link generator (TODOS.md §1b).
  app.post("/api/connectors/telegram/connect-link", async (req: Request, res: Response) => {
    if (!req.userId) {
      return res.status(401).json({ message: "Sign in required" });
    }
    if (!mayWrite()) {
      return res.status(403).json({ message: "Connector linking is disabled on previews" });
    }
    const cfg = getTelegramConfig();
    if (!cfg.connectEnabled || !cfg.botUsername) {
      return res.status(503).json({
        message: "Telegram 1-click connect is not configured on this server",
      });
    }
    const created = await dmStore.createConnectToken({
      userId: req.userId,
      provider: "telegram",
    });
    if (!created) {
      return res.status(503).json({ message: "Database is not configured" });
    }
    res.setHeader("Cache-Control", "private, no-store");
    return res.status(201).json({
      url: `https://t.me/${cfg.botUsername}?start=connect_${created.token}`,
      expiresAt: created.expiresAt.toISOString(),
    });
  });

  // Authenticated ownership-verification code generator for Signal and Phone (SMS) connectors.
  app.post("/api/connectors/:provider/connect-token", async (req: Request, res: Response) => {
    if (!req.userId) {
      return res.status(401).json({ message: "Sign in required" });
    }
    if (!mayWrite()) {
      return res.status(403).json({ message: "Connector linking is disabled on previews" });
    }
    const provider = req.params.provider;
    if (provider !== "signal" && provider !== "phone") {
      return res.status(400).json({ message: "Unsupported verification provider" });
    }

    let destination: string | null = null;
    if (provider === "signal") {
      const cfg = getSignalConfig();
      if (!cfg.connectEnabled || !cfg.accountNumber) {
        return res.status(503).json({ message: "Signal connector linking is not configured" });
      }
      destination = cfg.accountNumber;
    } else {
      const cfg = getTwilioConfig();
      if (!cfg.connectEnabled || !cfg.fromNumber) {
        return res.status(503).json({ message: "SMS connector linking is not configured" });
      }
      destination = cfg.fromNumber;
    }

    const created = await dmStore.createConnectToken({
      userId: req.userId,
      provider,
    });
    if (!created) {
      return res.status(503).json({ message: "Database is not configured" });
    }

    const command = `connect ${created.token}`;
    res.setHeader("Cache-Control", "private, no-store");
    return res.status(201).json({
      provider,
      destination,
      command,
      expiresAt: created.expiresAt.toISOString(),
    });
  });

  // Telegram inbound webhook (1-click /start connect_<token> + optional DM onboarding).
  app.post(
    ["/api/webhooks/telegram/inbound", "/internal/webhooks/telegram/inbound"],
    async (req: Request, res: Response) => {
      const cfg = getTelegramConfig();
      if (!cfg.webhookSecret) {
        return res.status(503).json({ message: "Telegram webhook not configured" });
      }
      if (!verifyTelegramSecret(req.get("X-Telegram-Bot-Api-Secret-Token"), cfg.webhookSecret)) {
        return res.status(401).json({ message: "Invalid webhook secret" });
      }
      try {
        const result = await handleTelegramUpdate((req.body ?? {}) as TelegramUpdate);
        return res.status(200).json({ ok: true, ...result });
      } catch (e) {
        const msg = (e as Error).message ?? "";
        if (msg === "Interview busy") {
          return res.status(503).json({ message: "Busy, please retry" });
        }
        console.error("[dm:telegram] webhook processing failed");
        return res.status(500).json({ message: "Processing failed" });
      }
    },
  );

  // Signal bridge inbound webhook (optional DM onboarding).
  app.post(
    ["/api/webhooks/signal/inbound", "/internal/webhooks/signal/inbound"],
    async (req: Request, res: Response) => {
      const cfg = getSignalConfig();
      if (!cfg.webhookSecret) {
        return res.status(503).json({ message: "Signal webhook not configured" });
      }
      if (
        !verifySignalSignature(
          req.get("X-Signal-Signature"),
          cfg.webhookSecret,
          getRawBodyBuffer(req),
        )
      ) {
        return res.status(401).json({ message: "Invalid webhook signature" });
      }
      try {
        const result = await handleSignalWebhook((req.body ?? {}) as SignalWebhookPayload);
        return res.status(200).json({ ok: true, ...result });
      } catch (e) {
        const msg = (e as Error).message ?? "";
        if (msg === "Interview busy") {
          return res.status(503).json({ message: "Busy, please retry" });
        }
        console.error("[dm:signal] webhook processing failed");
        return res.status(500).json({ message: "Processing failed" });
      }
    },
  );

  // Twilio SMS inbound webhook (optional DM onboarding + STOP opt-out compliance).
  app.post(
    ["/api/webhooks/twilio/sms", "/internal/webhooks/twilio/sms"],
    async (req: Request, res: Response) => {
      const cfg = getTwilioConfig();
      if (!cfg.authToken || !cfg.appBaseUrl) {
        return res.status(503).json({ message: "Twilio webhook not configured" });
      }
      const params: TwilioWebhookParams =
        req.body && typeof req.body === "object" && !Array.isArray(req.body)
          ? (req.body as TwilioWebhookParams)
          : {};
      const canonicalUrl = getCanonicalTwilioUrl(req, cfg.appBaseUrl);
      if (
        !verifyTwilioSignature({
          headerSignature: req.get("X-Twilio-Signature"),
          authToken: cfg.authToken,
          url: canonicalUrl,
          params,
        })
      ) {
        return res.status(401).json({ message: "Invalid webhook signature" });
      }
      try {
        await handleTwilioSmsWebhook(params);
        res.setHeader("Content-Type", "text/xml; charset=utf-8");
        return res.status(200).send(EMPTY_TWIML_RESPONSE);
      } catch (e) {
        const msg = (e as Error).message ?? "";
        if (msg === "Interview busy") {
          return res.status(503).json({ message: "Busy, please retry" });
        }
        console.error("[dm:sms] webhook processing failed");
        return res.status(500).json({ message: "Processing failed" });
      }
    },
  );
}
