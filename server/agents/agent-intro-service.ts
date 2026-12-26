/**
 * The agent door (see shared/agent-intro.ts).
 *
 * An agent's introduction becomes a single-use personal invite, emailed to the
 * person. The agent's notes ride along as invite context, so when the person
 * opens their link the interviewer already knows a little and can check it
 * with them instead of starting cold. The agent never sees the link.
 *
 * Every introduction we take gets one and the same answer, which holds whether
 * or not an email went out for it. Please keep it to one.
 *
 * Preview deployments share the production database, so only production (or
 * local dev) writes the invite or sends email. Previews answer with a dry run.
 */
import { and, count, eq, gte, like } from "drizzle-orm";
import { nanoid } from "nanoid";
import { FELLOWSHIP_INVITE, FELLOWSHIP_MEMBERSHIP, FELLOWSHIP_REVIEWERS_READ_INTRODUCED } from "@shared/fellowship-pilot";
import { emailEvents, onboardingInvites, organizations } from "@shared/schema";
import {
  AGENT_INTRO_LINK_DAYS,
  AGENT_INVITE_LABEL_PREFIX,
  AGENT_INVITE_TOKEN_PREFIX,
  type AgentIntroInput,
  type AgentIntroResult,
} from "@shared/agent-intro";
import { inviteReplyTo } from "../email/interview-store";
import { getDb, mayWrite } from "../db";
import { emailProviderConfigured } from "../email/email-provider";
import { sendAppEmail } from "../email/send-app-email";
import { escapeHtml } from "../email/html";
import { logFailure } from "../errors";

/** One introduction per person per day, and a ceiling for the whole door. */
const PER_EMAIL_PER_DAY = 1;
const ALL_AGENTS_PER_HOUR = 60;
const EMAIL_TYPE = "agent_intro";

/** Every introduction we take is answered after at least this long. It leaves room for the email's second and third try. */
export const introAnswer = { afterMs: 5_000 };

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
  // Agents write "policy-fellowship" as well, like in the page's address and the name we give them for it.
  return /policy[\s_-]+fellowship/i.test(opportunity ?? "");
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

type Db = NonNullable<ReturnType<typeof getDb>>;

/** Whether another introduction fits in this hour. Each one we take counts, whatever came of it. */
async function checkHour(db: Db): Promise<void> {
  const hourAgo = new Date(Date.now() - 60 * 60 * 1000);
  const [all] = await db
    .select({ n: count() })
    .from(emailEvents)
    .where(and(eq(emailEvents.emailType, EMAIL_TYPE), gte(emailEvents.createdAt, hourAgo)));
  if ((all?.n ?? 0) >= ALL_AGENTS_PER_HOUR) {
    throw new AgentIntroError(
      429,
      "Lots of agents are knocking right now. Please try again in an hour.",
    );
  }
}

async function introducedToday(db: Db, email: string): Promise<boolean> {
  const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const [forEmail] = await db
    .select({ n: count() })
    .from(onboardingInvites)
    .where(
      and(
        like(onboardingInvites.inviterRelationshipLabel, `${AGENT_INVITE_LABEL_PREFIX}%`),
        eq(onboardingInvites.email, email),
        gte(onboardingInvites.createdAt, dayAgo),
      ),
    );
  return (forEmail?.n ?? 0) >= PER_EMAIL_PER_DAY;
}

function emailSubject(input: AgentIntroInput): string {
  return isFellowship(input.opportunity)
    ? "Your agent asked us about the Public AI Policy Fellowship"
    : "Your agent introduced you to Sourceful";
}

