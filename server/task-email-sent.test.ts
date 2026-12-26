/** Whether a volunteer hears that the task's email went out. Needs a migrated, throwaway Postgres on this machine. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, test } from "node:test";
import { eq, inArray, like, sql } from "drizzle-orm";

const host = new URL(process.env.POSTGRES_URL ?? "postgres://unset").hostname;
assert.ok(["localhost", "127.0.0.1"].includes(host), "Run this against a local database only.");

const run = randomBytes(4).toString("hex");
const address = (name: string) => `mailed-${name}-${run}@example.org`;
const password = randomBytes(16).toString("hex");

const mailSettings = ["EMAIL_PROVIDER", "RESEND_API_KEY", "AGENTMAIL_API_KEY", "AGENTMAIL_INBOX_ID", "TASK_EMAIL_ROUTE_SECRET"];
Object.assign(process.env, {
  HUMAN_CHECK: "off",
  VERCEL: "0",
  APP_BASE_URL: "https://example.org",
  SESSION_SECRET: randomBytes(32).toString("hex"),
  TASK_EMAIL_DOMAIN: "example.org",
});
// Not real keys. Every request stops below, so emails are kept instead of sent.
const secret = { TASK_EMAIL_ROUTE_SECRET: randomBytes(32).toString("hex") };
const resend = { ...secret, EMAIL_PROVIDER: "resend", RESEND_API_KEY: "re_not_a_key" };
const agentmail = {
  ...secret, EMAIL_PROVIDER: "agentmail", AGENTMAIL_API_KEY: "not_a_key", AGENTMAIL_INBOX_ID: "inbox@example.org",
};
function useMail(settings: Record<string, string>) {
  for (const name of mailSettings) delete process.env[name];
  Object.assign(process.env, settings);
}

const { createApp } = await import("./app");
const { getDb } = await import("./db");
const { hashPassword } = await import("./auth");
const { emailEvents, matchmakingProposals, matchmakingRuns, networkTasks, organizationMembers, organizations, users } =
  await import("@shared/schema");

const db = getDb()!;
const orgId = `mailed-${run}`;
const ids: Record<string, string> = {};
const mails: string[] = [];
type Answer = number | "takes it" | "connection lost";
/** What the mail service does with each email in turn. The last one goes for all that follow. */
let answers: Answer[] = [];
/** Runs while an email is on its way out. */
let meanwhile: () => Promise<void> = async () => {};
const realFetch = globalThis.fetch;
// The waits between tries at AgentMail, and the one-minute timer its client leaves behind, needn't hold up the tests.
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = ((fn: () => void, ms?: number, ...rest: unknown[]) => {
  if (ms === 1000 || ms === 2000) return realSetTimeout(fn, 1, ...rest);
  const timer = realSetTimeout(fn, ms, ...rest);
  return ms === 60_000 ? timer.unref() : timer;
}) as typeof setTimeout;
let server: Server;
let base: string;
let cookie = "";

before(async () => {
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return realFetch(input, init);
    assert.ok(["api.resend.com", "api.agentmail.to"].includes(url.hostname), url.hostname);
    const to = [JSON.parse(String(init?.body)).to].flat()[0];
    mails.push(to);
    await meanwhile();
    const said = answers.length > 1 ? answers.shift()! : answers[0]!;
    if (said === "connection lost") throw new TypeError("fetch failed");
    const id = `mail-${run}-${randomBytes(4).toString("hex")}`;
    if (said === "takes it") return Response.json({ id, message_id: id, thread_id: id });
    return Response.json({ name: "refused", statusCode: said, message: `Private words about ${to}` }, { status: said });
  };
  const passwordHash = await hashPassword(password);
  const rows = await db.insert(users).values(["owner", "ada", "ben"].map((name) => ({
    email: address(name), passwordHash, firstName: `${name}first`, lastName: `Last${run}`,
  }))).returning();
  for (const r of rows) ids[r.email.split("-")[1]!] = r.id;
  await db.insert(organizations).values({ id: orgId, name: orgId });
  await db.insert(organizationMembers).values({ organizationId: orgId, userId: ids.owner! });
  server = createServer(await createApp());
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const login = await call("POST", "/api/auth/login", { email: address("owner"), password });
  assert.equal(login.status, 200);
  cookie = login.cookie;
});

beforeEach(() => {
  mails.length = 0;
  answers = ["takes it"];
  meanwhile = async () => {};
  useMail(resend);
});

after(async () => {
  globalThis.fetch = realFetch;
  server?.close();
  server?.closeAllConnections();
  try {
    await db.delete(emailEvents).where(like(emailEvents.recipient, `%${run}@%`));
    await db.delete(networkTasks).where(eq(networkTasks.ownerUserId, ids.owner!));
    await db.delete(organizations).where(eq(organizations.id, orgId));
    await db.delete(users).where(inArray(users.id, Object.values(ids)));
  } finally {
    await (db.$client as unknown as { end(): Promise<void> }).end();
  }
});

