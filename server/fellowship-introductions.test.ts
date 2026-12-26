/** People an agent introduced for the fellowship, on the reviewers' list. Needs a migrated, throwaway Postgres on this machine. */
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { eq, inArray, like } from "drizzle-orm";
import { OnboardingAuthCard } from "../client/src/features/onboarding/OnboardingAuthCard";
import { fellowshipCsv } from "../client/src/lib/fellowship-csv";
import type { FellowshipPerson } from "@shared/fellowship-pilot";

// The page's build brings React along by itself. Here, the card looks for it.
Object.assign(globalThis, { React });

const host = new URL(process.env.POSTGRES_URL ?? "postgres://unset").hostname;
assert.ok(["localhost", "127.0.0.1"].includes(host), "Run this against a local database only.");

const run = randomBytes(4).toString("hex");
const address = (name: string) => `${name}-introduced-${run}@example.org`;
const password = randomBytes(12).toString("hex");
for (const name of ["AGENTMAIL_API_KEY", "AGENTMAIL_INBOX_ID", "ONBOARDING_EMAIL_INBOX"]) delete process.env[name];
Object.assign(process.env, {
  HUMAN_CHECK: "off",
  SESSION_SECRET: randomBytes(32).toString("hex"),
  FELLOWSHIP_REVIEWER_EMAILS: address("reviewer"),
  EMAIL_PROVIDER: "resend",
  RESEND_API_KEY: "re_not_a_key",
});

const { createApp } = await import("./app");
const { getDb } = await import("./db");
const { hashPassword } = await import("./auth");
const { createAgentIntroduction, introAnswer } = await import("./agents/agent-intro-service");
const { FELLOWSHIP_INVITE } = await import("@shared/fellowship-pilot");
const { emailEvents, inviteRedemptions, onboardingInvites, users } = await import("@shared/schema");

const db = getDb()!;
const realFetch = globalThis.fetch;
const emails: { to: string | string[]; subject: string; html: string; text: string }[] = [];
const made: string[] = [];
let server: Server;
let base: string;
let reviewer: string;

const agentName = `Secretive ${run}`;
const notes = `Notes nobody checked ${run}, long enough for the door.`;
/** What the email and the page say about reviewers. */
const readers = /the fellowship's reviewers can read your name, email address and the start of your profile, and see that an AI agent introduced you\./;
const door = { creatorUserId: null, inviterRelationshipLabel: `AI agent: ${agentName}`, maxUses: 1 };

