import type { MatchmakingProposal, NetworkTask, User } from "@shared/schema";
import { sendAppEmail, type NeverSent, type SendAppEmailResult } from "./send-app-email";
import { escapeHtml, escapeLines } from "./html";
import { recordEmail } from "./email-record";
import { getEmailProvider } from "./email-provider";
import { appendCommunicationEvent } from "../network-communication-service";
import { logFailure } from "../errors";
import { reasonsForCandidate } from "../matchmaking/why-you";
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

/** When this fails, `neverSent` says that the offer certainly didn't go out. Without it, someone may have it. */
export async function sendTaskMatchOfferEmail(input: {
  task: NetworkTask;
  proposal: MatchmakingProposal;
  candidate: User;
  reasons: string[];
  organizationDisplayName: string | null;
}): Promise<{ ok: true; skipped?: boolean } | { ok: false; reason: string; neverSent?: NeverSent }> {
  const { task, proposal, candidate, reasons, organizationDisplayName } = input;
  const to = candidate.email.trim();
  const subject = `[Match] ${task.title}`;
  const urls = matchOfferUrls(proposal.token);

  if (shouldSkipMatchOfferEmail()) {
    await recordEmail({
      userId: candidate.id,
      emailType: "task_match_offer",
      recipient: to,
      subject,
      status: "skipped",
      errorMessage: "MATCHMAKER_SKIP_EMAIL or dev without email provider",
      payload: { taskId: task.id, proposalId: proposal.id },
    });
    return { ok: true, skipped: true };
  }

  if (!getEmailProvider()) {
    await recordEmail({
      userId: candidate.id,
      emailType: "task_match_offer",
      recipient: to,
      subject,
      status: "skipped",
      errorMessage: "EMAIL_PROVIDER not configured",
      payload: { taskId: task.id, proposalId: proposal.id },
    });
    return { ok: false, reason: "email_not_configured", neverSent: "our side" };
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

  const logged = { userId: candidate.id, emailType: "task_match_offer", recipient: to, subject };
  const about = { taskId: task.id, proposalId: proposal.id };
  let sendResult: SendAppEmailResult;
  try {
    sendResult = await sendAppEmail({ to, subject, html, once: true });
  } catch (e) {
    sendResult = { ok: false, provider: null, reason: (e as Error).message ?? "send_failed" };
  }
  if (!sendResult.ok) {
    const { reason, neverSent } = sendResult;
    await recordEmail({ ...logged, status: "failed", errorMessage: reason, payload: about });
    return { ok: false, reason, ...(neverSent && { neverSent }) };
  }

  // It went out, whatever fails from here on.
  const { provider, messageId: outboundId } = sendResult;
  try {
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
        payload: { outboundId, provider, proposalId: proposal.id },
      });
    }
  } catch (e) {
    logFailure("match-offer/email-log", e);
  }
  await recordEmail({ ...logged, status: "sent", payload: { ...about, outboundId, provider } });
  return { ok: true };
}
