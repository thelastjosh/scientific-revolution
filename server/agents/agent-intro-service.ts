/**
 * The agent door (see shared/agent-intro.ts).
 *
 * An agent's introduction becomes a single-use personal invite, emailed to the
 * person. The agent's notes ride along as invite context, so when the person
 * opens their link the interviewer already knows a little and can check it
 * with them instead of starting cold. The agent never sees the link.
 *
 * Preview deployments share the production database, so only production (or
 * local dev) writes the invite or sends email. Previews answer with a dry run.
 */
import { and, count, eq, gte, like } from "drizzle-orm";
import { nanoid } from "nanoid";
import { FELLOWSHIP_INVITE } from "@shared/fellowship-pilot";
import { emailEvents, onboardingInvites, organizations } from "@shared/schema";
import {
  AGENT_INTRO_LINK_DAYS,
  AGENT_INVITE_LABEL_PREFIX,
  type AgentIntroInput,
  type AgentIntroResult,
} from "@shared/agent-intro";
import { inviteReplyTo } from "../email/interview-store";
import { getDb, mayWrite } from "../db";
import { sendAppEmail } from "../email/send-app-email";
import { escapeHtml } from "../email/html";
import { logFailure } from "../errors";

/** One introduction per person per day, and a ceiling for the whole door. */
const PER_EMAIL_PER_DAY = 1;
const ALL_AGENTS_PER_HOUR = 60;

export class AgentIntroError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

function appBaseUrl(): string {
  return (process.env.APP_BASE_URL?.trim() || "https://sourceful.org").replace(/\/+$/, "");
}

function isFellowship(opportunity: string | undefined): boolean {
  const o = opportunity?.toLowerCase() ?? "";
  return o.includes(FELLOWSHIP_INVITE.token) || o.includes("policy fellowship");
}

function researchSummary(input: AgentIntroInput, when: Date): string {
  const parts = [
    `Shared by an AI agent, "${input.agent.name}"${
      input.agent.operator ? ` (run by ${input.agent.operator})` : ""
    }, on ${when.toISOString().slice(0, 10)}. The person hasn't confirmed any of this yet.`,
    "",
  ];
  // On one line, so a name can't pass for more of the notes.
  const lastName = input.person.lastName?.replace(/\s+/g, " ");
  if (lastName) parts.push(`Their last name, from the agent: ${lastName}`, "");
  parts.push("About them, in the agent's words:", input.about);
  if (input.hopes) parts.push("", "What they hope for, in the agent's words:", input.hopes);
  if (input.links?.length) parts.push("", "Links:", ...input.links.map((l) => `- ${l}`));
  return parts.join("\n");
}

async function checkLimits(email: string): Promise<void> {
  const db = getDb();
  if (!db) return;
  const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const hourAgo = new Date(Date.now() - 60 * 60 * 1000);
  const agentInvite = like(onboardingInvites.inviterRelationshipLabel, `${AGENT_INVITE_LABEL_PREFIX}%`);
  const [forEmail] = await db
    .select({ n: count() })
    .from(onboardingInvites)
    .where(and(agentInvite, eq(onboardingInvites.email, email), gte(onboardingInvites.createdAt, dayAgo)));
  if ((forEmail?.n ?? 0) >= PER_EMAIL_PER_DAY) {
    throw new AgentIntroError(
      429,
      "We already sent this person a link in the last day. It stays open for two weeks, so they can pick it up from their email whenever they're ready.",
    );
  }
  const [all] = await db
    .select({ n: count() })
    .from(onboardingInvites)
    .where(and(agentInvite, gte(onboardingInvites.createdAt, hourAgo)));
  if ((all?.n ?? 0) >= ALL_AGENTS_PER_HOUR) {
    throw new AgentIntroError(
      429,
      "Lots of agents are knocking right now. Please try again in an hour.",
    );
  }
}

