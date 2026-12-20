import type { OnboardingInvite } from "@shared/schema";
import type { ChatTurn } from "../onboarding-chat";

export type DmChannel = "telegram" | "signal" | "sms";
export type DmConnectProvider = "telegram" | "signal" | "phone";

export type DmAttachment = {
  filename: string;
  mimeType?: string;
  size?: number;
  download: () => Promise<Buffer | null>;
};

export type InboundDmMessage = {
  channel: DmChannel;
  externalEventId: string;
  externalChatId: string;
  externalSenderId: string;
  text: string;
  attachment?: DmAttachment | null;
  /** Strip Markdown formatting and preserve handoff link within SMS length limits. */
  plainTextOnly?: boolean;
  /**
   * True when the webhook provider retries on HTTP 503 (Telegram).
   * False for providers that drop non-200 deliveries (Twilio SMS, Signal bridges),
   * in which case mid-turn messages are coalesced into the open turn instead of returning 503.
   */
  allowBusyRetry?: boolean;
};

export type DmSendReply = (input: {
  chatId: string;
  text: string;
}) => Promise<{ ok: boolean; externalId?: string; reason?: string }>;

export type ClaimedDmTurn = {
  id: string;
  eventId: string;
  invite: OnboardingInvite | null;
  messages: ChatTurn[];
  userMessageIndex: number;
  turnCount: number;
  cvExcerpt: string | null;
};

export type DmStore = {
  claimTurn(input: {
    channel: DmChannel;
    externalEventId: string;
    externalChatId: string;
    externalSenderId: string;
    content: string;
    defaultInviteToken: string | null;
    maxTurns: number;
    allowBusyRetry: boolean;
  }): Promise<ClaimedDmTurn | null>;
  finishTurn(input: {
    id: string;
    userMessageIndex: number;
    updatedUserContent?: string;
    assistantReply: string | null;
    cvExcerpt?: string | null;
    resumeTokenHash: string | null;
    completed: boolean;
  }): Promise<boolean>;
  markEventStatus(eventId: string, status: "sent" | "failed" | "ignored"): Promise<void>;
  claimStandaloneEvent(input: {
    channel: DmChannel;
    externalEventId: string;
    senderId: string;
    eventType: "connect" | "opt_out";
  }): Promise<string | null>;
  recordOptOut(input: {
    channel: DmChannel;
    externalEventId: string;
    externalChatId: string;
    externalSenderId: string;
  }): Promise<boolean>;
  clearOptOut(input: {
    channel: DmChannel;
    externalEventId: string;
    externalChatId: string;
    externalSenderId: string;
  }): Promise<boolean>;
  createConnectToken(input: {
    userId: string;
    provider: DmConnectProvider;
  }): Promise<{ token: string; expiresAt: Date } | null>;
  consumeConnectToken(input: {
    rawToken: string;
    provider: DmConnectProvider;
  }): Promise<{ userId: string } | null>;
};
