/**
 * Sourceful has one name, and one sentence that says what it is. Older names that other programs depend on, such as
 * X-Sail-Signature, stay where they are. Needs a migrated, throwaway Postgres on this machine.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, test } from "node:test";
import { eq, inArray } from "drizzle-orm";

const host = new URL(process.env.POSTGRES_URL ?? "postgres://unset").hostname;
assert.ok(["localhost", "127.0.0.1"].includes(host), "Run this against a local database only.");

delete process.env.MATCHMAKER_SKIP_EMAIL;
// Not a real key. Every request stops in the test, so the email is kept instead of sent.
Object.assign(process.env, { EMAIL_PROVIDER: "resend", RESEND_API_KEY: "re_not_a_key" });

const { getDb } = await import("./db");
const { adminSendTestEmail } = await import("./admin-member-notify-service");
const { getCommTemplatesForOrg } = await import("./network-templates-service");
const { readPublicPage } = await import("./public-page");
const { SOURCEFUL_ABOUT_TEXT } = await import("@shared/onboarding-opening");
const { adminEvents, emailEvents, users } = await import("@shared/schema");

const db = getDb()!;
const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const OLD_NAME = /\bSail\b|Scientific[ -]?Revolution|\bSR\b/i;

after(async () => {
  await (db.$client as unknown as { end(): Promise<void> }).end();
});

test("none of the older names are left in these files", () => {
  for (const file of [
    "client/index.html",
    "client/public/llms.txt",
    "client/public/agents.md",
    "server/admin-member-notify-service.ts",
    "server/network-templates-service.ts",
    "server/public-page.ts",
  ]) assert.doesNotMatch(read(file), OLD_NAME, file);
});

test("links, search engines, llms.txt, emails and the first page say what Sourceful is in the same words", () => {
  const page = read("client/index.html");
  const said = ['name="description"', 'property="og:description"', 'name="twitter:description"'].map((name) => {
    const found = [...page.matchAll(new RegExp(`<meta ${name} content="([^"]+)"`, "g"))];
    assert.equal(found.length, 1, name);
    return found[0]![1]!;
  });
  assert.equal(new Set(said).size, 1);
  assert.ok(read("client/public/llms.txt").startsWith(`# Sourceful\n\n> ${said[0]} `));
  // Our emails start with the same words.
  const inEmails = read("server/email/onboarding-email-service.ts").match(/WHAT_SOURCEFUL_IS = "([^"]+)"/)?.[1];
  assert.ok(inEmails && said[0]!.startsWith(`Sourceful is ${inEmails}`));
  // So does the first page, which has less room.
  const [whatItIs, ...howItWorks] = SOURCEFUL_ABOUT_TEXT.split(". ");
  assert.ok(whatItIs!.length > 60 && `Sourceful is ${inEmails} `.startsWith(`${whatItIs} `), whatItIs);
  assert.equal(howItWorks.length, 1);
  // Search engines cut off longer ones.
  assert.ok(said[0]!.length <= 160, `${said[0]!.length} characters`);
});

test("an organization's agent gets the same fields, with our name in them", async () => {
  const words = await getCommTemplatesForOrg("no-such-organization");
  assert.deepEqual(Object.keys(words), [
    "organizationId", "brandName", "productName", "firstContactEmail", "coldInboundAutoReplySnippet", "trustFooter",
  ]);
  assert.deepEqual(Object.keys(words.firstContactEmail), ["subjectPattern", "openingLine", "replyExpectation"]);
  assert.equal(words.productName, "Sourceful");
  assert.doesNotMatch(JSON.stringify(words), OLD_NAME);
});

test("a site we open a link on hears that we're Sourceful", async () => {
  let agent: string | undefined;
  const site = createServer((req, res) => {
    agent = req.headers["user-agent"];
    res.setHeader("Content-Type", "text/html").end("<p>Hello</p>");
  });
  await new Promise<void>((done) => site.listen(0, "127.0.0.1", done));
  try {
    await readPublicPage(`http://127.0.0.1:${(site.address() as AddressInfo).port}/`, { isAllowed: () => true });
  } finally {
    site.close();
  }
  assert.equal(agent, "Mozilla/5.0 (compatible; Sourceful/1.0; +https://sourceful.org)");
});

test("the admins' test email says Sourceful", async () => {
  const run = randomBytes(4).toString("hex");
  const people = await db.insert(users).values(["admin", "member"].map((who) => ({
    email: `product-name-${who}-${run}@example.org`, passwordHash: "unused", firstName: "Maya", lastName: "Writer",
  }))).returning();
  const [admin, member] = people as [typeof people[0], typeof people[0]];
  const mails: { subject: string; html: string }[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    assert.equal(input instanceof Request ? input.url : String(input), "https://api.resend.com/emails");
    mails.push(JSON.parse(String(init?.body)));
    return Response.json({ id: `product-name-${run}` });
  };
  try {
    assert.equal((await adminSendTestEmail({ targetUserId: member.id, actorUserId: admin.id })).ok, true);
    assert.equal(mails.length, 1);
    assert.equal(mails[0]!.subject, "[Sourceful] Admin test email");
    assert.match(mails[0]!.html, /test email from Sourceful/);
    assert.doesNotMatch(JSON.stringify(mails[0]), OLD_NAME);
  } finally {
    globalThis.fetch = realFetch;
    await db.delete(emailEvents).where(eq(emailEvents.recipient, member.email));
    await db.delete(adminEvents).where(eq(adminEvents.actorUserId, admin.id));
    await db.delete(users).where(inArray(users.id, [admin.id, member.id]));
  }
});
