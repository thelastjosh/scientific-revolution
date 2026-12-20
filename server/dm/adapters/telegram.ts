import { mayWrite } from "../../db";
import { upsertUserConnector } from "../../connectors/connector-service";
import { telegramAdapter } from "../../connectors/adapters/telegram-adapter";
import {
  downloadSafeAttachment,
  isSupportedCvFilename,
  MAX_DM_ATTACHMENT_BYTES,
} from "../attachment";
import { getTelegramConfig, safeEqualString } from "../config";
import { processInboundDm, type ProcessDmDeps } from "../core";
import { dmStore } from "../store";
import type { DmAttachment, DmSendReply } from "../types";

const TELEGRAM_API_ORIGIN = "https://api.telegram.org";
const TELEGRAM_FILE_PATH_RE = /^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*$/;
const CONNECT_CMD_RE = /^\/start(?:@[A-Za-z0-9_]+)?\s+connect_(\S+)$/i;
const BARE_START_CMD_RE = /^\/start(?:@[A-Za-z0-9_]+)?$/i;

export type TelegramUpdate = {
  update_id?: number;
  message?: {
    message_id?: number;
    from?: {
      id?: number;
      is_bot?: boolean;
      username?: string;
      first_name?: string;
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
      mime_type?: string;
      file_size?: number;
    };
  };
};

export function verifyTelegramSecret(
  headerToken: string | undefined,
  expectedSecret: string | null,
): boolean {
  if (!headerToken || !expectedSecret) return false;
  return safeEqualString(headerToken, expectedSecret);
}

