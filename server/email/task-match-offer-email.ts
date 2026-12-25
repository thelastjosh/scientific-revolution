import type { MatchmakingProposal, NetworkTask, User } from "@shared/schema";
import { emailEvents } from "@shared/schema";
import { sendAppEmail } from "./send-app-email";
import { escapeHtml, escapeLines } from "./html";
import { getEmailProvider } from "./email-provider";
import { appendCommunicationEvent } from "../network-communication-service";
import { getDb } from "../db";
import { resolveOrganizationIdForTask } from "../task-organization";

function appBaseUrl(): string {
  const base = process.env.APP_BASE_URL?.trim();
  if (base) return base.replace(/\/+$/, "");
  return "http://localhost:5000";
}

export function matchOfferUrls(token: string) {
  const base = `${appBaseUrl()}/match/offer/${token}`;
  return {
    offerPage: base,
    acceptPage: `${base}?action=accept`,
    declinePage: `${base}?action=decline`,
    acceptApi: `${appBaseUrl()}/api/matchmaking/offer/${token}/accept`,
    declineApi: `${appBaseUrl()}/api/matchmaking/offer/${token}/decline`,
  };
}

export function shouldSkipMatchOfferEmail(): boolean {
  if (process.env.MATCHMAKER_SKIP_EMAIL === "true") return true;
  if (process.env.NODE_ENV === "development" && !getEmailProvider()) {
    return true;
  }
  return false;
}

/**
 * What the matcher's notes mean to the person who gets the offer. The matcher writes for
 * the admin page, with scores. A note that isn't listed here stays out of the email.
 */
const REASONS_IN_PLAIN_WORDS = [
  { note: /^skill overlap score \d/, words: "It touches on skills or interests in your profile." },
  { note: /^same organization \(\+/, words: "It comes from an organization you belong to." },
];

function reasonsForCandidate(notes: string[]): string[] {
  return REASONS_IN_PLAIN_WORDS.filter(({ note }) => notes.some((n) => note.test(n))).map(
    ({ words }) => words,
  );
}

async function logEmailEvent(input: {
  userId?: string | null;
  emailType: string;
  recipient: string;
  subject: string;
  status: "sent" | "failed" | "skipped";
  errorMessage?: string | null;
  payload?: Record<string, unknown>;
}) {
  const db = getDb();
  if (!db) return;
  try {
    await db.insert(emailEvents).values({
      userId: input.userId ?? null,
      inviteToken: null,
      emailType: input.emailType,
      recipient: input.recipient,
      subject: input.subject,
      status: input.status,
      errorMessage: input.errorMessage ?? null,
      payload: input.payload ?? null,
    });
  } catch {
    /* ignore */
  }
}

export async function sendTaskMatchOfferEmail(input: {
  task: NetworkTask;
  proposal: MatchmakingProposal;
  candidate: User;
  reasons: string[];
  organizationDisplayName: string | null;
}): Promise<{ ok: true; skipped?: boolean } | { ok: false; reason: string }> {
  const { task, proposal, candidate, reasons, organizationDisplayName } = input;
  const to = candidate.email.trim();
  const subject = `[Match] ${task.title}`;
  const urls = matchOfferUrls(proposal.token);

  if (shouldSkipMatchOfferEmail()) {
    await logEmailEvent({
      userId: candidate.id,
      emailType: "task_match_offer",
      recipient: to,
      subject,
      status: "skipped",
      errorMessage: "MATCHMAKER_SKIP_EMAIL or dev without email provider",
      payload: { taskId: task.id, proposalId: proposal.id, ...urls },
    });
    return { ok: true, skipped: true };
  }

  if (!getEmailProvider()) {
    await logEmailEvent({
      userId: candidate.id,
      emailType: "task_match_offer",
      recipient: to,
      subject,
      status: "skipped",
      errorMessage: "EMAIL_PROVIDER not configured",
      payload: { taskId: task.id, proposalId: proposal.id },
    });
    return { ok: false, reason: "email_not_configured" };
  }

  const orgLine = organizationDisplayName
    ? `<p>Organization: <b>${escapeHtml(organizationDisplayName)}</b></p>`
    : "";

  const whyYou = reasonsForCandidate(reasons);
  const reasonsHtml =
    whyYou.length > 0
      ? `<ul>${whyYou.map((r) => `<li>${escapeHtml(r)}</li>`).join("")}</ul>`
      : "";

  const html = `
    <p>Hi ${escapeHtml(candidate.firstName)},</p>
    <p>We think you may be a good fit for this volunteer task:</p>
    <p><b>${escapeHtml(task.title)}</b></p>
    <p>${escapeLines(task.description)}</p>
    ${orgLine}
    ${reasonsHtml ? `<p>Why you:</p>${reasonsHtml}` : ""}
    <p>
      <a href="${escapeHtml(urls.acceptPage)}">Accept this task</a>
      &nbsp;|&nbsp;
      <a href="${escapeHtml(urls.declinePage)}">Decline</a>
    </p>
    <p style="font-size:12px;color:#666">Or review: <a href="${escapeHtml(urls.offerPage)}">${escapeHtml(urls.offerPage)}</a></p>
    <p style="font-size:12px;color:#666">This offer expires ${proposal.expiresAt.toISOString().slice(0, 10)}.</p>
  `;

  try {
    const sendResult = await sendAppEmail({ to, subject, html });
    if (!sendResult.ok) {
      await logEmailEvent({
        userId: candidate.id,
        emailType: "task_match_offer",
        recipient: to,
        subject,
        status: "failed",
        errorMessage: sendResult.reason,
        payload: { taskId: task.id, proposalId: proposal.id },
      });
      return { ok: false, reason: sendResult.reason };
    }

    const outboundId = sendResult.messageId;
    const provider = sendResult.provider;
    const orgId = await resolveOrganizationIdForTask(task);
    if (orgId) {
      await appendCommunicationEvent({
        organizationId: orgId,
        traceId: `match-offer-${proposal.id}`,
        dedupeKey: `${provider}:match_offer:${outboundId}`,
        direction: "outbound",
        channel: "email",
        threadKey: `match-offer:${proposal.id}`,
        taskId: task.id,
        actorExternalHandle: to,
        body: `Match offer: ${task.title}`,
        payload: { outboundId, provider, proposalId: proposal.id, ...urls },
      });
    }

    await logEmailEvent({
      userId: candidate.id,
      emailType: "task_match_offer",
      recipient: to,
      subject,
      status: "sent",
      payload: { taskId: task.id, proposalId: proposal.id, outboundId, provider },
    });
    return { ok: true };
  } catch (e) {
    const msg = (e as Error).message ?? "send_failed";
    await logEmailEvent({
      userId: candidate.id,
      emailType: "task_match_offer",
      recipient: to,
      subject,
      status: "failed",
      errorMessage: msg,
      payload: { taskId: task.id, proposalId: proposal.id },
    });
    return { ok: false, reason: msg };
  }
}
