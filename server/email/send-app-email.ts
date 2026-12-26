import { getAgentMailClient, getAgentMailInboxId } from "./agentmail-client";
import { getEmailProvider, emailNotConfiguredReason, type EmailProviderId } from "./email-provider";
import { getOutboundFromEmail } from "./from-address";
import { oneLine } from "./html";
import { getResendClient } from "./resend-client";

export type SendAppEmailInput = {
  to: string;
  subject: string;
  html: string;
  text?: string;
  replyTo?: string | string[];
  headers?: Record<string, string>;
  /** Try once. After a second try, a refusal says nothing about whether the first one went out. */
  once?: boolean;
};

export type SendAppEmailResult =
  | { ok: true; provider: EmailProviderId; messageId: string }
  /** `neverSent` is only there when we know. Without it, the email may have gone out. */
  | { ok: false; provider: EmailProviderId | null; reason: string; neverSent?: true };

/**
 * Whether the mail service's answer means that it didn't take the email. A lost connection has no status, and
 * trouble on their side (500 and up), a timeout (408, 499) or a clash with another request (409) leaves it open.
 */
function refused(status: unknown): { neverSent?: true } {
  const sure = typeof status === "number" && status >= 400 && status < 500 && ![408, 409, 499].includes(status);
  return sure ? { neverSent: true } : {};
}

function normalizeReplyTo(replyTo: string | string[] | undefined): string[] | undefined {
  if (!replyTo) return undefined;
  return Array.isArray(replyTo) ? replyTo : [replyTo];
}

async function sendViaResend(input: SendAppEmailInput): Promise<SendAppEmailResult> {
  const resend = getResendClient();
  if (!resend) {
    return { ok: false, provider: "resend", reason: "RESEND_API_KEY not configured", neverSent: true };
  }

  const replyTo = normalizeReplyTo(input.replyTo);
  const { data, error } = await resend.emails.send({
    from: getOutboundFromEmail(),
    to: input.to,
    subject: input.subject,
    html: input.html,
    text: input.text,
    replyTo,
    headers: input.headers,
  });

  if (error) {
    return { ok: false, provider: "resend", reason: error.message, ...refused(error.statusCode) };
  }

  return { ok: true, provider: "resend", messageId: data?.id ?? "unknown" };
}

async function sendViaAgentMail(input: SendAppEmailInput): Promise<SendAppEmailResult> {
  const client = getAgentMailClient();
  const inboxId = getAgentMailInboxId();
  if (!client) {
    return { ok: false, provider: "agentmail", reason: "AGENTMAIL_API_KEY not configured", neverSent: true };
  }
  if (!inboxId) {
    return { ok: false, provider: "agentmail", reason: "AGENTMAIL_INBOX_ID not configured", neverSent: true };
  }

  try {
    const response = await client.inboxes.messages.send(inboxId, {
      to: input.to,
      subject: input.subject,
      html: input.html,
      text: input.text,
      replyTo: input.replyTo ?? inboxId,
      headers: input.headers,
    }, input.once ? { maxRetries: 0 } : undefined);
    return { ok: true, provider: "agentmail", messageId: response.messageId };
  } catch (e) {
    const err = e as { body?: { message?: string }; message?: string; statusCode?: number };
    const reason = err.body?.message ?? err.message ?? "agentmail_send_failed";
    return { ok: false, provider: "agentmail", reason, ...refused(err.statusCode) };
  }
}

export async function sendAppEmail(email: SendAppEmailInput): Promise<SendAppEmailResult> {
  const input = { ...email, subject: oneLine(email.subject) };
  const provider = getEmailProvider();
  if (!provider) {
    return { ok: false, provider: null, reason: emailNotConfiguredReason(), neverSent: true };
  }
  if (provider === "agentmail") return sendViaAgentMail(input);
  return sendViaResend(input);
}
