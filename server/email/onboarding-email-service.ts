import { emailEvents } from "@shared/schema";
import { inviteReplyTo } from "./interview-store";
import { getDb, mayWrite } from "../db";
import { escapeHtml, oneLine } from "./html";
import { sendAppEmail } from "./send-app-email";
import { utcTime } from "./utc-time";
import { logFailure } from "../errors";
import { getInviteByToken } from "../onboarding-invite-service";

function appBaseUrl(): string {
  return (process.env.APP_BASE_URL?.trim() || "http://localhost:5000").replace(/\/+$/, "");
}

async function logEmailEvent(input: {
  userId?: string | null;
  inviteToken?: string | null;
  emailType: string;
  recipient: string;
  subject: string;
  status: "sent" | "failed" | "skipped";
  errorMessage?: string | null;
  payload?: Record<string, unknown>;
}) {
  if (!mayWrite()) return;
  const db = getDb();
  if (!db) return;
  try {
    await db.insert(emailEvents).values({
      userId: input.userId ?? null,
      inviteToken: input.inviteToken ?? null,
      emailType: input.emailType,
      recipient: input.recipient,
      subject: input.subject,
      status: input.status,
      errorMessage: input.errorMessage ?? null,
      payload: input.payload ?? null,
    });
  } catch (e) {
    const err = e as { code?: string };
    if (err.code !== "42P01" && err.code !== "42703") {
      throw e;
    }
  }
}

/** The dashboard puts this on every invite by itself (DashboardPage.tsx). The inviter never wrote or saw it. */
export const DASHBOARD_INVITE_NOTE = "Invite created from workspace dashboard.";

/** The same words as on the offer (task-match-offer-email.ts) and in the email after an agent's introduction. */
const WHAT_SOURCEFUL_IS = "a small, community-run place for people who want to help with public-interest work";

/** One part of an email. A link is a line of its own, and a quote is text someone else wrote. */
type Part = string | { label: string; url: string } | { quote: string };

/** Every kind of line break, so that no line of a quote can start without its mark. */
const LINE_BREAK = /\r\n?|[\n\v\f\u0085\u2028\u2029]/;

/** One email as a web page and as plain text, so that both say the same. */
function bothVersions(parts: Part[]): { html: string; text: string } {
  const html = parts.map((part) => {
    if (typeof part === "string") return `<p style="overflow-wrap:anywhere">${escapeHtml(part)}</p>`;
    if ("url" in part) return `<p><a href="${escapeHtml(part.url)}">${escapeHtml(part.label)}</a></p>`;
    const lines = part.quote.split(LINE_BREAK).map(escapeHtml).join("<br/>");
    return `<blockquote style="margin:0;padding-left:12px;border-left:3px solid #ccc;overflow-wrap:anywhere">${lines}</blockquote>`;
  });
  const text = parts.map((part) => {
    if (typeof part === "string") return part;
    if ("url" in part) return `${part.label}: ${part.url}`;
    return part.quote.split(LINE_BREAK).map((line) => `> ${line}`.trimEnd()).join("\n");
  });
  return { html: html.join("\n"), text: text.join("\n\n") };
}

/** How long the link works and for how many people, or null when it has no such limit. */
function linkLimits(invite: { maxUses: number | null; expiresAt: Date | null } | null): string | null {
  const uses = invite?.maxUses ?? null;
  const limits = [
    ...(uses === null ? [] : [uses === 1 ? "for one person" : `for the first ${uses} people who use it`]),
    // Whoever sent it can cancel it before then.
    ...(invite?.expiresAt ? [`until ${utcTime(invite.expiresAt)} at the latest`] : []),
  ];
  return limits.length > 0 ? `The link works ${limits.join(", ")}.` : null;
}

type InviteWords = {
  inviteUrl: string;
  inviter: string;
  organizationName?: string | null;
  note?: string | null;
  canReply: boolean;
  limits: string | null;
};

/**
 * What an invite says. All of this has to hold for everyone who gets one, so change it when the interview, or what an
 * invite does (server/invite-application-service.ts), changes. The note comes last: however long it is or whatever it
 * says, our own words are read first.
 */
function inviteWords({ inviteUrl, inviter, organizationName, note, canReply, limits }: InviteWords) {
  const organization = oneLine(organizationName ?? "");
  const theirNote = note?.trim();
  return bothVersions([
    "Hi,",
    `${inviter} invited you to join Sourceful, ${WHAT_SOURCEFUL_IS}. You're getting this email because ${inviter} gave us your email address.`,
    "Your invite opens with a short interview: a chat with our AI interviewer about what you'd like to help with, in your own words. It takes about ten minutes, and you can stop whenever you like. Opening the link doesn't sign you up for anything.",
    { label: "Open your invite", url: inviteUrl },
    ...(canReply
      ? ["You can also reply to this email to start the interview. What would you like to work on?"]
      : []),
    ...(organization
      ? [`The invite is also for an organization: ${organization}. If you create an account or log in through the link, you become a member of it on Sourceful.`]
      : []),
    ...(limits ? [limits] : []),
    "If this isn't for you, it's fine to ignore this email. If you don't respond, nothing happens.",
    ...(theirNote && theirNote !== DASHBOARD_INVITE_NOTE ? [`${inviter} wrote this note:`, { quote: theirNote }] : []),
  ]);
}