async function call(method: string, path: string, body?: object) {
  const r = await fetch(base + path, {
    method, headers: { "Content-Type": "application/json", cookie }, body: body && JSON.stringify(body),
  });
  const text = await r.text();
  return { status: r.status, text, json: JSON.parse(text), cookie: (r.headers.get("set-cookie") ?? "").split(";")[0]! };
}

async function newTask(values: Partial<typeof networkTasks.$inferInsert> = {}) {
  const id = `T-${randomBytes(6).toString("hex")}`;
  await db.insert(networkTasks).values({
    id, organizationId: orgId, ownerUserId: ids.owner!, title: `Kelp ${run}`, description: "Count the kelp.", ...values,
  });
  return id;
}
async function offerTo(taskId: string, who: string) {
  const [matching] = await db.insert(matchmakingRuns)
    .values({ taskId, moduleId: "test", moduleVersion: "1", decision: "propose" }).returning();
  const token = randomBytes(32).toString("hex");
  await db.insert(matchmakingProposals).values({
    taskId, runId: matching!.id, candidateUserId: ids[who]!, token, expiresAt: new Date(Date.now() + 86_400_000),
  });
  return token;
}
const save = async (id: string, patch: object) => assert.equal((await call("PUT", `/api/tasks/${id}`, patch)).status, 200);
const accept = (token: string) => call("POST", `/api/matchmaking/offer/${token}/accept`);
/** What the page says when the link is opened, now or days later. */
async function opened(token: string) {
  const r = await call("GET", `/api/matchmaking/offer/${token}`);
  assert.equal(r.status, 200);
  return r.json.offer.taskEmailSent as boolean | undefined;
}
/** Says yes, and checks that opening the link again gives the same answer. */
async function yes(token: string) {
  const r = await accept(token);
  assert.equal(r.status, 200, r.text);
  assert.equal(await opened(token), r.json.taskEmailSent);
  return r.json.taskEmailSent as boolean | undefined;
}

test("the page hears yes or no, and nothing about whom, why or who posted the task", async () => {
  for (const said of ["takes it", 422] as const) {
    answers = [said];
    const id = await newTask();
    const token = await offerTo(id, "ada");
    assert.equal(await opened(token), undefined, "before the answer");
    const r = await accept(token);
    assert.deepEqual(r.json, { ok: true, taskId: id, taskEmailSent: said === "takes it" });
    const page = await call("GET", `/api/matchmaking/offer/${token}`);
    for (const word of ["@example.org", "ownerfirst", ids.owner!, "Private", "resend", "refused"]) {
      assert.ok(!page.text.includes(word), word);
    }
  }
});

const outcomes: [string, Record<string, string>, Answer[], boolean | undefined][] = [
  ["Resend takes it", resend, ["takes it"], true],
  ["Resend refuses it", resend, [422], false],
  ["Resend has had enough for now", resend, [429], false],
  ["Resend has trouble", resend, [500], undefined],
  ["the connection is lost", resend, ["connection lost"], undefined],
  ["email isn't set up", secret, [], false],
  ["there is no secret for the reply address", { EMAIL_PROVIDER: "resend", RESEND_API_KEY: "re_not_a_key" }, [], false],
  ["AgentMail takes it", agentmail, ["takes it"], true],
  ["AgentMail takes it at the third try", agentmail, [500, 429, "takes it"], true],
  ["AgentMail refuses it", agentmail, [400], false],
  ["AgentMail is busy each time", agentmail, [429, 429, 429], false],
  ["AgentMail has trouble, then refuses it", agentmail, [502, 400], undefined],
  ["AgentMail has trouble each time", agentmail, [500, 500, 500], undefined],
];
for (const [when, settings, says, expected] of outcomes) {
  test(`when ${when}, the yes counts and the page hears ${expected ?? "nothing"}`, async () => {
    useMail(settings);
    const tries = says.length;
    answers = [...says];
    const id = await newTask();
    assert.equal(await yes(await offerTo(id, "ada")), expected);
    assert.equal(mails.length, tries);
    const [task] = await db.select().from(networkTasks).where(eq(networkTasks.id, id));
    assert.deepEqual([task!.status, task!.assigneeUserId], ["open", ids.ada]);
  });
}

test("without an organization nothing goes out, and the page hears so", async () => {
  await db.delete(organizationMembers).where(eq(organizationMembers.userId, ids.owner!));
  try {
    assert.equal(await yes(await offerTo(await newTask({ organizationId: null }), "ada")), false);
    assert.equal(mails.length, 0);
  } finally {
    await db.insert(organizationMembers).values({ organizationId: orgId, userId: ids.owner! });
  }
});

