import { createHmac } from "node:crypto";
import { mayWrite } from "../../db";
import { upsertUserConnector } from "../../connectors/connector-service";
import { phoneAdapter } from "../../connectors/adapters/phone-adapter";
import { getTwilioConfig, isValidE164, safeEqualString } from "../config";
import { processInboundDm, type ProcessDmDeps } from "../core";
import { dmStore } from "../store";
import type { DmSendReply } from "../types";

const OPT_OUT_RE = /^(STOP|STOPALL|UNSUBSCRIBE|CANCEL|END|QUIT)[.!\s]*$/i;
const OPT_IN_RE = /^(START|YES|UNSTOP)[.!\s]*$/i;
const CONNECT_CODE_RE = /^connect\s+([a-f0-9]{32})$/i;

export const EMPTY_TWIML_RESPONSE =
  '<?xml version="1.0" encoding="UTF-8"?><Response></Response>';

export type TwilioWebhookParams = Record<string, string | string[] | undefined>;

/**
 * Compute Twilio's standard X-Twilio-Signature HMAC-SHA1 over the canonical
 * HTTPS webhook URL plus alphabetically sorted POST form parameters.
 */
export function computeTwilioSignature(
  authToken: string,
  url: string,
  params: TwilioWebhookParams,
): string {
  let payload = url;
  for (const key of Object.keys(params).sort()) {
    const val = params[key];
    if (typeof val === "string") {
      payload += key + val;
    } else if (Array.isArray(val)) {
      for (const item of [...val].sort()) {
        if (typeof item === "string") {
          payload += key + item;
        }
      }
    }
  }
  return createHmac("sha1", authToken).update(payload, "utf8").digest("base64");
}

export function verifyTwilioSignature(input: {
  headerSignature: string | undefined;
  authToken: string | null;
  url: string;
  params: TwilioWebhookParams;
}): boolean {
  if (!input.headerSignature || !input.authToken || !input.url.startsWith("https://")) {
    return false;
  }
  const expected = computeTwilioSignature(input.authToken, input.url, input.params);
  return safeEqualString(input.headerSignature.trim(), expected);
}

export function isSmsOptOutKeyword(text: string): boolean {
  return OPT_OUT_RE.test(text.trim());
}

export function isSmsOptInKeyword(text: string): boolean {
  return OPT_IN_RE.test(text.trim());
}

function firstString(value: string | string[] | undefined): string {
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value) && typeof value[0] === "string") return value[0].trim();
  return "";
}

export type TwilioSmsHandlerDeps = {
  dmDeps?: ProcessDmDeps;
  sendReply?: DmSendReply;
  linkUserPhone?: (input: {
    userId: string;
    phoneNumber: string;
    accountLabel: string;
  }) => Promise<{ ok: boolean; message?: string }>;
};

const defaultLinkUserPhone: NonNullable<TwilioSmsHandlerDeps["linkUserPhone"]> = async ({
  userId,
  phoneNumber,
  accountLabel,
}) =>
  upsertUserConnector({
    userId,
    provider: "phone",
    accountLabel,
    credential: { phoneNumber },
  });

export async function handleTwilioSmsWebhook(
  params: TwilioWebhookParams,
  deps: TwilioSmsHandlerDeps = {},
): Promise<{
  routed: boolean;
  connected?: boolean;
  optedOut?: boolean;
  optedIn?: boolean;
  interviewId?: string;
  handedOff?: boolean;
  sent?: boolean;
}> {
  if (!mayWrite()) return { routed: false };

  const cfg = getTwilioConfig();
  if (!cfg.outboundEnabled || !cfg.fromNumber) {
    return { routed: false };
  }

  const messageSid = firstString(params.MessageSid);
  const from = firstString(params.From);
  const body = firstString(params.Body);

  if (!messageSid || !isValidE164(from)) return { routed: false };

  // Never reply to our own Twilio number.
  if (from === cfg.fromNumber) {
    return { routed: false };
  }

  const store = deps.dmDeps?.store ?? dmStore;
  const sendReply: DmSendReply =
    deps.sendReply ??
    (({ chatId, text }) => phoneAdapter.sendText({ address: chatId, text }));

  // Honor opt-out keywords unconditionally before any connect or onboarding logic.
  if (isSmsOptOutKeyword(body)) {
    await store.recordOptOut({
      channel: "sms",
      externalEventId: messageSid,
      externalChatId: from,
      externalSenderId: from,
    });
    return { routed: true, optedOut: true };
  }

  if (isSmsOptInKeyword(body)) {
    await store.clearOptOut({
      channel: "sms",
      externalEventId: messageSid,
      externalChatId: from,
      externalSenderId: from,
    });
    return { routed: true, optedIn: true };
  }

  // Ownership verification for outbound Phone (SMS) connector: `connect <token>`.
  const connectMatch = CONNECT_CODE_RE.exec(body);
  if (connectMatch) {
    const claimedEventId = await store.claimStandaloneEvent({
      channel: "sms",
      externalEventId: messageSid,
      senderId: from,
      eventType: "connect",
    });
    if (!claimedEventId) return { routed: false };

    const consumed = await store.consumeConnectToken({
      rawToken: connectMatch[1].toLowerCase(),
      provider: "phone",
    });
    if (!consumed) {
      await sendReply({
        chatId: from,
        text: "That verification code has expired or was already used. Please generate a fresh code from your Sourceful dashboard.",
      }).catch(() => ({ ok: false }));
      await store.markEventStatus(claimedEventId, "ignored");
      return { routed: true, connected: false };
    }

    const linkFn = deps.linkUserPhone ?? defaultLinkUserPhone;
    const saved = await linkFn({
      userId: consumed.userId,
      phoneNumber: from,
      accountLabel: "My Phone",
    });
    if (!saved.ok) {
      await store.markEventStatus(claimedEventId, "failed");
      return { routed: true, connected: false };
    }

    const sent = await sendReply({
      chatId: from,
      text: "Your phone number is now verified and connected to Sourceful. Reply STOP anytime to opt out.",
    }).catch(() => ({ ok: false }));
    await store.markEventStatus(claimedEventId, sent.ok ? "sent" : "failed");
    return { routed: true, connected: true, sent: sent.ok };
  }

  // DM onboarding flow (gated behind SMS_ONBOARDING_ENABLED=true)
  if (!cfg.onboardingEnabled || !cfg.appBaseUrl) {
    return { routed: false };
  }

  if (!body) return { routed: false };

  return processInboundDm(
    {
      channel: "sms",
      externalEventId: messageSid,
      externalChatId: from,
      externalSenderId: from,
      text: body,
      plainTextOnly: true,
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
