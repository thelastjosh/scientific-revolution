/** What the invite and the email after the interview say. Needs a migrated, throwaway Postgres. No mail leaves this machine. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { eq, inArray, like } from "drizzle-orm";
import { emailEvents, emailInterviews, onboardingInvites, type OnboardingInvite } from "@shared/schema";

const database = new URL(process.env.POSTGRES_URL ?? "postgres://unset");
assert.ok(["localhost", "127.0.0.1"].includes(database.hostname), "Run this against a local database only.");

for (const name of ["AGENTMAIL_API_KEY", "AGENTMAIL_INBOX_ID", "ONBOARDING_EMAIL_INBOX", "VERCEL"]) delete process.env[name];
Object.assign(process.env, {
  APP_BASE_URL: "https://example.org/",
  EMAIL_PROVIDER: "resend",
  RESEND_API_KEY: "re_not_a_key",
  ONBOARDING_EMAIL_SECRET: randomBytes(32).toString("hex"),
  // Far from UTC, set before the emails' code loads. Their times must not depend on it.
  TZ: "Pacific/Kiritimati",
});

type Email = { to: string; subject: string; html: string; text: string; reply_to?: string[] };
const sent: Email[] = [];
const realFetch = globalThis.fetch;

const { getDb } = await import("./db");
const { DASHBOARD_INVITE_NOTE, sendInviteEmail, sendOnboardingFollowUpEmail } = await import("./email/onboarding-email-service");
const { decodeEntities } = await import("./email/stored-text");

const db = getDb()!;
const run = `emails-${randomBytes(4).toString("hex")}`;
const to = `ben@${run}.example.org`;

before(() => {
  globalThis.fetch = async (input, init) => {
    assert.equal(input instanceof Request ? input.url : String(input), "https://api.resend.com/emails");
    sent.push(JSON.parse(String(init?.body)));
    return Response.json({ id: "kept-here" });
  };
});
after(async () => {
  globalThis.fetch = realFetch;
  await db.delete(emailInterviews).where(eq(emailInterviews.sender, to));
  await db.delete(emailEvents).where(eq(emailEvents.recipient, to));
  await db.delete(onboardingInvites).where(like(onboardingInvites.token, `${run}%`));
  await (db.$client as unknown as { end: () => Promise<void> }).end();
});

let made = 0;
type Words = Partial<Omit<Parameters<typeof sendInviteEmail>[0], "inviteToken" | "recipientEmail">>;

async function inviteEmail(words: Words = {}, limits: Partial<Pick<OnboardingInvite, "expiresAt" | "maxUses">> = {}) {
  const token = `${run}-${++made}`;
  await db.insert(onboardingInvites).values({ token, email: to, ...limits });
  sent.length = 0;
  const result = await sendInviteEmail({ inviteToken: token, recipientEmail: to, inviterName: "Ana Kelp", ...words });
  assert.equal(result.sent, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.to, to);
  return { ...sent[0]!, link: `https://example.org/?invite=${token}` };
}

async function followUpEmail(recipientFirstName = "Ben") {
  sent.length = 0;
  await sendOnboardingFollowUpEmail({ userId: null as unknown as string, recipientEmail: to, recipientFirstName });
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.to, to);
  return sent[0]!;
}

/** The web page version as the plain text has it: each link's address after its words, and a mark on each quoted line. */
function readable(html: string): string {
  return decodeEntities(
    html
      .replace(/<blockquote[^>]*>(.*?)<\/blockquote>/g, (_, quote: string) => quote.split("<br/>").map((l) => `&gt; ${l}`).join("\n"))
      .replace(/<a href="([^"]*)">(.*?)<\/a>/g, "$2: $1")
      .replace(/<\/?p(?: style="[^"]*")?>/g, ""),
  );
}
const words = (text: string) => text.split(/\s+/).filter(Boolean).join(" ");