async function sendPersonEmail(input: AgentIntroInput, token: string, expiresAt: Date) {
  const replyTo = await inviteReplyTo(input.person.email, token);
  const link = `${appBaseUrl()}/?invite=${encodeURIComponent(token)}`;
  const first = escapeHtml(input.person.firstName);
  const agent = escapeHtml(input.agent.name);
  const fellowship = isFellowship(input.opportunity);
  const subject = fellowship
    ? "Your agent asked us about the Public AI Policy Fellowship"
    : "Your agent introduced you to Sourceful";
  const until = expiresAt.toLocaleDateString("en-US", { month: "long", day: "numeric" });
  // Only fixed text, the person's first name and the agent's name go in the
  // email; the agent's notes stay with the invite until the person opens it.
  const replyNote = replyTo ? "You can also reply here to tell us your story." : "";
  const html = `
    <p>Hi ${first},</p>
    <p>An AI agent called <b>${agent}</b> told us it's helping you, and shared a few notes about you${
      fellowship ? " for the Public AI Policy Fellowship" : ""
    }. Thank you for finding us.</p>
    <p>Sourceful is a small, community-run place for people who want to help with public-interest work. We'd love to hear from you directly. When you're ready, open your private link and spend about ten minutes telling us your story in your own words. Your agent's notes will be there for you to check, correct or ignore.</p>
    <p><a href="${link}">Continue as yourself</a></p>
    ${replyNote ? `<p>${replyNote}</p>` : ""}
    <p>The link is just for you and works until ${escapeHtml(until)}.</p>
    <p>If you didn't ask an agent to do this, you can ignore this email. Nothing happens unless you respond, and nothing is shared with anyone.</p>
    <p>Warmly,<br/>The Sourceful team</p>
  `;
  const text = [
    `Hi ${input.person.firstName},`,
    "",
    `An AI agent called "${input.agent.name}" told us it's helping you, and shared a few notes about you${
      fellowship ? " for the Public AI Policy Fellowship" : ""
    }. Thank you for finding us.`,
    "",
    "Sourceful is a small, community-run place for people who want to help with public-interest work. We'd love to hear from you directly. When you're ready, open your private link and spend about ten minutes telling us your story in your own words. Your agent's notes will be there for you to check, correct or ignore.",
    "",
    `Continue as yourself: ${link}`,
    "",
    replyNote,
    `The link is just for you and works until ${until}.`,
    "",
    "If you didn't ask an agent to do this, you can ignore this email. Nothing happens unless you respond, and nothing is shared with anyone.",
    "",
    "Warmly,",
    "The Sourceful team",
  ].join("\n");

  const sent = await sendAppEmail({ to: input.person.email, subject, html, text, replyTo });
  const db = getDb();
  if (db) {
    try {
      await db.insert(emailEvents).values({
        inviteToken: token,
        emailType: "agent_intro",
        recipient: input.person.email,
        subject,
        status: sent.ok ? "sent" : "skipped",
        errorMessage: sent.ok ? null : sent.reason,
        payload: { agentName: input.agent.name },
      });
    } catch (e) {
      logFailure("agents/email-event", e);
    }
  }
  return sent;
}

export async function createAgentIntroduction(input: AgentIntroInput): Promise<AgentIntroResult> {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + AGENT_INTRO_LINK_DAYS * 24 * 60 * 60 * 1000);
  const email = input.person.email.trim().toLowerCase();

  if (!mayWrite()) {
    return {
      status: "dry_run",
      message:
        "This is a preview of Sourceful, so nothing was saved and no email went out. On sourceful.org we'd email the person a private link now.",
      expiresAt: expiresAt.toISOString(),
    };
  }

  const db = getDb();
  if (!db) throw new AgentIntroError(503, "Sourceful can't take introductions right now. Please try again later.");

  await checkLimits(email);

  let organizationId: string | null = null;
  if (isFellowship(input.opportunity)) {
    const org = await db
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.id, FELLOWSHIP_INVITE.organizationId))
      .limit(1);
    organizationId = org[0]?.id ?? null;
  }

  const description = [
    input.opportunity ? `Came in for: ${input.opportunity}.` : null,
    isFellowship(input.opportunity) ? FELLOWSHIP_INVITE.description : null,
  ]
    .filter(Boolean)
    .join(" ");

  const token = `agent-${nanoid(24)}`;
  await db.insert(onboardingInvites).values({
    token,
    creatorUserId: null,
    organizationId,
    inviterRelationshipLabel: `${AGENT_INVITE_LABEL_PREFIX}${input.agent.name}`.slice(0, 128),
    inviterContextSummary: input.about.slice(0, 600),
    firstName: input.person.firstName,
    email,
    description: description || null,
    researchSummary: researchSummary(input, now),
    maxUses: 1,
    expiresAt,
  });

  const sent = await sendPersonEmail({ ...input, person: { ...input.person, email } }, token, expiresAt);
  if (!sent.ok) {
    console.error("[agents] intro email not sent:", sent.reason);
    // Take the invite back out, so the agent can try again without hitting the daily limit.
    await db.delete(onboardingInvites).where(eq(onboardingInvites.token, token)).catch(() => undefined);
    throw new AgentIntroError(
      503,
      "We couldn't send the email to them just now, so nothing was saved. Please try again later.",
    );
  }

  return {
    status: "emailed_person",
    message: `Thank you. We've emailed ${input.person.firstName} a private link. Nothing counts until they open it and continue in their own words; your notes will be there for them to check. Please let them know to look for an email from Sourceful.`,
    expiresAt: expiresAt.toISOString(),
  };
}
