import { randomBytes } from "node:crypto";
import { mayWrite } from "../db";
import { advanceInterview } from "../onboarding-chat";
import { extractCvText } from "../onboarding-cv-service";
import { sha256Hex } from "./config";
import { dmStore } from "./store";
import type { DmSendReply, DmStore, InboundDmMessage } from "./types";

const MAX_INBOUND_CHARS = 8000;
const MAX_SMS_CHARS = 1500;
const HANDOFF_LINE = "Finish on Sourceful within seven days";
const OUTAGE_REPLY =
  "Thanks for writing. We saved your note, but the interviewer is unavailable right now.";

export function toPlainTextForSms(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, "$1 ($2)")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/\*([^*\n]+)\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function fitWithinLimit(reply: string, suffix: string, maxChars: number): string {
  const budget = maxChars - suffix.length;
  if (budget <= 0) return suffix.trim().slice(0, maxChars);
  if (reply.length <= budget) return reply + suffix;
  const trimmed = reply.slice(0, Math.max(0, budget - 1)).trimEnd();
  return trimmed + "…" + suffix;
}

export type ProcessDmOptions = {
  appBaseUrl: string;
  defaultInviteToken: string | null;
  maxTurns: number;
  sendReply: DmSendReply;
};

export type ProcessDmDeps = {
  store: DmStore;
  advance: typeof advanceInterview;
  extractCv: typeof extractCvText;
};

const defaultDeps: ProcessDmDeps = {
  store: dmStore,
  advance: advanceInterview,
  extractCv: extractCvText,
};

export async function processInboundDm(
  input: InboundDmMessage,
  options: ProcessDmOptions,
  deps: ProcessDmDeps = defaultDeps,
): Promise<{
  routed: boolean;
  interviewId?: string;
  handedOff?: boolean;
  sent?: boolean;
}> {
  if (!mayWrite()) return { routed: false };

  const text = input.text.trim().slice(0, MAX_INBOUND_CHARS);
  if (!text && !input.attachment) return { routed: false };
  const content = text || "I attached my CV.";

  const turn = await deps.store.claimTurn({
    channel: input.channel,
    externalEventId: input.externalEventId,
    externalChatId: input.externalChatId,
    externalSenderId: input.externalSenderId,
    content,
    defaultInviteToken: options.defaultInviteToken,
    maxTurns: options.maxTurns,
    allowBusyRetry: input.allowBusyRetry ?? true,
  });

  if (!turn) return { routed: false };

  let cvExcerpt: string | null | undefined;
  let updatedUserContent: string | undefined;
  if (input.attachment && !turn.cvExcerpt) {
    try {
      const buffer = await input.attachment.download();
      if (buffer && buffer.length > 0) {
        const extracted = await deps.extractCv({
          filename: input.attachment.filename,
          mimeType: input.attachment.mimeType ?? "",
          contentBase64: buffer.toString("base64"),
        });
        cvExcerpt = extracted.summary;
        updatedUserContent =
          turn.messages[turn.userMessageIndex].content +
          "\n\nCV excerpt:\n" +
          extracted.summary;
      } else {
        updatedUserContent =
          turn.messages[turn.userMessageIndex].content + "\n\n[CV unreadable]";
      }
    } catch {
      updatedUserContent =
        turn.messages[turn.userMessageIndex].content + "\n\n[CV unreadable]";
    }
    if (updatedUserContent) {
      turn.messages[turn.userMessageIndex] = {
        role: "user",
        content: updatedUserContent,
      };
    }
  }

  const atLimit = turn.turnCount >= options.maxTurns;
  let reply: string;
  let ready: boolean;
  let isOutage = false;
  try {
    ({ reply, ready } = await deps.advance(turn.invite, turn.messages));
  } catch {
    reply = OUTAGE_REPLY;
    ready = true;
    isOutage = true;
  }

  if (input.plainTextOnly) {
    reply = toPlainTextForSms(reply);
  }

  const shouldHandoff = ready || atLimit;
  const resumeToken = shouldHandoff ? randomBytes(32).toString("hex") : null;
  const resumeTokenHash = resumeToken ? sha256Hex(resumeToken) : null;

  const saved = await deps.store.finishTurn({
    id: turn.id,
    userMessageIndex: turn.userMessageIndex,
    updatedUserContent,
    // Omit outage apology from saved transcript so web resume only shows real conversation turns.
    assistantReply: isOutage ? null : reply,
    cvExcerpt,
    resumeTokenHash,
    completed: shouldHandoff,
  });

  if (!saved) {
    await deps.store.markEventStatus(turn.eventId, "ignored");
    return { routed: false };
  }

  const query = turn.invite
    ? "?invite=" + encodeURIComponent(turn.invite.token)
    : "";
  const link = resumeToken
    ? `${options.appBaseUrl}/${query}#resume=${resumeToken}`
    : null;
  const suffix = link ? `\n\n${HANDOFF_LINE}: ${link}` : "";
  const body = input.plainTextOnly
    ? fitWithinLimit(reply, suffix, MAX_SMS_CHARS)
    : reply + suffix;

  const sent = await options
    .sendReply({ chatId: input.externalChatId, text: body })
    .catch(() => ({ ok: false, reason: "send_threw" }));

  await deps.store.markEventStatus(turn.eventId, sent.ok ? "sent" : "failed");
  if (!sent.ok) {
    console.warn(`[dm:${input.channel}] reply delivery failed`);
  }

  return {
    routed: true,
    interviewId: turn.id,
    handedOff: Boolean(resumeToken),
    sent: sent.ok,
  };
}
