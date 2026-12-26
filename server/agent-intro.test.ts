/** What an agent reads after it introduces someone, on /agents and through the API. Needs a migrated, throwaway Postgres on this machine. */
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { and, eq, gte, like } from "drizzle-orm";
import { AGENT_INTRO_PATH } from "@shared/agent-intro";
import type { HumanCheckChallenge } from "@shared/human-check";
import {
  checkIntroduction,
  emptyIntro,
  IntroNotSent,
  sendIntroduction,
  type IntroForm,
} from "../client/src/lib/agent-intro-form";

const host = new URL(process.env.POSTGRES_URL ?? "postgres://unset").hostname;
assert.ok(["localhost", "127.0.0.1"].includes(host), "Run this against a local database only.");
for (const name of ["AGENTMAIL_API_KEY", "AGENTMAIL_INBOX_ID", "ONBOARDING_EMAIL_INBOX"]) delete process.env[name];
Object.assign(process.env, {
  SESSION_SECRET: randomBytes(32).toString("hex"),
  EMAIL_PROVIDER: "resend",
  RESEND_API_KEY: "re_not_a_key",
});

const { createApp } = await import("./app");
const { formatInviteContextBlock } = await import("./prompts/onboarding/format-invite-block");
const { getDb } = await import("./db");
const { introAnswer } = await import("./agents/agent-intro-service");
const { emailEvents, onboardingInvites, users } = await import("@shared/schema");

const run = randomBytes(4).toString("hex");
const address = (name: string) => `${name}-${run}@example.org`;
const db = getDb()!;
const realFetch = globalThis.fetch;
const emails: string[] = [];
let mail: () => Promise<Response>;
const mailWorks = async () => Response.json({ id: `mail-${emails.length}` });
let server: Server;
let base: string;

const about = "Ana runs a repair café and would like to help with public data.";
const body = (name: string) => ({
  agent: { name: "Maya's assistant" },
  person: { firstName: "Ana", email: address(name) },
  about,
  personAskedForThis: true,
});
const form = (name: string, more: Partial<IntroForm> = {}): IntroForm => ({
  ...emptyIntro, agentName: "Maya's assistant", firstName: "Ana", email: address(name), about, asked: true, ...more,
});

async function proof(): Promise<string> {
  // The guide's steps, one by one, the way an agent would follow them.
  const r = await realFetch(`${base}/api/human-check/challenge`);
  const { algorithm, challenge, salt, signature } = (await r.json()) as HumanCheckChallenge;
  let number = 0;
  while (sha256(salt + number) !== challenge) number += 1;
  return btoa(JSON.stringify({ algorithm, challenge, number, salt, signature }));
}

async function post(sent: object) {
  const r = await realFetch(base + AGENT_INTRO_PATH, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(sent),
  });
  const headers = Object.fromEntries(Array.from(r.headers).filter(([name]) => name !== "date"));
  return { status: r.status, headers, json: (await r.json()) as Record<string, any> };
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

const invitesFor = (name: string) =>
  db.select().from(onboardingInvites).where(like(onboardingInvites.email, address(name)));

before(async () => {
  introAnswer.afterMs = 0;
  mail = mailWorks;
  const app = await createApp();
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", resolve);
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  // The page's requests go to our server, and emails stay here.
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.startsWith("/")) return realFetch(base + url, init);
    assert.ok(url.startsWith("https://api.resend.com"), url);
    emails.push(String(init?.body));
    return mail();
  };
});

after(async () => {
  globalThis.fetch = realFetch;
  await db.delete(emailEvents).where(like(emailEvents.recipient, `%-${run}@example.org`));
  await db.delete(onboardingInvites).where(like(onboardingInvites.email, `%-${run}@example.org`));
  await db.delete(users).where(like(users.email, `%-${run}@example.org`));
  await new Promise((resolve) => server.close(resolve));
});

test("an agent reads which fields to fix, in words and as a list, and nothing is sent", async () => {
  const r = await post({
    ...body("fix"), person: { firstName: "Ana", email: "ana@example" }, about: "Kind.",
    links: ["linkedin.com/in/ana", "my site"], proofOfWork: await proof(),
  });
  assert.equal(r.status, 400);
  const email = "This needs to be a full email address, like ana@example.org.";
  const link = "This isn't a web address we can read. Write it like https://example.org/ana.";
  assert.deepEqual(r.json.fields, [
    { field: "person.email", message: email },
    { field: "about", message: "This is a little short. Use at least 40 characters." },
    { field: "links.1", message: link },
  ]);
  assert.equal(
    r.json.message,
    `This introduction wasn't sent, because a few things need another look. person.email: ${email} about: This is a little short. Use at least 40 characters. links.1: ${link} Then send it again with a fresh proofOfWork. See GET /api/agents for the shape.`,
  );
  // The shape and the words from before, for agents that read these.
  assert.deepEqual(r.json.issues, {
    formErrors: [],
    fieldErrors: {
      person: ["Invalid email"], about: ["String must contain at least 40 character(s)"], links: ["Invalid url"],
    },
  });
  assert.equal(emails.length, 0);
});

