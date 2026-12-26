import type { MatchmakingProposal, NetworkTask, User } from "@shared/schema";
import { sendAppEmail, type NeverSent, type SendAppEmailResult } from "./send-app-email";
import { escapeHtml, escapeLines, oneLine } from "./html";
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

const DAY = new Intl.DateTimeFormat("en-US", { dateStyle: "full", timeZone: "UTC" });
const TIME = new Intl.DateTimeFormat("en-GB", { timeStyle: "short", timeZone: "UTC" });

/**
 * We don't know where the person is, so this names the time zone. The page they answer on has it in their own time.
 * The seconds are left off, never rounded up, so an answer by this time is always in time.
 */
function answerUntil(expiresAt: Date): string {
  return `${DAY.format(expiresAt)} at ${TIME.format(expiresAt)} UTC (Coordinated Universal Time)`;
}

type OfferEmailInput = {
  task: NetworkTask;
  proposal: MatchmakingProposal;
  candidate: User;
  reasons: string[];
  organizationDisplayName: string | null;
};

/** The offer as a web page and as plain text. Both say the same, so change them together. */
function offerWords({ task, proposal, candidate, reasons, organizationDisplayName }: OfferEmailInput) {
  const urls = matchOfferUrls(proposal.token);
  const whyYou = reasonsForCandidate(reasons);
  // Only people with something in their profile are ever matched, so this is true for everyone who gets an offer.
  const whoWeAre =
    "This email is from Sourceful, a small, community-run place for people who want to help with public-interest work. You're getting it because there is a Sourceful profile with this email address.";
  const intro = "We think you may be a good fit for this volunteer task:";
  const sayYes = "Go to the page to say yes";
  const sayNo = "Go to the page to say no";
  const howToAnswer =
    "Opening a link doesn't answer for you: nothing is sent until you confirm on the page. Please answer there, because a reply to this email doesn't count as a yes or a no.";
  const until = `You can answer until ${answerUntil(proposal.expiresAt)}, as long as the task still needs someone. The page shows this in your local time.`;
  const noPressure = "It's fine to say no, or not to answer at all.";

  const html = `
    <p>Hi ${escapeHtml(candidate.firstName)},</p>
    <p>${whoWeAre}</p>
    <p>${intro}</p>
    <p style="overflow-wrap:anywhere"><b>${escapeHtml(task.title)}</b></p>
    <p>${escapeLines(task.description)}</p>
    ${organizationDisplayName ? `<p>Organization: <b>${escapeHtml(organizationDisplayName)}</b></p>` : ""}
    ${whyYou.length > 0 ? `<p>Why you:</p><ul>${whyYou.map((r) => `<li>${escapeHtml(r)}</li>`).join("")}</ul>` : ""}
    <p>
      <a href="${escapeHtml(urls.acceptPage)}">${sayYes}</a>
      &nbsp;|&nbsp;
      <a href="${escapeHtml(urls.declinePage)}">${sayNo}</a>
    </p>
    <p>${howToAnswer}</p>
    <p>${until}</p>
    <p>${noPressure}</p>
    <p style="font-size:12px;color:#666;overflow-wrap:anywhere">The page without an answer picked: <a href="${escapeHtml(urls.offerPage)}">${escapeHtml(urls.offerPage)}</a></p>
  `;
  const text = [
    `Hi ${oneLine(candidate.firstName)},`,
    whoWeAre,
    intro,
    oneLine(task.title),
    task.description.replace(/\r\n?/g, "\n"),
    ...(organizationDisplayName ? [`Organization: ${oneLine(organizationDisplayName)}`] : []),
    ...(whyYou.length > 0 ? [["Why you:", ...whyYou.map((r) => `- ${r}`)].join("\n")] : []),
    `${sayYes}: ${urls.acceptPage}\n${sayNo}: ${urls.declinePage}`,
    howToAnswer,
    until,
    noPressure,
    `The page without an answer picked: ${urls.offerPage}`,
  ].join("\n\n");
  return { html, text };
}

/** When this fails, `neverSent` says that the offer certainly didn't go out. Without it, someone may have it. */
export async function sendTaskMatchOfferEmail(
  input: OfferEmailInput,
): Promise<{ ok: true; skipped?: boolean } | { ok: false; reason: string; neverSent?: NeverSent }> {
  const { task, proposal, candidate, reasons, organizationDisplayName } = input;
  const to = candidate.email.trim();
  const subject = `Task offer from Sourceful: ${task.title}`;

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

  const { html, text } = offerWords({ task, proposal, candidate, reasons, organizationDisplayName });

  const logged = { userId: candidate.id, emailType: "task_match_offer", recipient: to, subject };
  const about = { taskId: task.id, proposalId: proposal.id };
  let sendResult: SendAppEmailResult;
  try {
    sendResult = await sendAppEmail({ to, subject, html, text, once: true });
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
