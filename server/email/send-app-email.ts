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
  /** Try once. Otherwise AgentMail gets up to three tries when it's busy or in trouble. */
  once?: boolean;
};

/**
 * Why an email certainly didn't go out. "our side" is trouble that would have stopped any email: no setup, a wrong
 * key, or too many emails for now. Otherwise it may be about this email or its address.
 */
export type NeverSent = "refused" | "our side";

export type SendAppEmailResult =
  | { ok: true; provider: EmailProviderId; messageId: string }
  /** `neverSent` is only there when we know. Without it, the email may have gone out. */
  | { ok: false; provider: EmailProviderId | null; reason: string; neverSent?: NeverSent };

/**
 * Whether the mail service's answer means that it didn't take the email. A lost connection has no status, and
 * trouble on their side (500 and up), a timeout (408, 499) or a clash with another request (409) leaves it open.
 */
function refused(status: unknown, name?: string): { neverSent?: NeverSent } {
  const sure = typeof status === "number" && status >= 400 && status < 500 && ![408, 409, 499].includes(status);
  if (!sure) return {};
  const ourSide = status === 401 || status === 429 || name === "invalid_api_key" || name === "restricted_api_key";
  return { neverSent: ourSide ? "our side" : "refused" };
}

function normalizeReplyTo(replyTo: string | string[] | undefined): string[] | undefined {
  if (!replyTo) return undefined;
  return Array.isArray(replyTo) ? replyTo : [replyTo];
}

async function sendViaResend(input: SendAppEmailInput): Promise<SendAppEmailResult> {
  const resend = getResendClient();
  if (!resend) {
    return { ok: false, provider: "resend", reason: "RESEND_API_KEY not configured", neverSent: "our side" };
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
    return { ok: false, provider: "resend", reason: error.message, ...refused(error.statusCode, error.name) };
  }

  return { ok: true, provider: "resend", messageId: data?.id ?? "unknown" };
}

async function sendViaAgentMail(input: SendAppEmailInput): Promise<SendAppEmailResult> {
  const client = getAgentMailClient();
  const inboxId = getAgentMailInboxId();
  if (!client) {
    return { ok: false, provider: "agentmail", reason: "AGENTMAIL_API_KEY not configured", neverSent: "our side" };
  }
  if (!inboxId) {
    return { ok: false, provider: "agentmail", reason: "AGENTMAIL_INBOX_ID not configured", neverSent: "our side" };
  }

  // We try again ourselves, because their client doesn't say what the earlier tries came to. A refusal
  // means nothing went out only when every try was refused.
  let allRefused = true;
  for (let tryNumber = 1; ; tryNumber++) {
    try {
      const response = await client.inboxes.messages.send(inboxId, {
        to: input.to,
        subject: input.subject,
        html: input.html,
        text: input.text,
        replyTo: input.replyTo ?? inboxId,
        headers: input.headers,
      }, { maxRetries: 0 });
      return { ok: true, provider: "agentmail", messageId: response.messageId };
    } catch (e) {
      const err = e as { body?: { message?: string }; message?: string; statusCode?: number };
      const status = err.statusCode ?? 0;
      const refusal = refused(err.statusCode);
      allRefused &&= !!refusal.neverSent;
      if (!input.once && tryNumber < 3 && (status === 408 || status === 429 || status >= 500)) {
        await new Promise((resolve) => setTimeout(resolve, tryNumber * 1000));
        continue;
      }
      const reason = err.body?.message ?? err.message ?? "agentmail_send_failed";
      return { ok: false, provider: "agentmail", reason, ...(allRefused && refusal) };
    }
  }
}

export async function sendAppEmail(email: SendAppEmailInput): Promise<SendAppEmailResult> {
  const input = { ...email, subject: oneLine(email.subject) };
  const provider = getEmailProvider();
  if (!provider) {
    return { ok: false, provider: null, reason: emailNotConfiguredReason(), neverSent: "our side" };
  }
  if (provider === "agentmail") return sendViaAgentMail(input);
  return sendViaResend(input);
}