test("an email that went to someone else doesn't count", async () => {
  const id = await newTask({ deliveryChannels: [{ kind: "email", address: address("contact") }] });
  await save(id, { status: "open" });
  await save(id, { status: "draft" });
  assert.deepEqual(mails, [address("contact")]);
  answers = [422];
  assert.equal(await yes(await offerTo(id, "ada")), false);

  // Nor does one to the volunteer who had it before.
  const other = await newTask();
  answers = ["takes it"];
  const adas = await offerTo(other, "ada");
  assert.equal(await yes(adas), true);
  await save(other, { status: "draft" });
  answers = [422];
  assert.equal(await yes(await offerTo(other, "ben")), false);
  assert.equal(await opened(adas), undefined, "the page says it isn't hers any more, and nothing about the email");
});

test("a task handed over by Telegram says nothing about the email", async () => {
  const id = await newTask({
    history: [{ kind: "handoff_telegram_sent", at: new Date().toISOString() }],
    externalRefs: [{ system: "telegram", id: "handoff:1" }],
  });
  answers = [422];
  assert.equal(await yes(await offerTo(id, "ada")), false);
});

test("while the email is on its way, a second press and a second tab hear nothing yet", async () => {
  const token = await offerTo(await newTask(), "ada");
  const seen: unknown[] = [];
  meanwhile = async () => {
    seen.push((await accept(token)).status, await opened(token));
  };
  assert.equal(await yes(token), true);
  assert.deepEqual(seen, [400, undefined]);
  assert.equal(mails.length, 1);
});

test("when the owner opens the task again and the email goes out after all, the page hears that", async () => {
  const id = await newTask();
  const token = await offerTo(id, "ada");
  answers = [422];
  assert.equal(await yes(token), false);
  await save(id, { status: "draft" });
  await save(id, { status: "open" });
  assert.equal(await opened(token), false);
  // The next one may have gone out, and nothing that follows can take that back.
  answers = [500, 422];
  for (let i = 0; i < 2; i++) {
    await save(id, { status: "draft" });
    await save(id, { status: "open" });
    assert.equal(await opened(token), undefined);
  }
  answers = ["takes it"];
  await save(id, { status: "draft" });
  await save(id, { status: "open" });
  assert.equal(await opened(token), true);
});

test("someone who was let go and says yes again hears what is true now", async () => {
  for (const first of ["takes it", 422, 500] as const) {
    mails.length = 0;
    answers = [first];
    const id = await newTask();
    const old = await offerTo(id, "ada");
    await yes(old);
    await save(id, { status: "draft" });
    await call("POST", `/api/tasks/${id}/submit-for-matching`);
    await db.delete(matchmakingProposals).where(sql`task_id = ${id} and status = 'pending'`);
    assert.equal(await opened(old), undefined, "it isn't theirs any more");

    const seen: unknown[] = [];
    const again = await offerTo(id, "ada");
    meanwhile = async () => void seen.push(await opened(again));
    answers = [422];
    assert.equal(await yes(again), first === "takes it" ? true : first === 422 ? false : undefined);
    // The first refusal says nothing about the email that is on its way now.
    assert.deepEqual(seen, first === "takes it" ? [] : [undefined]);
    meanwhile = async () => {};
  }
});

test("records from before this don't say enough about a failed email, but do about one that went out", async () => {
  const id = await newTask();
  const token = await offerTo(id, "ada");
  answers = [422];
  assert.equal(await yes(token), false);
  const about = sql`${emailEvents.payload}->>'taskId' = ${id}`;
  await db.update(emailEvents).set({ payload: { taskId: id } }).where(about);
  assert.equal(await opened(token), undefined);
  // Went out, and only the list of emails knows.
  await db.update(emailEvents).set({ status: "sent", payload: { taskId: id, provider: "resend", outboundId: "1" } }).where(about);
  assert.equal(await opened(token), true);
});

test("an email that went to an address the volunteer no longer has is one we can't tell about", async () => {
  const token = await offerTo(await newTask(), "ben");
  assert.equal(await yes(token), true);
  await db.update(users).set({ email: address("ben-new") }).where(eq(users.id, ids.ben!));
  try {
    assert.equal(await opened(token), undefined);
  } finally {
    await db.update(users).set({ email: address("ben") }).where(eq(users.id, ids.ben!));
  }
});

test("when our records can't be read, the yes still counts and the page still opens", async (t) => {
  const token = await offerTo(await newTask(), "ada");
  answers = [422];
  // Only in this process: other tests use the same database at the same time.
  const pool = db.$client as unknown as { query: (...args: any[]) => Promise<unknown> };
  const query = pool.query.bind(pool);
  t.mock.method(console, "error", () => {});
  let missed = 0;
  t.mock.method(pool, "query", async (...args: any[]) => {
    if (!/from "email_events"/.test(args[0]?.text)) return query(...args);
    missed++;
    throw new Error("no answer from the database");
  });
  assert.equal(await yes(token), undefined);
  assert.ok(missed > 0);
});
