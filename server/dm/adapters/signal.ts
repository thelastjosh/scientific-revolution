import { createHmac } from "node:crypto";
import { mayWrite } from "../../db";
import { upsertUserConnector } from "../../connectors/connector-service";
import { signalAdapter } from "../../connectors/adapters/signal-adapter";
import {
  getSignalConfig,
  isValidE164,
  isValidSignalRecipient,
  safeEqualString,
} from "../config";
import { processInboundDm, type ProcessDmDeps } from "../core";
import { dmStore } from "../store";
import type { DmSendReply } from "../types";

const CONNECT_CODE_RE = /^connect\s+([a-f0-9]{32})$/i;

export type SignalWebhookPayload = {
  account?: string;
  envelope?: {
    source?: string;
    sourceNumber?: string;
    sourceUuid?: string;
    timestamp?: number;
    syncMessage?: unknown;
    dataMessage?: {
      timestamp?: number;
      message?: string | null;
      groupInfo?: unknown;
      groupV2?: unknown;
    };
  };
};

export function computeSignalSignature(secret: string, rawBody: Buffer): string {
  return createHmac("sha256", secret).update(rawBody).digest("hex");
}

export function verifySignalSignature(
  headerSignature: string | undefined,
  secret: string | null,
  rawBody: Buffer | undefined,
): boolean {
  if (!headerSignature || !secret || !rawBody || !Buffer.isBuffer(rawBody)) {
    return false;
  }
  const normalized = headerSignature.trim().replace(/^sha256=/i, "").toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(normalized)) return false;
  const expected = computeSignalSignature(secret, rawBody);
  return safeEqualString(normalized, expected);
}

export type SignalHandlerDeps = {
  dmDeps?: ProcessDmDeps;
  sendReply?: DmSendReply;
  linkUserSignal?: (input: {
    userId: string;
    phoneNumber: string;
    accountLabel: string;
  }) => Promise<{ ok: boolean; message?: string }>;
};

const defaultLinkUserSignal: NonNullable<SignalHandlerDeps["linkUserSignal"]> = async ({
  userId,
  phoneNumber,
  accountLabel,
}) =>
  upsertUserConnector({
    userId,
    provider: "signal",
    accountLabel,
    credential: { phoneNumber },
  });

export async function handleSignalWebhook(
  payload: SignalWebhookPayload,
  deps: SignalHandlerDeps = {},
): Promise<{
  routed: boolean;
  connected?: boolean;
  interviewId?: string;
  handedOff?: boolean;
  sent?: boolean;
}> {
  if (!mayWrite()) return { routed: false };

  const cfg = getSignalConfig();
  if (!cfg.outboundEnabled || !cfg.accountNumber) {
    return { routed: false };
  }

  const envelope = payload?.envelope;
  if (!envelope || envelope.syncMessage) {
    return { routed: false };
  }

  const dataMessage = envelope.dataMessage;
  if (!dataMessage) return { routed: false };

  // Direct 1:1 messages only; ignore group messages.
  if (dataMessage.groupInfo || dataMessage.groupV2) {
    return { routed: false };
  }

  const source = (
    envelope.sourceNumber ??
    envelope.source ??
    envelope.sourceUuid ??
    ""
  ).trim();
  if (!isValidSignalRecipient(source)) return { routed: false };

  // Ignore our own account number to prevent self-reply loops.
  if (source === cfg.accountNumber) {
    return { routed: false };
  }

  const timestamp = dataMessage.timestamp ?? envelope.timestamp;
  if (typeof timestamp !== "number" || !Number.isInteger(timestamp) || timestamp <= 0) {
    return { routed: false };
  }

  const text = typeof dataMessage.message === "string" ? dataMessage.message.trim() : "";
  if (!text) return { routed: false };

  const eventId = `${source}:${timestamp}`;
  const sendReply: DmSendReply =
    deps.sendReply ??
    (({ chatId, text: body }) => signalAdapter.sendText({ address: chatId, text: body }));
  const store = deps.dmDeps?.store ?? dmStore;

  // Ownership verification for outbound Signal connector: `connect <token>`.
  const connectMatch = CONNECT_CODE_RE.exec(text);
  if (connectMatch) {
    const claimedEventId = await store.claimStandaloneEvent({
      channel: "signal",
      externalEventId: eventId,
      senderId: source,
      eventType: "connect",
    });
    if (!claimedEventId) return { routed: false };

    if (!isValidE164(source)) {
      await sendReply({
        chatId: source,
        text: "To link Signal for task handoffs, please share your phone number with this account in Signal settings and try again.",
      }).catch(() => ({ ok: false }));
      await store.markEventStatus(claimedEventId, "ignored");
      return { routed: true, connected: false };
    }

    const consumed = await store.consumeConnectToken({
      rawToken: connectMatch[1].toLowerCase(),
      provider: "signal",
    });
    if (!consumed) {
      await sendReply({
        chatId: source,
        text: "That Signal verification code has expired or was already used. Please generate a fresh code from your Sourceful dashboard.",
      }).catch(() => ({ ok: false }));
      await store.markEventStatus(claimedEventId, "ignored");
      return { routed: true, connected: false };
    }

    const linkFn = deps.linkUserSignal ?? defaultLinkUserSignal;
    const saved = await linkFn({
      userId: consumed.userId,
      phoneNumber: source,
      accountLabel: "My Signal",
    });
    if (!saved.ok) {
      await store.markEventStatus(claimedEventId, "failed");
      return { routed: true, connected: false };
    }

    const sent = await sendReply({
      chatId: source,
      text: "Your Signal number is now verified and connected to Sourceful.",
    }).catch(() => ({ ok: false }));
    await store.markEventStatus(claimedEventId, sent.ok ? "sent" : "failed");
    return { routed: true, connected: true, sent: sent.ok };
  }

  // DM onboarding flow (gated behind SIGNAL_ONBOARDING_ENABLED=true)
  if (!cfg.onboardingEnabled || !cfg.appBaseUrl) {
    return { routed: false };
  }

  return processInboundDm(
    {
      channel: "signal",
      externalEventId: eventId,
      externalChatId: source,
      externalSenderId: source,
      text,
      allowBusyRetry: false,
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