test("every other mistake has its own sentence", async () => {
  const wrong = async (more: object) => (await post({ ...body("wrong"), ...more, proofOfWork: await proof() })).json.fields;
  assert.deepEqual(await wrong({ agent: { name: " ", operator: null }, person: undefined, personAskedForThis: "yes" }), [
    { field: "agent.name", message: "This is missing. Please add it." },
    { field: "agent.operator", message: "This should be text. If it's optional, you can also leave it out." },
    { field: "person", message: "This is missing. Please add it." },
    { field: "personAskedForThis", message: "This has to be true. Please only introduce someone who asked you to." },
  ]);
  assert.deepEqual(await wrong({ agent: { name: "www.example.org" }, about: "a".repeat(4001), links: "example.org" }), [
    { field: "agent.name", message: "Please leave links out of the agent's name." },
    { field: "about", message: "This is too long. Keep it to 4,000 characters or fewer." },
    { field: "links", message: "This should be a list. If it's optional, you can also leave it out." },
  ]);
  assert.deepEqual(await wrong({ links: ["a", "b", "c", "d", "e", "f"] }), [
    { field: "links", message: "That's too many. Keep it to 5." },
  ]);
  for (const more of [{ about: `${about}\0` }, { hopes: "a\0b" }, { opportunity: "a\0b" }, { links: ["https://example.org/a\0b"] }]) {
    const [problem, ...others] = await wrong(more);
    assert.match(problem.message, /hidden character/, JSON.stringify(more));
    assert.equal(others.length, 0);
  }
  // A number is not a page, and the limit counts what they wrote.
  const problem = "This isn't a web address we can read. Write it like https://example.org/ana.";
  assert.deepEqual(await wrong({ links: ["1.", "2024", "5551234", "3.5", "192.0.2.1"] }),
    [0, 1, 2, 3, 4].map((n) => ({ field: `links.${n}`, message: problem })));
  const long = (length: number) => "example.org/".padEnd(length, "a");
  assert.deepEqual(await wrong({ links: [long(500), long(501)] }), [
    { field: "links.1", message: "This is too long. Keep it to 500 characters or fewer." },
  ]);
  assert.equal(emails.length, 0);
});

test("without a fresh proof, an agent hears only that", async () => {
  const used = await proof();
  assert.equal((await post({ proofOfWork: used })).json.fields[0].field, "agent");
  for (const proofOfWork of [undefined, "no", used]) {
    const r = await post({ ...body("proof"), about: "", proofOfWork });
    assert.equal(r.status, 400);
    assert.match(r.json.message, /^Please include a fresh proofOfWork/);
    assert.deepEqual(r.json.fields, [{ field: "proofOfWork", message: r.json.message }]);
    assert.equal(r.json.issues, undefined);
  }
});

test("links go through with or without https://, and as they were written", async () => {
  const links = ["linkedin.com/in/ana", "https://example.org/a?b=c", "example.org:8080/cv", "HTTP://example.org", "bücher.example"];
  const r = await post({ ...body("links"), links, proofOfWork: await proof() });
  assert.equal(r.status, 202, JSON.stringify(r.json));
  assert.deepEqual(Object.keys(r.json).sort(), ["message", "status"]);
  const [invite] = await invitesFor("links");
  assert.ok(
    invite!.researchSummary!.endsWith(
      "Links:\n- https://linkedin.com/in/ana\n- https://example.org/a?b=c\n- https://example.org:8080/cv\n- HTTP://example.org\n- https://bücher.example",
    ),
    invite!.researchSummary!,
  );
  assert.equal(emails.length, 1);
});

const eventsFor = (name: string) =>
  db.select().from(emailEvents).where(eq(emailEvents.recipient, address(name))).orderBy(emailEvents.createdAt);