/**
 * What someone reads after "Continue in workspace". They may have had their account for a while, and may have come for
 * the fellowship, so it welcomes nobody as new and says nothing about an application.
 */
function followUpWords(firstName: string) {
  return bothVersions([
    firstName ? `Hi ${firstName},` : "Hi,",
    `Thank you for being part of Sourceful, ${WHAT_SOURCEFUL_IS}. Your dashboard is ready. It's where you find your profile, your tasks and the invites you send.`,
    { label: "Open your dashboard", url: `${appBaseUrl()}/dashboard` },
    "Your profile tells us what you could help with. To change it, choose \"Profile\" on your dashboard. Write about yourself in profile.md, or about what you can do in skill.md, and press the \"Save Profile\" button that goes with it.",
    "When a task needs a volunteer, we compare it with people's profiles and email an offer to one person who fits. If that's you, it comes to this address, and it's fine to say no. We can't promise that one comes, or when. Without anything on your profile, we can't offer you one.",
  ]);
}

export async function sendInviteEmail(input: {
  inviteToken: string;
  recipientEmail: string;
  inviterName: string;
  organizationName?: string | null;
  contextSummary?: string | null;
  creatorUserId?: string | null;
}) {
  const inviteUrl = `${appBaseUrl()}/?invite=${encodeURIComponent(input.inviteToken)}`;
  if (!mayWrite()) return { sent: false as const, reason: "preview", inviteUrl };
  const replyTo = await inviteReplyTo(input.recipientEmail, input.inviteToken);
  const inviter = oneLine(input.inviterName) || "Someone";
  const subject = `${inviter} invited you to Sourceful`;
  // Without its limits, the invite is still worth sending.
  const invite = await getInviteByToken(input.inviteToken).catch((e) => {
    logFailure("invite-email/limits", e);
    return null;
  });
  const { html, text } = inviteWords({
    inviteUrl,
    inviter,
    organizationName: input.organizationName,
    note: input.contextSummary,
    canReply: Boolean(replyTo),
    limits: linkLimits(invite),
  });

  const sendResult = await sendAppEmail({
    to: input.recipientEmail,
    subject,
    replyTo,
    html,
    text,
  });
  if (!sendResult.ok) {
    await logEmailEvent({
      userId: input.creatorUserId ?? null,
      inviteToken: input.inviteToken,
      emailType: "invite",
      recipient: input.recipientEmail,
      subject,
      status: "skipped",
      errorMessage: sendResult.reason,
      payload: { inviteUrl },
    });
    return { sent: false as const, reason: sendResult.reason, inviteUrl };
  }

  try {
    await logEmailEvent({
      userId: input.creatorUserId ?? null,
      inviteToken: input.inviteToken,
      emailType: "invite",
      recipient: input.recipientEmail,
      subject,
      status: "sent",
      payload: { inviteUrl },
    });
    return { sent: true as const, inviteUrl };
  } catch (e) {
    const msg = (e as Error).message ?? "Unknown email error";
    await logEmailEvent({
      userId: input.creatorUserId ?? null,
      inviteToken: input.inviteToken,
      emailType: "invite",
      recipient: input.recipientEmail,
      subject,
      status: "failed",
      errorMessage: msg,
      payload: { inviteUrl },
    });
    return { sent: false as const, reason: msg, inviteUrl };
  }
}

export async function sendOnboardingFollowUpEmail(input: {
  userId: string;
  recipientEmail: string;
  recipientFirstName: string;
}) {
  const subject = "Your Sourceful dashboard";
  const { html, text } = followUpWords(oneLine(input.recipientFirstName));
  const sendResult = await sendAppEmail({
    to: input.recipientEmail,
    subject,
    html,
    text,
  });
  if (!sendResult.ok) {
    await logEmailEvent({
      userId: input.userId,
      emailType: "onboarding_followup",
      recipient: input.recipientEmail,
      subject,
      status: "skipped",
      errorMessage: sendResult.reason,
    });
    return { sent: false as const, reason: sendResult.reason };
  }
  try {
    await logEmailEvent({
      userId: input.userId,
      emailType: "onboarding_followup",
      recipient: input.recipientEmail,
      subject,
      status: "sent",
    });
    return { sent: true as const };
  } catch (e) {
    const msg = (e as Error).message ?? "Unknown email error";
    await logEmailEvent({
      userId: input.userId,
      emailType: "onboarding_followup",
      recipient: input.recipientEmail,
      subject,
      status: "failed",
      errorMessage: msg,
    });
    return { sent: false as const, reason: msg };
  }
}

