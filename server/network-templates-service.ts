import { eq } from "drizzle-orm";
import { organizations } from "@shared/schema";
import { getDb } from "./db";

const CANT_DO_IT = "Can't do this task, or have a question? If you know who posted it, tell them.";
const NOT_YOUR_WORDS = "They'll see that a reply came, but not what you wrote.";

/**
 * The words in the email with a task that has no organization. That email only goes to a volunteer who said yes.
 * The rest is as in `firstContactEmail` below.
 */
export const volunteerEmailWithoutOrganization = {
  openingLine: "You said yes to this task on Sourceful. Thank you!",
  replyExpectation: [
    CANT_DO_IT,
    "If you don't, reply to this email within 90 days, from the address it went to.",
    NOT_YOUR_WORDS,
    "They may see your name.",
  ].join(" "),
};

/**
 * The words on Telegram for the owner of a task without an organization. That message only goes out when they set
 * the task to open themselves.
 */
export const ownerMessageWithoutOrganization = {
  openingLine: "You set this task to open on Sourceful.",
  replyExpectation:
    "This message is only for you. If a volunteer has the task and replies to our email about it, your dashboard shows that a reply came, but not what they wrote.",
};

/**
 * Sourceful's own copy snippets for external comms (agents fetch via signed internal API).
 * Extend with CMS or org markdown later.
 */
export async function getCommTemplatesForOrg(organizationId: string) {
  const db = getDb();
  let orgName = organizationId;
  if (db) {
    const rows = await db
      .select({ name: organizations.name })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    if (rows[0]?.name) orgName = rows[0].name;
  }
  return {
    organizationId,
    brandName: orgName,
    productName: "Sourceful",
    // In the email with a task, for a volunteer or for the contact the owner entered. The task's owner gets the
    // same words on Telegram, so they have to be true for all three. A volunteer's confirmed reply shows the owner
    // their name; a contact's shows none, nor does one we set aside. The reply address runs out after 90 days
    // (HANDOFF_TTL_MS in email/task-handoff-email.ts).
    firstContactEmail: {
      subjectPattern: `[${orgName}] Update regarding your task`,
      openingLine: `This task comes to you through Sourceful. Someone in ${orgName} posted it there.`,
      replyExpectation: [
        CANT_DO_IT,
        "If you don't, reply to this task's email within 90 days, from the address it went to.",
        NOT_YOUR_WORDS,
        "If you said yes on Sourceful, they may see your name.",
        `If ${orgName} uses a software agent there, it may get your reply.`,
      ].join(" "),
    },
    coldInboundAutoReplySnippet:
      "We received your message. If you were looking for your Sourceful dashboard, you can sign in at https://sourceful.org/login.",
    trustFooter:
      "If you did not expect this message, you can ignore it or contact your organization administrator.",
  };
}