test("every accepted introduction gets one answer, and one email a day", async (t) => {
  t.after(() => {
    mail = mailWorks;
    introAnswer.afterMs = 0;
  });
  await db.insert(users).values({ email: address("member"), passwordHash: "not a hash", firstName: "Ana", lastName: "Silva" });
  introAnswer.afterMs = 400;
  const answers: Record<string, unknown>[] = [];
  const send = async (name: string, more: object = {}) => {
    const sent = { ...body(name), ...more, proofOfWork: await proof() };
    const start = performance.now();
    const answer = await post(sent);
    // Timers may fire a moment early.
    assert.ok(performance.now() - start >= 395, name);
    answers.push(answer);
  };
  const before = emails.length;

  await send("again");
  await send("again", { about: `${about} She also speaks Welsh.` });
  await send("again", { person: { firstName: "Ana", email: address("again").toUpperCase() } });
  assert.equal(emails.length, before + 1);
  const invites = await invitesFor("again");
  assert.equal(invites.length, 1);
  assert.ok(!invites[0]!.researchSummary!.includes("Welsh"), "the first notes stay");
  assert.deepEqual((await eventsFor("again")).map((e) => [e.status, e.inviteToken]), [
    ["sent", invites[0]!.token], ["skipped", null], ["skipped", null],
  ]);

  await send("member");
  assert.equal(emails.length, before + 2);

  // The mail service says no, or can't be reached. The invite goes, so the next introduction sends an email.
  for (const [name, trouble] of [
    ["refused", async () => Response.json({ name: "validation_error", message: "No." }, { status: 422 })],
    ["unreachable", async () => { throw new TypeError("fetch failed"); }],
  ] as const) {
    mail = trouble;
    await send(name);
    assert.equal((await invitesFor(name)).length, 0);
    assert.deepEqual((await eventsFor(name)).map((e) => e.status), ["skipped"]);
    mail = mailWorks;
    await send(name);
    assert.equal((await invitesFor(name)).length, 1);
  }

  assert.equal((answers[0] as { status: number }).status, 202);
  for (const answer of answers) assert.deepEqual(answer, answers[0]);
});

test("when the hour is full, or there's no email, everyone hears the same", async (t) => {
  const key = process.env.RESEND_API_KEY;
  t.after(() => {
    process.env.RESEND_API_KEY = key;
  });
  const send = async (name: string) => post({ ...body(name), proofOfWork: await proof() });
  assert.equal((await send("early")).status, 202);
  const before = emails.length;

  // Every introduction counts towards the hour, a second one for the same person too.
  const inLastHour = await db.$count(emailEvents, and(eq(emailEvents.emailType, "agent_intro"), gte(emailEvents.createdAt, new Date(Date.now() - 3_600_000))));
  await db.insert(emailEvents).values(Array.from({ length: 59 - inLastHour }, () => ({
    emailType: "agent_intro", recipient: address("full"), subject: "Full", status: "skipped",
  })));
  assert.equal((await send("early")).status, 202);
  const full = await send("early");
  assert.equal(full.status, 429);
  assert.match(full.json.message, /try again in an hour/);
  assert.deepEqual(await send("late"), full);
  await db.delete(emailEvents).where(eq(emailEvents.recipient, address("full")));

  delete process.env.RESEND_API_KEY;
  const none = await send("early");
  assert.equal(none.status, 503);
  assert.deepEqual(await send("late"), none);
  assert.equal(emails.length, before);
  assert.equal((await invitesFor("late")).length, 0);
});

test("a last name goes into the notes to check, for the interviewer and the person, and not into the email", async () => {
  const send = async (name: string, lastName?: string) => {
    const sent = { ...body(name), person: { ...body(name).person, lastName }, proofOfWork: await proof() };
    const r = await post(sent);
    assert.equal(r.status, 202, JSON.stringify(r.json));
    assert.ok(!JSON.stringify(r.json).includes("Silva"));
    return (await invitesFor(name))[0]!;
  };
  const top = `Shared by an AI agent, "Maya's assistant", on ${new Date().toISOString().slice(0, 10)}. The person hasn't confirmed any of this yet.`;
  const rest = `About them, in the agent's words:\n${about}`;
  const before = emails.length;

  const named = await send("named", " da\n\nSilva ");
  assert.equal(named.researchSummary, `${top}\n\nTheir last name, from the agent: da Silva\n\n${rest}`);
  assert.equal(named.firstName, "Ana");
  const told = formatInviteContextBlock(named).split("\n<invite>\n")[1]!.split("\n</invite>\n")[0]!;
  assert.equal(JSON.parse(told).notes, named.researchSummary);
  const page = await realFetch(`${base}/api/onboarding/bootstrap?invite=${named.token}`);
  assert.equal(((await page.json()) as Record<string, any>).inviteProfile.researchSummary, named.researchSummary);

  assert.equal((await send("no-last-name")).researchSummary, `${top}\n\n${rest}`);
  assert.equal((await send("blank-last-name", " ")).researchSummary, `${top}\n\n${rest}`);
  assert.equal(emails.length, before + 3);
  for (const email of emails.slice(before)) assert.ok(email.includes("Hi Ana,") && !email.includes("Silva"), email);
});