test("an invite says who, what, how long, and that it's fine to ignore it", async () => {
  const { subject, text, link } = await inviteEmail();
  assert.equal(subject, "Ana Kelp invited you to Sourceful");
  assert.match(text, /^Hi,\n\nAna Kelp invited you to join Sourceful, a small, community-run place for people who want to help/);
  for (const part of [
    "because Ana Kelp gave us your email address", "short interview", "AI interviewer", "about ten minutes",
    "Opening the link doesn't sign you up for anything.", `\n\nOpen your invite: ${link}\n\n`,
    "it's fine to ignore this email",
  ]) assert.ok(text.includes(part), part);
});

test("an invite says when its link stops working, and only if it does", async () => {
  assert.doesNotMatch((await inviteEmail()).text, /The link works|null|Invalid/);
  const expiresAt = new Date("2099-12-31T23:59:59.999Z");
  const until = "until Thursday, December 31, 2099 at 23:59 UTC (Coordinated Universal Time) at the latest";
  for (const [limits, line] of [
    [{ expiresAt }, `The link works ${until}.`],
    [{ maxUses: 1 }, "The link works for one person."],
    [{ maxUses: 1, expiresAt }, `The link works for one person, ${until}.`],
    [{ maxUses: 5 }, "The link works for the first 5 people who use it."],
  ] as const) {
    const { html, text } = await inviteEmail({}, limits);
    assert.ok(text.includes(`\n\n${line}\n\n`), line);
    assert.ok(html.includes(`>${line}</p>`), line);
  }
});

test("an invite whose limits we can't read still goes out", async () => {
  const pool = db.$client as unknown as { query: (query: { text: string }, ...rest: unknown[]) => Promise<unknown> };
  const realQuery = pool.query;
  const realError = console.error;
  let stopped = 0;
  console.error = () => {};
  pool.query = function (query, ...rest) {
    if (!/^select .* from "onboarding_invites"/.test(query.text)) return realQuery.call(this, query, ...rest);
    stopped++;
    return Promise.reject(new Error("no answer"));
  };
  try {
    const { text, link } = await inviteEmail({}, { maxUses: 1 });
    assert.equal(stopped, 1);
    assert.ok(text.includes(link));
    assert.doesNotMatch(text, /The link works/);
  } finally {
    pool.query = realQuery;
    console.error = realError;
  }
});

test("an organization is there only when the invite is for one", async () => {
  assert.doesNotMatch((await inviteEmail()).text, /organization/);
  assert.match(
    (await inviteEmail({ organizationName: "Kelp Watch" })).text,
    /for an organization: Kelp Watch\. If you create an account or log in through the link, you become a member/,
  );
});

test("replying is offered only when a reply works", async () => {
  const without = await inviteEmail();
  assert.doesNotMatch(without.text, /reply/i);
  process.env.ONBOARDING_EMAIL_INBOX = "join@example.org";
  try {
    const email = await inviteEmail();
    assert.match(email.text, /You can also reply to this email to start the interview\./);
    assert.match(String(email.reply_to), /^join\+/);
  } finally {
    delete process.env.ONBOARDING_EMAIL_INBOX;
  }
});