export async function downloadTelegramDocument(
  botToken: string,
  fileId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Buffer | null> {
  if (!botToken || !fileId) return null;

  try {
    const metaUrl = `${TELEGRAM_API_ORIGIN}/bot${botToken}/getFile?file_id=${encodeURIComponent(fileId)}`;
    const metaRes = await fetchImpl(metaUrl, {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(5000),
    });
    if (metaRes.status >= 300 && metaRes.status < 400) return null;
    if (!metaRes.ok) return null;

    const meta = (await metaRes.json().catch(() => ({}))) as {
      ok?: boolean;
      result?: { file_path?: string; file_size?: number };
    };
    const filePath = meta.result?.file_path?.trim() ?? "";
    if (
      !meta.ok ||
      !filePath ||
      !TELEGRAM_FILE_PATH_RE.test(filePath) ||
      filePath.split("/").some((seg) => seg === "." || seg === "..")
    ) {
      return null;
    }
    if (
      typeof meta.result?.file_size === "number" &&
      meta.result.file_size > MAX_DM_ATTACHMENT_BYTES
    ) {
      return null;
    }

    const downloadUrl = `${TELEGRAM_API_ORIGIN}/file/bot${botToken}/${filePath}`;
    return downloadSafeAttachment(
      {
        url: downloadUrl,
        allowedOrigins: [TELEGRAM_API_ORIGIN],
        maxBytes: MAX_DM_ATTACHMENT_BYTES,
        timeoutMs: 5000,
      },
      fetchImpl,
    );
  } catch {
    return null;
  }
}

export type TelegramHandlerDeps = {
  dmDeps?: ProcessDmDeps;
  sendReply?: DmSendReply;
  fetchImpl?: typeof fetch;
  linkUserTelegram?: (input: {
    userId: string;
    chatId: string;
    accountLabel: string;
  }) => Promise<{ ok: boolean; message?: string }>;
};

const defaultLinkUserTelegram: NonNullable<TelegramHandlerDeps["linkUserTelegram"]> =
  async ({ userId, chatId, accountLabel }) =>
    upsertUserConnector({
      userId,
      provider: "telegram",
      accountLabel,
      credential: { chatId },
    });

export async function handleTelegramUpdate(
  update: TelegramUpdate,
  deps: TelegramHandlerDeps = {},
): Promise<{
  routed: boolean;
  connected?: boolean;
  interviewId?: string;
  handedOff?: boolean;
  sent?: boolean;
}> {
  if (!mayWrite()) return { routed: false };

  const cfg = getTelegramConfig();
  const message = update?.message;
  if (
    typeof update?.update_id !== "number" ||
    !Number.isInteger(update.update_id) ||
    !message?.chat ||
    !message.from
  ) {
    return { routed: false };
  }

  // Private chats only; never reply to bots to prevent loops.
  if (message.chat.type !== "private" || message.from.is_bot === true) {
    return { routed: false };
  }
  if (typeof message.chat.id !== "number" || typeof message.from.id !== "number") {
    return { routed: false };
  }

  const chatId = String(message.chat.id);
  const senderId = String(message.from.id);
  const eventId = String(update.update_id);
  const rawText = (message.text ?? message.caption ?? "").trim();

  const sendReply: DmSendReply =
    deps.sendReply ??
    (({ chatId: target, text }) => telegramAdapter.sendText({ address: target, text }));
  const store = deps.dmDeps?.store ?? dmStore;

  // 1-click Telegram connect flow: `/start connect_<token>`
  const connectMatch = CONNECT_CMD_RE.exec(rawText);
  if (connectMatch) {
    if (!cfg.botToken) return { routed: false };

    const claimedEventId = await store.claimStandaloneEvent({
      channel: "telegram",
      externalEventId: eventId,
      senderId,
      eventType: "connect",
    });
    if (!claimedEventId) return { routed: false };

    const rawToken = connectMatch[1].toLowerCase();
    const consumed = await store.consumeConnectToken({
      rawToken,
      provider: "telegram",
    });
    if (!consumed) {
      await sendReply({
        chatId,
        text: "That Telegram connection link has expired or was already used. Please generate a fresh link from your Sourceful dashboard.",
      }).catch(() => ({ ok: false }));
      await store.markEventStatus(claimedEventId, "ignored");
      return { routed: true, connected: false };
    }

    const accountLabel = message.from.username
      ? `@${message.from.username}`
      : message.from.first_name?.trim() || "Telegram";
    const linkFn = deps.linkUserTelegram ?? defaultLinkUserTelegram;
    const saved = await linkFn({ userId: consumed.userId, chatId, accountLabel });
    if (!saved.ok) {
      await store.markEventStatus(claimedEventId, "failed");
      return { routed: true, connected: false };
    }

    const sent = await sendReply({
      chatId,
      text: "Your Telegram is now connected to Sourceful. You'll receive task handoffs here.",
    }).catch(() => ({ ok: false }));
    await store.markEventStatus(claimedEventId, sent.ok ? "sent" : "failed");
    return { routed: true, connected: true, sent: sent.ok };
  }

  // DM onboarding flow (gated behind TELEGRAM_ONBOARDING_ENABLED=true)
  if (!cfg.onboardingEnabled || !cfg.appBaseUrl || !cfg.botToken) {
    return { routed: false };
  }

  let text = rawText;
  if (BARE_START_CMD_RE.test(text)) {
    text = "Hi, I'd like to start my Sourceful interview.";
  } else if (text.startsWith("/")) {
    // Ignore unrecognized slash commands unless accompanied by a CV upload.
    text = "";
  }

  let attachment: DmAttachment | null = null;
  const doc = message.document;
  if (
    doc?.file_id &&
    isSupportedCvFilename(doc.file_name) &&
    (doc.file_size == null || (doc.file_size > 0 && doc.file_size <= MAX_DM_ATTACHMENT_BYTES))
  ) {
    const botToken = cfg.botToken;
    const fileId = doc.file_id;
    const filename = doc.file_name!.trim();
    attachment = {
      filename,
      mimeType: doc.mime_type,
      size: doc.file_size,
      download: () => downloadTelegramDocument(botToken, fileId, deps.fetchImpl),
    };
  }

  return processInboundDm(
    {
      channel: "telegram",
      externalEventId: eventId,
      externalChatId: chatId,
      externalSenderId: senderId,
      text,
      attachment,
      allowBusyRetry: true,
    },
    {
      appBaseUrl: cfg.appBaseUrl,
      defaultInviteToken: cfg.defaultInviteToken,
      maxTurns: cfg.maxTurns,
      sendReply,
    },
    deps.dmDeps,
  );
}