test("a name with a web address in it is refused, first or last", async () => {
  const before = emails.length;
  const message = "Please leave links out of the name.";
  for (const link of ["https://example.org", "Silva www.example.org"]) {
    const person = { firstName: link, lastName: link, email: address("link-name") };
    const r = await post({ ...body("link-name"), person, proofOfWork: await proof() });
    assert.equal(r.status, 400);
    assert.deepEqual(r.json.fields, [{ field: "person.firstName", message }, { field: "person.lastName", message }]);
    assert.deepEqual(checkIntroduction(form("link-name", { lastName: link }))!.fields, { lastName: message });
  }
  assert.equal(emails.length, before);
  assert.equal((await invitesFor("link-name")).length, 0);
});

test("the form says what to fix before it sends anything", () => {
  assert.equal(checkIntroduction(form("ok")), null);
  assert.equal(checkIntroduction(form("ok", { links: "a.org, b.org\nhttps://c.org; d.org/e,f e.org" })), null);
  for (const links of ["1. a.org\n2. b.org\n3) c.org", "- a.org\n* b.org\n• c.org\n- d.org", "a.org/".padEnd(500, "a")]) {
    assert.equal(checkIntroduction(form("ok", { links })), null, links);
  }
  assert.deepEqual(Object.keys(checkIntroduction(form("ok", { links: "a.org 2024" }))!.fields), ["links"]);
  assert.deepEqual(checkIntroduction(emptyIntro)!.fields, {
    agentName: "This is missing. Please add it.",
    firstName: "This is missing. Please add it.",
    email: "This needs to be a full email address, like ana@example.org.",
    about: "This is a little short. Use at least 40 characters.",
    asked: "Please only introduce someone who asked you to. If they did, tick this box.",
  });
  assert.deepEqual(checkIntroduction(form("ok", { links: "a.org b.org c.org d.org e.org f.org" }))!.fields, {
    links: "That's too many. Keep it to 5.",
  });
  const web = "This isn't a web address we can read. Write it like https://example.org/ana.";
  assert.deepEqual(checkIntroduction(form("ok", { links: "a.org linkedin ana@example.org" }))!.fields, {
    links: `linkedin: ${web} ana@example.org: ${web}`,
  });
});

test("the form sends an introduction, and passes on why one can't be sent", async (t) => {
  const says = (message: string, fields = {}) => (e: unknown) => {
    assert.ok(e instanceof IntroNotSent, String(e));
    assert.deepEqual([e.message, e.fields], [message, fields]);
    return true;
  };
  const before = emails.length;
  assert.equal((await sendIntroduction(form("form", { links: "linkedin.com/in/ana," }))).status, "accepted");
  assert.equal(emails.length, before + 1);
  assert.ok((await invitesFor("form"))[0]!.researchSummary!.endsWith("- https://linkedin.com/in/ana"));
  // A second time is as welcome, and doesn't send a second email.
  assert.equal((await sendIntroduction(form("form"))).status, "accepted");
  assert.equal(emails.length, before + 1);
  // A field that the server refuses is named the same way, here from a page that didn't check first.
  await assert.rejects(
    sendIntroduction(form("form", { hopes: "a".repeat(1501) })),
    says("This wasn't sent yet. Please check:", { hopes: "This is too long. Keep it to 1,500 characters or fewer." }),
  );

  const quickCheck = { algorithm: "SHA-256", challenge: sha256("salt0"), salt: "salt", maxnumber: 0, signature: "" };
  const answers = (status: number, answer: string) =>
    t.mock.method(globalThis, "fetch", async (input: string) =>
      input === AGENT_INTRO_PATH ? new Response(answer, { status }) : Response.json(quickCheck));
  const otherwise = "We couldn't send this introduction. Please try again in a moment.";
  for (const [status, answer, message] of [
    [400, '{"message":"x","fields":[{"field":"proofOfWork","message":"x"}]}', "The check behind this form ran out, so this wasn't sent. Please send it again."],
    [400, '{"fields":[null,{"field":"constructor","message":"x"}]}', otherwise],
    [200, "<html>Sign in to the Wi-Fi</html>", otherwise],
    [500, "FUNCTION_INVOCATION_FAILED", otherwise],
  ] as const) {
    answers(status, answer);
    await assert.rejects(sendIntroduction(form("form")), says(message));
  }
  t.mock.method(globalThis, "fetch", async () => {
    throw new TypeError("Failed to fetch");
  });
  await assert.rejects(sendIntroduction(form("form")), { message: "We couldn't reach Sourceful. Check your connection, then try again." });
});