async function sendPersonEmail(input: AgentIntroInput, token: string, expiresAt: Date) {
  const replyTo = await inviteReplyTo(input.person.email, token);
  const link = `${appBaseUrl()}/?invite=${encodeURIComponent(token)}`;
  const first = escapeHtml(input.person.firstName);
  const agent = escapeHtml(input.agent.name);
  const fellowship = isFellowship(input.opportunity);
  const until = expiresAt.toLocaleDateString("en-US", { month: "long", day: "numeric" });
  // Only fixed text, the person's first name and the agent's name go in the
  // email; the agent's notes stay with the invite until the person opens it.
  const replyNote = replyTo ? "You can also reply here to tell us your story." : "";
  const readers = fellowship ? `If you create an account or log in through your link, ${FELLOWSHIP_REVIEWERS_READ_INTRODUCED} ${FELLOWSHIP_MEMBERSHIP}` : "";
  const html = `
    <p>Hi ${first},</p>
    <p>An AI agent called <b>${agent}</b> told us it's helping you, and shared a few notes about you${
      fellowship ? " for the Public AI Policy Fellowship" : ""
    }. Thank you for finding us.</p>
    <p>Sourceful is a small, community-run place for people who want to help with public-interest work. We'd love to hear from you directly. When you're ready, open your private link and spend about ten minutes telling us your story in your own words. Your agent's notes will be there for you to check, correct or ignore.</p>
    ${readers ? `<p>${readers}</p>` : ""}
    <p><a href="${link}">Continue as yourself</a></p>
    ${replyNote ? `<p>${replyNote}</p>` : ""}
    <p>The link is just for you and works until ${escapeHtml(until)}.</p>
    <p>If you didn't ask an agent to do this, you can ignore this email. If you don't respond, nothing happens and nothing is shared with anyone.</p>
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
    ...(readers ? [readers, ""] : []),
    `Continue as yourself: ${link}`,
    "",
    replyNote,
    `The link is just for you and works until ${until}.`,
    "",
    "If you didn't ask an agent to do this, you can ignore this email. If you don't respond, nothing happens and nothing is shared with anyone.",
    "",
    "Warmly,",
    "The Sourceful team",
  ].join("\n");

  return sendAppEmail({ to: input.person.email, subject: emailSubject(input), html, text, replyTo });
}

/** Saves the invite and emails it. An invite whose email didn't go out is taken back, so the person can be introduced again. */
async function inviteByEmail(db: Db, input: AgentIntroInput, eventId: string, now: Date): Promise<void> {
  const expiresAt = new Date(now.getTime() + AGENT_INTRO_LINK_DAYS * 24 * 60 * 60 * 1000);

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

  const token = `${AGENT_INVITE_TOKEN_PREFIX}${nanoid(24)}`;
  await db.insert(onboardingInvites).values({
    token,
    creatorUserId: null,
    organizationId,
    inviterRelationshipLabel: `${AGENT_INVITE_LABEL_PREFIX}${input.agent.name}`.slice(0, 128),
    inviterContextSummary: input.about.slice(0, 600),
    firstName: input.person.firstName,
    email: input.person.email,
    description: description || null,
    researchSummary: researchSummary(input, now),
    maxUses: 1,
    expiresAt,
  });

  let problem: string | null = "stopped before it was sent";
  try {
    const sent = await sendPersonEmail(input, token, expiresAt);
    problem = sent.ok ? null : sent.reason;
  } finally {
    if (problem !== null) {
      console.error("[agents] intro email not sent:", problem);
      await db
        .delete(onboardingInvites)
        .where(eq(onboardingInvites.token, token))
        .catch((e) => logFailure("agents/take-invite-back", e));
    }
    await db
      .update(emailEvents)
      .set({
        inviteToken: problem === null ? token : null,
        status: problem === null ? "sent" : "skipped",
        errorMessage: problem,
        payload: { agentName: input.agent.name },
      })
      .where(eq(emailEvents.id, eventId))
      .catch((e) => logFailure("agents/email-event", e));
  }
}

export async function createAgentIntroduction(given: AgentIntroInput): Promise<AgentIntroResult> {
  const now = new Date();
  const email = given.person.email.trim().toLowerCase();
  const input = { ...given, person: { ...given.person, email } };

  if (!mayWrite()) {
    return {
      status: "dry_run",
      message:
        "This is a preview of Sourceful, so nothing was saved and no email went out. On sourceful.org we'd take your introduction now.",
    };
  }

  const db = getDb();
  if (!db || !emailProviderConfigured()) {
    throw new AgentIntroError(503, "Sourceful can't take introductions right now. Please try again later.");
  }

  const ready = new Promise((resolve) => setTimeout(resolve, introAnswer.afterMs));
  await checkHour(db);
  const [event] = await db
    .insert(emailEvents)
    .values({ emailType: EMAIL_TYPE, recipient: email, subject: emailSubject(input), status: "skipped" })
    .returning({ id: emailEvents.id });

  // From here on, every introduction gets the same answer. What went wrong on our side is in our log.
  try {
    if (!(await introducedToday(db, email))) await inviteByEmail(db, input, event!.id, now);
  } catch (e) {
    logFailure("agents/introduction", e);
  }
  await ready;

  return {
    status: "accepted",
    message: `Thank you, we have your introduction. If no agent introduced ${input.person.firstName} in the last day, we're emailing them a private link now, and your notes will be there for them to check. If one did, that earlier email is the one to look for, with the notes that came with it. Nothing counts until they open their link and continue in their own words. Please let them know to look for an email from Sourceful, in their spam folder too. If they can't find one, you can introduce them again in a day.`,
  };
}
