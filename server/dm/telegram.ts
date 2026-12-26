import { timingSafeEqual } from "node:crypto";
import type { Express } from "express";
import { telegramAdapter } from "../connectors/adapters/telegram-adapter";
import { mayWrite } from "../db";
import { downloadTelegramDocument, MAX_DM_ATTACHMENT_BYTES } from "./attachment";
import { connectTelegram, createConnectToken, isTelegramConnected } from "./connect";
import { processInboundDm } from "./core";
import { claimNotice, markDelivery } from "./store";

const CONNECT_CMD_RE = /^\/start(?:@[A-Za-z0-9_]+)?\s+connect_(\S+)$/i;
const BARE_START_CMD_RE = /^\/start(?:@[A-Za-z0-9_]+)?$/i;

type TelegramUpdate = {
  update_id?: number;
  message?: {
    from?: {
      id?: number;
      is_bot?: boolean;
      username?: string;
    };
    chat?: {
      id?: number;
      type?: string;
    };
    text?: string;
    caption?: string;
    document?: {
      file_id?: string;
      file_name?: string;
      file_size?: number;
    };
  };
};

function webhookSecret() {
  const value = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
  return value && /^[A-Za-z0-9_-]{32,256}$/.test(value) ? value : undefined;
}

export function registerTelegramRoutes(app: Express) {
  app.post("/api/connectors/telegram/connect-link", async (req, res) => {
    if (!req.userId) return res.status(401).json({ message: "Please sign in first." });
    if (!mayWrite()) return res.status(403).json({ message: "Telegram linking is off on previews." });
    const secret = webhookSecret();
    const username = process.env.TELEGRAM_BOT_USERNAME?.trim().replace(/^@/, "") ?? "";
    if (!secret || !telegramAdapter.isPlatformConfigured() || !/^[A-Za-z0-9_]{3,64}$/.test(username)) {
      return res.status(503).json({ message: "Telegram linking isn’t set up here yet." });
    }
    const link = await createConnectToken(req.userId, secret);
    if (!link) return res.sendStatus(403);
    res.setHeader("Cache-Control", "private, no-store");
    res.status(201).json({
      url: `https://t.me/${username}?start=connect_${link.token}`,
      expiresAt: link.expiresAt.toISOString(),
    });
  });

  // Only Telegram calls this route. Browser sign-up still goes through the human check.
  app.post("/api/webhooks/telegram/inbound", async (req, res) => {
    const secret = webhookSecret();
    const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
    if (!secret || !botToken) return res.sendStatus(503);
    const supplied = Buffer.from(req.get("X-Telegram-Bot-Api-Secret-Token") ?? "");
    const expected = Buffer.from(secret);
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      return res.sendStatus(401);
    }
    if (mayWrite()) await handleTelegramUpdate(req.body, secret, botToken);
    res.json({ ok: true });
  });
}

async function handleTelegramUpdate(update: TelegramUpdate, secret: string, botToken: string) {
  const message = update?.message;
  if (!Number.isSafeInteger(update?.update_id) || message?.chat?.type !== "private" ||
      !message.from || message.from.is_bot || !Number.isSafeInteger(message.chat.id) ||
      message.chat.id !== message.from.id) return;

  const chatId = String(message.chat.id);
  const eventId = String(update.update_id);
  const send = (text: string) => telegramAdapter.sendText({ address: chatId, text });
  const rawText = (message.text ?? message.caption ?? "").trim();
  const connect = message.text && CONNECT_CMD_RE.exec(rawText);
  if (connect) {
    const label = message.from.username ? "@" + message.from.username : "Telegram";
    const saved = await connectTelegram(connect[1], secret, eventId, chatId, label);
    if (saved === undefined) return;
    await send(saved
      ? "Telegram is connected to Sourceful. You’ll get task handoffs here."
      : "That link has expired or was already used. Please open Connectors in Sourceful for a new one.");
    return;
  }

  const appBaseUrl = process.env.APP_BASE_URL?.trim().replace(/\/+$/, "") ?? "";
  if (process.env.TELEGRAM_ONBOARDING_ENABLED?.trim() !== "true" ||
      !/^https:\/\/[\w.-]+(:\d+)?$/.test(appBaseUrl)) return;

  const doc = message.document;
  if (!rawText && !doc) return;
  async function notifyOnce(kind: "member_reply" | "unsupported_cv", text: string) {
    const event = await claimNotice(chatId, eventId, kind);
    if (event) await markDelivery(event, (await send(text)).ok);
  }

  if (await isTelegramConnected(chatId)) {
    return notifyOnce("member_reply",
      `Replies here won’t reach your task contact. Please follow up on your Sourceful dashboard at ${appBaseUrl}/dashboard`);
  }

  const filename = doc?.file_name?.trim() ?? "";
  const fileId = doc?.file_id;
  if (doc && (!fileId || !/\.(pdf|docx)$/i.test(filename) ||
      (doc.file_size != null && (doc.file_size <= 0 || doc.file_size > MAX_DM_ATTACHMENT_BYTES)))) {
    return notifyOnce("unsupported_cv", "Please send your CV as a PDF or DOCX up to 4 MiB, or share the highlights in a message.");
  }
  const text = BARE_START_CMD_RE.test(rawText) ? "Hi, I'd like to start my Sourceful interview." : rawText;
  if (!doc && text.startsWith("/")) return;
  await processInboundDm({
    channel: "telegram", chatId, eventId, send, appBaseUrl,
    attachment: fileId ? { filename, download: () => downloadTelegramDocument(botToken, fileId) } : undefined,
    content: text.slice(0, 8000) || "I attached my CV.",
    defaultInviteToken: process.env.TELEGRAM_ONBOARDING_DEFAULT_INVITE_TOKEN?.trim() || null,
  });
}