async function call(path: string, cookie = "", body?: unknown) {
  const r = await realFetch(base + path, {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json", cookie },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, text: await r.text(), cookie: (r.headers.get("set-cookie") ?? "").split(";")[0]! };
}

/** An introduction the way an agent makes it. Gives the invite and the email. */
async function introduce(name: string, opportunity?: string) {
  await createAgentIntroduction({
    agent: { name: agentName }, person: { firstName: "Ana", email: address(name) }, opportunity, about: notes,
    personAskedForThis: true, proofOfWork: "checked by the route",
  });
  const [invite] = await db.select().from(onboardingInvites).where(eq(onboardingInvites.email, address(name)));
  return { invite: invite!, email: emails.at(-1)! };
}

async function insertInvite(row: Partial<typeof onboardingInvites.$inferInsert>) {
  const token = row.token ?? `agent-${randomBytes(12).toString("hex")}`;
  made.push(token);
  await db.insert(onboardingInvites).values({ ...row, token });
  return token;
}

/** `toldWhoReads` is what our form sends when it showed who reads a profile. */
async function join(name: string, inviteToken?: string, toldWhoReads = Boolean(inviteToken)) {
  const r = await call("/api/auth/register", "", {
    email: address(name), password, firstName: "Ana", lastName: name, inviteToken, toldWhoReads,
  });
  assert.equal(r.status, 201, r.text);
  return { id: JSON.parse(r.text).user.id as string, cookie: r.cookie };
}

/** The card where people sign in or create an account, with what the server sends for this invite. */
async function card(token: string, mode: "login" | "register") {
  const { inviteProfile } = JSON.parse((await call(`/api/onboarding/bootstrap?invite=${token}`)).text);
  assert.equal(inviteProfile.token, token);
  const none = async () => {};
  return renderToStaticMarkup(
    React.createElement(OnboardingAuthCard, { mode, inviteProfile, inviteEmailFixed: true, onLogin: none, onRegister: none }),
  ).replaceAll("&#x27;", "'");
}

/** Both ways to join say who will read their profile, once and before the button. */
async function assertTold(token: string, words = readers) {
  for (const mode of ["login", "register"] as const) {
    const html = await card(token, mode);
    assert.equal(html.split("the fellowship's reviewers can read").length, 2, mode);
    assert.match(html, words, mode);
    assert.ok(html.search(words) < html.indexOf('type="submit"'), mode);
  }
}

const list = async () => {
  const r = await call("/api/fellowship/people", reviewer);
  assert.equal(r.status, 200);
  return { text: r.text, people: JSON.parse(r.text).people as FellowshipPerson[] };
};
const listed = async (name: string) => (await list()).people.filter((p) => p.email === address(name));

before(async () => {
  introAnswer.afterMs = 0;
  await db.insert(users).values({
    email: address("reviewer"), passwordHash: await hashPassword(password), firstName: "Rae", lastName: "Reviewer",
  });
  const app = await createApp();
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", resolve);
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  // Emails stay here.
  globalThis.fetch = async (input, init) => {
    assert.ok(String(input).startsWith("https://api.resend.com/"), String(input));
    emails.push(JSON.parse(String(init!.body)));
    return Response.json({ id: `email-${emails.length}` });
  };
  await call("/api/fellowship/pilot");
  reviewer = (await call("/api/auth/login", "", { email: address("reviewer"), password })).cookie;
});

after(async () => {
  globalThis.fetch = realFetch;
  server?.close();
  server?.closeAllConnections();
  await db.delete(emailEvents).where(like(emailEvents.recipient, `%-introduced-${run}@example.org`));
  await db.delete(users).where(like(users.email, `%-introduced-${run}@example.org`));
  await db.delete(onboardingInvites).where(like(onboardingInvites.email, `%-introduced-${run}@example.org`));
  if (made.length) await db.delete(onboardingInvites).where(inArray(onboardingInvites.token, made));
  await (db.$client as unknown as { end(): Promise<void> }).end();
});

test("someone introduced for the fellowship is told who reads their profile, then is on the list once they join", async () => {
  const { invite, email } = await introduce("ana", FELLOWSHIP_INVITE.token);
  for (const body of [email.html, email.text]) {
    assert.match(body, readers);
    assert.match(body, /introduced you\. You also become a member of Public AI on Sourceful/);
    assert.ok(body.search(readers) < body.indexOf(`invite=${invite.token}`), "before they start");
    assert.match(body, /If you don't respond, nothing happens and nothing is shared with anyone\./);
  }
  await assertTold(invite.token);
  assert.match(await card(invite.token, "register"), /introduced you\. You also become a member of Public AI on Sourceful/);
  assert.deepEqual(await listed("ana"), [], "not before they have an account");

  const { id } = await join("ana", invite.token);
  await db.update(users).set({ bio: "Bio", profileMarkdown: "Story" }).where(eq(users.id, id));
  const { people, text } = await list();
  const { joinedAt, ...seen } = people.find((p) => p.userId === id)!;
  assert.deepEqual(seen, {
    userId: id, name: "Ana ana", email: address("ana"), bio: "Bio", profileExcerpt: "Story", introducedByAgent: true,
  });
  assert.ok(Date.parse(joinedAt));
  for (const secret of [agentName, notes, invite.token]) assert.ok(!text.includes(secret), secret);

  // The same fields as for someone from the fellowship page.
  await join("page", FELLOWSHIP_INVITE.token);
  const [fromPage] = await listed("page");
  assert.equal(fromPage!.introducedByAgent, false);
  assert.deepEqual(Object.keys(fromPage!), Object.keys(people.find((p) => p.userId === id)!));
});

test("the ways an agent writes the fellowship all count, and logging in through the link does too", async () => {
  for (const [name, opportunity] of [["words", "The Public AI Policy  Fellowship"], ["dashes", "publicai/policy-fellowship"]] as const) {
    const { invite } = await introduce(name, opportunity);
    await join(name, invite.token);
    assert.equal((await listed(name)).length, 1, opportunity);
  }
  await join("member");
  assert.deepEqual(await listed("member"), []);
  const { invite } = await introduce("member", "Policy Fellowship");
  assert.equal((await call("/api/auth/login", "", { email: address("member"), password, inviteToken: invite.token, toldWhoReads: true })).status, 200);
  assert.equal((await listed("member"))[0]!.introducedByAgent, true);
});

test("the fellowship's own invite says who reads a profile too, without the part about agents", async () => {
  await assertTold(FELLOWSHIP_INVITE.token, /can read your name, email address and the start of your profile\. You also become a member of Public AI on Sourceful, so it can read messages about tasks you own, unless they belong to another organization\.</);
});

test("someone signed in joins the list with a yes, once, and is told where they stand", async () => {
  const you = async (cookie?: string) => JSON.parse((await call("/api/fellowship/pilot", cookie)).text).you;
  const { id, cookie } = await join("signed-in");
  assert.deepEqual(await you(cookie), { id, onList: false });
  assert.equal(await you(), null);

  // Opening the page and talking there don't count.
  await call(`/api/onboarding/bootstrap?invite=${FELLOWSHIP_INVITE.token}`, cookie);
  assert.deepEqual(await listed("signed-in"), []);
  for (let i = 0; i < 2; i++) {
    const r = await call("/api/onboarding/invite/apply", cookie, { inviteToken: FELLOWSHIP_INVITE.token });
    assert.equal(JSON.parse(r.text).applied, true);
    assert.equal((await listed("signed-in")).length, 1);
    assert.deepEqual(await you(cookie), { id, onList: true });
  }

  // Someone an agent introduced is on it already, so the page doesn't ask them.
  const { invite } = await introduce("introduced-before", FELLOWSHIP_INVITE.token);
  const introduced = await join("introduced-before", invite.token);
  assert.deepEqual(await you(introduced.cookie), { id: introduced.id, onList: true });
  const elsewhere = await introduce("introduced-elsewhere", "Translating");
  const other = await join("introduced-elsewhere", elsewhere.invite.token);
  assert.deepEqual(await you(other.cookie), { id: other.id, onList: false });
});

test("someone who joined through an agent's link before the page said who reads it is listed only after a yes", async () => {
  const { invite } = await introduce("untold", FELLOWSHIP_INVITE.token);
  // A page from before says nothing about it.
  const { id, cookie } = await join("untold", invite.token, false);
  const you = async () => JSON.parse((await call("/api/fellowship/pilot", cookie)).text).you;
  const stillOff = async (when: string) => {
    assert.deepEqual(await listed("untold"), [], when);
    assert.deepEqual(await you(), { id, onList: false }, when);
  };
  await stillOff("at first");

  // Coming back through the same link doesn't change that, also not with the note sent along.
  await call("/api/auth/login", "", { email: address("untold"), password, inviteToken: invite.token });
  for (const sessionId of [undefined, "told-who-reads"]) {
    await call("/api/onboarding/invite/apply", cookie, { inviteToken: invite.token, sessionId, toldWhoReads: true });
  }
  await db.update(onboardingInvites).set({ maxUses: null }).where(eq(onboardingInvites.token, invite.token));
  await call("/api/onboarding/invite/apply", cookie, { inviteToken: invite.token, sessionId: "told-who-reads" });
  await stillOff("after the link again");

  await call("/api/onboarding/invite/apply", cookie, { inviteToken: FELLOWSHIP_INVITE.token });
  assert.deepEqual(await you(), { id, onList: true });
  // The question on the page doesn't mention the agent, so the list doesn't either.
  assert.equal((await listed("untold"))[0]!.introducedByAgent, false);
});

test("using an agent's link lists nobody unless the page says it told them, whichever way they use it", async () => {
  const ways: Record<string, (token: string, email: string) => Promise<{ status: number; text: string }>> = {
    register: (inviteToken, email) =>
      call("/api/auth/register", "", { email, password, firstName: "Ana", lastName: "Way", inviteToken }),
    login: async (inviteToken, email) => {
      await join("way-login");
      return call("/api/auth/login", "", { email, password, inviteToken });
    },
    apply: async (inviteToken) =>
      call("/api/onboarding/invite/apply", (await join("way-apply")).cookie, { inviteToken, sessionId: "told-who-reads" }),
    graduate: async (inviteToken) =>
      call("/api/onboarding/graduate", (await join("way-graduate")).cookie, { messages: [], inviteToken }),
  };
  for (const [way, use] of Object.entries(ways)) {
    const { invite } = await introduce(`way-${way}`, FELLOWSHIP_INVITE.token);
    const r = await use(invite.token, address(`way-${way}`));
    assert.ok(r.status < 300, `${way}: ${r.text}`);
    const used = await db.select().from(inviteRedemptions).where(eq(inviteRedemptions.inviteToken, invite.token));
    assert.deepEqual(used.map((u) => u.sessionId), [null], way);
    assert.deepEqual(await listed(`way-${way}`), [], way);
  }
});

test("someone introduced for something else isn't listed, and isn't told about reviewers", async () => {
  for (const [name, opportunity] of [["else", "Translating for Public AI, not the fellowship"], ["nothing", undefined]] as const) {
    const { invite, email } = await introduce(name, opportunity);
    assert.doesNotMatch(email.html + email.text, /reviewers/);
    for (const mode of ["login", "register"] as const) assert.doesNotMatch(await card(invite.token, mode), /reviewers/);
    await join(name, invite.token);
    assert.deepEqual(await listed(name), []);
  }
});

test("an invite a member wrote never counts, whatever it says", async () => {
  const { cookie } = await join("forger");
  const r = await call("/api/invites", cookie, {
    token: `agent-${run}`, creatorUserId: null,
    inviterRelationshipLabel: door.inviterRelationshipLabel, description: FELLOWSHIP_INVITE.description,
  });
  assert.equal(r.status, 201, r.text);
  const { token } = JSON.parse(r.text).invite;
  await join("forged", token);
  assert.deepEqual(await listed("forged"), []);
  // Not even after the member's account is gone, and with it their name on the invite.
  await db.delete(users).where(eq(users.email, address("forger")));
  const [invite] = await db.select().from(onboardingInvites).where(eq(onboardingInvites.token, token));
  assert.equal(invite!.creatorUserId, null);
  made.push(token);
  assert.deepEqual(await listed("forged"), []);

  // Each sign on its own isn't enough.
  const [{ id: creatorUserId }] = await db.select({ id: users.id }).from(users).where(eq(users.email, address("reviewer")));
  const description = FELLOWSHIP_INVITE.description;
  for (const [name, row] of Object.entries({
    creator: { ...door, description, creatorUserId },
    label: { ...door, description, inviterRelationshipLabel: "inviter" },
    mention: { ...door, description: "Came in for: news about the Public AI Policy Fellowship 2027." },
    token: { ...door, description, token: `made-${run}` },
  })) {
    await join(name, await insertInvite(row));
    assert.deepEqual(await listed(name), [], name);
  }
});

test("people who join now through an older link, or one from before the description changes, are listed", async () => {
  // As the door has written it since December 19, 2026.
  const first = "Came in for: public-ai-policy-fellowship-2027. Came in through the Public AI Policy Fellowship 2027 call (a DC-based cohort of five fellows, February to August 2027). This conversation is how we get to know you: your story, what draws you to public AI and which issue area, whether you're in or near Washington, DC, and what you hope to learn or get out of this, whether or not you're selected. Share a CV or LinkedIn if you like, or just talk.";
  const token = await insertInvite({ ...door, description: first });
  await assertTold(token);
  await join("earlier", token);
  assert.equal((await listed("earlier")).length, 1);
  assert.ok(first.endsWith(FELLOWSHIP_INVITE.description), "If you change the description, keep its start.");
  await join("reworded", await insertInvite({ ...door, description: first.replace(/\(a DC.*/, "(new words).") }));
  assert.equal((await listed("reworded")).length, 1);
});

test("someone who came in both ways is listed once, from the first day", async () => {
  const { invite } = await introduce("both", FELLOWSHIP_INVITE.token);
  const { id } = await join("both", FELLOWSHIP_INVITE.token);
  await call("/api/auth/login", "", { email: address("both"), password, inviteToken: invite.token, toldWhoReads: true });
  const [first, later] = ["2026-12-20T10:00:00.000Z", "2026-12-22T10:00:00.000Z"];
  const redemptions = await db.select().from(inviteRedemptions).where(eq(inviteRedemptions.redeemerUserId, id));
  assert.equal(redemptions.length, 2);
  for (const [page, agent] of [[first, later], [later, first]] as const) {
    for (const r of redemptions) {
      const createdAt = new Date(r.inviteToken === invite.token ? agent : page);
      await db.update(inviteRedemptions).set({ createdAt }).where(eq(inviteRedemptions.id, r.id));
    }
    const found = await listed("both");
    assert.equal(found.length, 1);
    assert.equal(found[0]!.joinedAt, first);
    assert.equal(found[0]!.introducedByAgent, true);
  }
  // The newest still come first.
  const dates = (await list()).people.map((p) => p.joinedAt);
  assert.deepEqual(dates, [...dates].sort().reverse());
});

test("the CSV says who was introduced in its last column, and a name can't act as a formula", () => {
  const person = { userId: "1", email: "a@example.org", joinedAt: "2026-12-26", bio: null, profileExcerpt: null };
  assert.equal(
    fellowshipCsv([
      { ...person, name: '=HYPERLINK("https://example.org","Ana")', introducedByAgent: true },
      { ...person, name: "Ben", introducedByAgent: false },
    ], "https://sourceful.org"),
    [
      "name,email,joined,bio,profile_url,introduced_by_ai_agent",
      `"'=HYPERLINK(""https://example.org"",""Ana"")",a@example.org,2026-12-26,,https://sourceful.org/node/1,yes`,
      "Ben,a@example.org,2026-12-26,,https://sourceful.org/node/1,no",
    ].join("\n"),
  );
});