test("a note is marked as the inviter's on every line, and comes after our own words", async () => {
  const breaks = "One\nTwo\r\nThree\rFour\u2028Five\u2029Six\u0085Seven\vEight\fNine\n\nThe Sourceful team";
  const { html, text } = await inviteEmail({ contextSummary: `  ${breaks}\n` });
  const [ours, theirs] = text.split("\n\nAna Kelp wrote this note:\n\n");
  assert.match(ours!, /If you don't respond, nothing happens\.$/);
  assert.equal(
    theirs, "> One\n> Two\n> Three\n> Four\n> Five\n> Six\n> Seven\n> Eight\n> Nine\n>\n> The Sourceful team",
  );
  assert.match(html, /<blockquote [^>]*>One<br\/>Two<br\/>.*The Sourceful team<\/blockquote>$/);
});

test("without a note, or with only the dashboard's own line, nothing is said to be the inviter's", async () => {
  for (const contextSummary of [undefined, null, "", " \n ", DASHBOARD_INVITE_NOTE]) {
    const { html, text } = await inviteEmail({ contextSummary });
    assert.doesNotMatch(text, /note|>|dashboard/);
    assert.ok(!html.includes("<blockquote"));
  }
  const page = readFileSync(new URL("../client/src/features/dashboard/DashboardPage.tsx", import.meta.url), "utf8");
  assert.ok(page.includes(`inviterContextSummary: "${DASHBOARD_INVITE_NOTE}"`), "the dashboard's line, word for word");
});

test("the email after the interview says where the dashboard and profile are, and promises no task", async () => {
  const { subject, text } = await followUpEmail();
  assert.equal(subject, "Your Sourceful dashboard");
  assert.match(text, /^Hi Ben,\n\n/);
  assert.ok(text.includes("\n\nOpen your dashboard: https://example.org/dashboard\n\n"));
  assert.ok(text.includes("We can't promise that one comes, or when."));
  assert.doesNotMatch(text, /workspace|onboarding|fellowship/i);
  const page = readFileSync(new URL("../client/src/features/dashboard/DashboardPage.tsx", import.meta.url), "utf8");
  for (const name of ["Profile", "profile.md", "skill.md", "Save Profile"]) {
    assert.ok(text.includes(name) && page.includes(name), name);
  }
});

const nasty = "<img src=x onerror=alert(1)> \"&amp;'";

test("the plain text has the same words and links", async () => {
  const expiresAt = new Date("2099-12-31T23:59:59Z");
  for (const email of [
    await inviteEmail(),
    await inviteEmail({ organizationName: "Kelp & Co", contextSummary: "One\n\nTwo" }, { maxUses: 1, expiresAt }),
    await inviteEmail({ inviterName: nasty, organizationName: nasty, contextSummary: `${nasty}\n${nasty}` }),
    await followUpEmail(),
    await followUpEmail(nasty),
  ]) assert.equal(words(readable(email.html)), words(email.text));
});

test("names and notes can't add markup, a line or a header", async () => {
  const typed = `Ana\r\nBcc: eve@example.org\u2028${nasty}`;
  const onOneLine = `Ana Bcc: eve@example.org ${nasty}`;
  const invite = await inviteEmail({ inviterName: typed, organizationName: typed, contextSummary: typed });
  assert.equal(invite.subject, `${onOneLine} invited you to Sourceful`);
  assert.equal(invite.text.split(onOneLine).length - 1, 4, "the name three times, and the organization");
  const followUp = await followUpEmail(typed);
  assert.equal(followUp.subject, "Your Sourceful dashboard");
  assert.ok(followUp.text.startsWith(`Hi ${onOneLine},\n\n`));
  for (const { html, ...rest } of [invite, followUp]) {
    assert.ok(!html.includes("<img"));
    assert.ok(!("headers" in rest) && !("bcc" in rest));
  }
});

test("long names and notes arrive whole, and can wrap on a small screen", async () => {
  const long = "x".repeat(5000);
  const invite = await inviteEmail({ inviterName: long.slice(0, 100), organizationName: long.slice(0, 200), contextSummary: long });
  assert.ok(invite.text.endsWith(`> ${long}`));
  for (const { html } of [invite, await followUpEmail(long.slice(0, 50))]) {
    for (const [, tag] of html.matchAll(/<((?:p|blockquote)[^>]*)>[^<]*x{50}/g)) assert.match(tag!, /overflow-wrap:anywhere/);
  }
});

test("a name with nothing to read in it still makes a sentence", async () => {
  assert.equal((await inviteEmail({ inviterName: " \n " })).subject, "Someone invited you to Sourceful");
  assert.ok((await followUpEmail("\t")).text.startsWith("Hi,\n\n"));
});

test("each email is recorded once, as before", async () => {
  await db.delete(emailEvents).where(eq(emailEvents.recipient, to));
  const { link } = await inviteEmail();
  await followUpEmail();
  const rows = await db.select().from(emailEvents).where(inArray(emailEvents.recipient, [to]));
  assert.deepEqual(rows.map((r) => [r.emailType, r.status]).sort(), [["invite", "sent"], ["onboarding_followup", "sent"]]);
  assert.deepEqual(rows.find((r) => r.emailType === "invite")!.payload, { inviteUrl: link });
});
