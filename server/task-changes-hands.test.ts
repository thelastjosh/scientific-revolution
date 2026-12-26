/** A task that goes from one volunteer to the next. Needs a migrated, throwaway Postgres on this machine. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, test } from "node:test";
import { desc, eq, inArray, like, sql } from "drizzle-orm";
import { closedText } from "../client/src/features/match-offer/offer-text";
import { confirmedReplyText, unconfirmedReplyText } from "../client/src/features/dashboard/unconfirmed-reply";

const host = new URL(process.env.POSTGRES_URL ?? "postgres://unset").hostname;
assert.ok(["localhost", "127.0.0.1"].includes(host), "Run this against a local database only.");

const run = randomBytes(4).toString("hex");
const address = (name: string) => `hands-${name}-${run}@example.org`;
const password = randomBytes(16).toString("hex");
// The matcher weighs everyone in the database by the words they share with a task. Only people in this run have these.
const words = ["kelp", "tides", "maps", "boats"].map((w) => w + run);

for (const name of [
  "AGENTMAIL_API_KEY", "AGENTMAIL_INBOX_ID", "ONBOARDING_EMAIL_INBOX", "MATCHMAKER_MODULE_ID", "MATCHMAKER_RERUN_ON_DECLINE",
]) delete process.env[name];
Object.assign(process.env, {
  HUMAN_CHECK: "off",
  VERCEL: "0",
  SESSION_SECRET: randomBytes(32).toString("hex"),
  // Offers aren't emailed. The task itself is, and those requests stop below.
  MATCHMAKER_SKIP_EMAIL: "true",
  EMAIL_PROVIDER: "resend",
  RESEND_API_KEY: "re_not_a_key",
  TASK_EMAIL_DOMAIN: "example.org",
  TASK_EMAIL_ROUTE_SECRET: randomBytes(32).toString("hex"),
});

const { createApp } = await import("./app");
const { getDb } = await import("./db");
const { hashPassword } = await import("./auth");
const { applyInboundTaskEmailReply } = await import("./email/apply-inbound-task-email");
const {
  emailEvents, matchmakingProposals, matchmakingRuns, networkTasks, organizationMembers, organizations, users,
} = await import("@shared/schema");

const db = getDb()!;
const orgId = `hands-${run}`;
const ids: Record<string, string> = {};
const mails: { to: string; reply_to: string[] }[] = [];
/** Runs while the task's email is on its way out. */
let meanwhile: () => Promise<void> = async () => {};
const realFetch = globalThis.fetch;
let server: Server;
let base: string;
let cookie: string;

before(async () => {
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return realFetch(input, init);
    assert.equal(url.href, "https://api.resend.com/emails");
    mails.push(JSON.parse(String(init?.body)));
    const id = `mail-${run}-${randomBytes(4).toString("hex")}`;
    await meanwhile();
    return Response.json({ id });
  };
  const passwordHash = await hashPassword(password);
  const person = (name: string, skills: string[]) => ({
    email: address(name), passwordHash, firstName: `${name}first`, lastName: `Last${run}`, skillMarkdown: skills.join(" "),
  });
  const rows = await db.insert(users).values([
    person("owner", []), person("ada", words), person("ben", words.slice(0, 2)),
  ]).returning();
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
  meanwhile = async () => {};
});

after(async () => {
  globalThis.fetch = realFetch;
  server?.close();
  server?.closeAllConnections();
  try {
    await db.delete(emailEvents).where(like(emailEvents.recipient, `%${run}@%`));
    await db.delete(networkTasks).where(eq(networkTasks.organizationId, orgId));
    await db.delete(organizations).where(eq(organizations.id, orgId));
    await db.delete(users).where(inArray(users.id, Object.values(ids)));
  } finally {
    await (db.$client as unknown as { end(): Promise<void> }).end();
  }
});

async function call(method: string, path: string, body?: object) {
  const r = await fetch(base + path, {
    method, headers: { "Content-Type": "application/json", cookie: cookie ?? "" }, body: body && JSON.stringify(body),
  });
  return { status: r.status, json: await r.json() as any, cookie: (r.headers.get("set-cookie") ?? "").split(";")[0]! };
}

async function newTask(values: Partial<typeof networkTasks.$inferInsert> = {}) {
  const id = `T-${randomBytes(6).toString("hex")}`;
  await db.insert(networkTasks).values({
    id, organizationId: orgId, ownerUserId: ids.owner!, title: words.slice(0, 2).join(" "),
    description: words.slice(2).join(" "), ...values,
  });
  return id;
}
/** What the owner saves on their page. */
async function save(id: string, patch: object) {
  const r = await call("PUT", `/api/tasks/${id}`, patch);
  assert.equal(r.status, 200);
  return r.json.task;
}
const submit = (id: string) => call("POST", `/api/tasks/${id}/submit-for-matching`);
const accept = (token: string) => call("POST", `/api/matchmaking/offer/${token}/accept`);
const decline = (token: string) => call("POST", `/api/matchmaking/offer/${token}/decline`);
/** What the page behind an offer's link says once it's closed. */
async function offerPage(token: string) {
  const { proposal: { status, expiresAt }, taskEmailSent } = (await call("GET", `/api/matchmaking/offer/${token}`)).json.offer;
  return status === "pending" ? "" : closedText(status, expiresAt, taskEmailSent).join(" ");
}
async function newestOffer(taskId: string) {
  const [offer] = await db.select().from(matchmakingProposals).where(eq(matchmakingProposals.taskId, taskId))
    .orderBy(desc(matchmakingProposals.createdAt)).limit(1);
  return { token: offer!.token, who: offer!.candidateUserId };
}
/** Asks for a match, and says who it went to. */
async function offered(taskId: string, who: string) {
  const r = await submit(taskId);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const offer = await newestOffer(taskId);
  assert.equal(offer.who, ids[who]);
  return offer.token;
}
/** An offer made by hand, for when the matcher wouldn't pick this person. */
async function offerTo(taskId: string, who: string, values: Partial<typeof matchmakingProposals.$inferInsert> = {}) {
  const [matching] = await db.insert(matchmakingRuns)
    .values({ taskId, moduleId: "test", moduleVersion: "1", decision: "propose" }).returning();
  const token = randomBytes(32).toString("hex");
  await db.insert(matchmakingProposals).values({
    taskId, runId: matching!.id, candidateUserId: ids[who]!, token, expiresAt: new Date(Date.now() + 86_400_000), ...values,
  });
  return token;
}
async function stored(id: string) {
  const [task] = await db.select().from(networkTasks).where(eq(networkTasks.id, id));
  return {
    status: task!.status,
    holder: Object.keys(ids).find((name) => ids[name] === task!.assigneeUserId) ?? null,
    kinds: task!.history.map((h) => String(h.kind)),
  };
}
let replies = 0;
/** Writes back to the address in the task's email, and says how the reply was filed. */
async function reply(taskId: string, who: string, mail = mails.find((m) => m.to === address(who))!) {
  const n = `reply-${run}-${++replies}`;
  const r = await applyInboundTaskEmailReply({
    provider: "resend", externalEmailId: n, from: address(who), senderConfirmed: true, subject: "Re: Task",
    bodyText: "Hello", bodyHtml: null, messageIdForThread: n, recipientAddresses: mail.reply_to,
  });
  const [task] = await db.select().from(networkTasks).where(eq(networkTasks.id, taskId));
  const { kind, name } = task!.history.at(-1)!;
  assert.equal(r.routed, kind === "email_reply_received");
  return [kind, name];
}
const setAside = ["email_reply_unconfirmed", undefined];
const confirmed = (who: string) => ["email_reply_received", `${who}first Last${run}`];

test("when a volunteer drops out, someone else can take the task and gets its email", async () => {
  const id = await newTask();
  const adas = await offered(id, "ada");
  assert.equal((await accept(adas)).status, 200);
  assert.deepEqual(mails.map((m) => m.to), [address("ada")]);

  // A small edit costs nobody their task, and sends nothing.
  await save(id, { status: "draft", title: `${words[0]} ${words[1]} again` });
  assert.equal((await stored(id)).holder, "ada");
  assert.deepEqual(await reply(id, "ada"), confirmed("ada"));
  assert.match(await offerPage(adas), /we've sent you an email/);
  await save(id, { status: "open" });
  assert.equal((await stored(id)).holder, "ada");
  assert.equal(mails.length, 1);

  // A new match lets Ada go, right away.
  await save(id, { status: "draft" });
  const bens = await offered(id, "ben");
  assert.equal((await stored(id)).holder, null);
  assert.match(await offerPage(adas), /isn't with you any more/);
  assert.equal((await accept(adas)).status, 400, "the old link can't take it back");
  assert.deepEqual(await reply(id, "ada"), setAside);
  let task = (await call("GET", "/api/tasks")).json.tasks.find((t: { id: string }) => t.id === id);
  assert.match(confirmedReplyText(task.history)!, /Since then you asked for a new match, so it isn't theirs any more/);
  assert.match(unconfirmedReplyText(task.history)!, /couldn't confirm that it came from the person who had the task then/);

  assert.equal((await accept(bens)).status, 200);
  assert.deepEqual(mails.map((m) => m.to), [address("ada"), address("ben")]);
  assert.deepEqual(await stored(id), {
    status: "open", holder: "ben",
    kinds: [
      "match_accepted", "handoff_email_sent", "email_reply_received", "match_released", "email_reply_unconfirmed",
      "match_accepted", "handoff_email_sent",
    ],
  });
  assert.deepEqual(await reply(id, "ada"), setAside);
  assert.deepEqual(await reply(id, "ben"), confirmed("ben"));
  assert.match(await offerPage(bens), /we've sent you an email/);
  assert.match(await offerPage(adas), /isn't with you any more/);

  // The owner's page: Ada wrote while it was hers, so her name is there as before. Nothing names who was let go.
  task = (await call("GET", "/api/tasks")).json.tasks.find((t: { id: string }) => t.id === id);
  assert.doesNotMatch(confirmedReplyText(task.history)!, /Since then/);
  const released = task.history.find((h: { kind: string }) => h.kind === "match_released");
  assert.deepEqual(Object.keys(released).sort(), ["at", "kind"]);

  await save(id, { status: "draft" });
  await save(id, { status: "open" });
  assert.equal(mails.length, 2, "nobody gets it twice");
});

test("after a no the task goes on, but not back to someone who was let go", async () => {
  const id = await newTask();
  assert.equal((await accept(await offered(id, "ada"))).status, 200);
  await save(id, { status: "draft" });
  const bens = await offered(id, "ben");
  assert.equal((await decline(bens)).status, 200);
  const { matchmaking } = (await call("GET", `/api/tasks/${id}/matchmaking`)).json;
  assert.deepEqual([matchmaking.waitingForMatch, matchmaking.lastOffer], [true, "declined"]);
  assert.equal((await submit(id)).json.decision, "wait");
  assert.equal((await stored(id)).holder, null);
});

test("when there is nobody else, the owner isn't told that someone said yes to the last offer", async () => {
  const id = await newTask();
  await decline(await offered(id, "ada"));
  assert.equal((await accept((await newestOffer(id)).token)).status, 200);
  await save(id, { status: "draft" });
  const matching = async () => (await call("GET", `/api/tasks/${id}/matchmaking`)).json.matchmaking.lastOffer;
  assert.equal(await matching(), "accepted");
  assert.equal((await submit(id)).json.decision, "wait");
  assert.equal(await matching(), null);
  assert.equal((await stored(id)).holder, null);
});

test("a task that got stuck before this works: the offer that is out can be accepted", async () => {
  const id = await newTask();
  const adas = await offered(id, "ada");
  await accept(adas);
  await save(id, { status: "draft" });
  // As earlier versions left it: an offer to someone else, and the task still with Ada. Their notes didn't say whose the email was.
  await db.update(networkTasks).set({
    history: sql`(SELECT jsonb_agg(h - 'assigneeUserId') FROM jsonb_array_elements(${networkTasks.history}) h)`,
  }).where(eq(networkTasks.id, id));
  const bens = await offerTo(id, "ben");
  assert.equal((await submit(id)).status, 409, "there is still time to answer");
  assert.deepEqual(await reply(id, "ada"), confirmed("ada"));
  assert.equal((await accept(bens)).status, 200);
  assert.deepEqual(mails.map((m) => m.to), [address("ada"), address("ben")]);
  assert.equal((await stored(id)).holder, "ben");
  assert.deepEqual((await stored(id)).kinds.slice(-3), ["match_released", "match_accepted", "handoff_email_sent"]);
  assert.deepEqual(await reply(id, "ada"), setAside);
  assert.deepEqual(await reply(id, "ben"), confirmed("ben"));
  assert.match(await offerPage(adas), /isn't with you any more/);
});

test("a stuck task whose offer ran out or was turned down can go to someone else", async () => {
  for (const how of ["ran out", "turned down"]) {
    const id = await newTask();
    await accept(await offered(id, "ada"));
    await save(id, { status: "draft" });
    if (how === "ran out") {
      await offerTo(id, "ben", { expiresAt: new Date(Date.now() - 1000) });
      await offered(id, "ben");
    } else {
      await decline(await offerTo(id, "owner"));
    }
    const next = await newestOffer(id);
    assert.equal(next.who, ids.ben, how);
    assert.equal((await stored(id)).holder, null, how);
    assert.equal((await accept(next.token)).status, 200, how);
  }
});

test("an offer from before someone said yes can't take the task from them", async () => {
  const id = await newTask();
  const [early, adas] = [await offerTo(id, "ben"), await offerTo(id, "ada")];
  assert.equal((await accept(adas)).status, 200);
  await save(id, { status: "draft" });
  assert.equal((await accept(early)).status, 409);
  assert.equal((await stored(id)).holder, "ada");
});

test("two people who say yes at nearly the same time: one gets the task, and one email goes out", async () => {
  for (let round = 0; round < 5; round++) {
    mails.length = 0;
    const id = await newTask();
    await accept(await offered(id, "ada"));
    await save(id, { status: "draft" });
    const tokens = [await offered(id, "ben"), await offerTo(id, "ben"), await offerTo(id, "ada")];
    const answers = await Promise.all(tokens.map(accept));
    assert.deepEqual(answers.map((r) => r.status).sort(), [200, 409, 409]);
    const { holder, kinds } = await stored(id);
    assert.equal(holder, answers[2]!.status === 200 ? "ada" : "ben");
    assert.equal(kinds.filter((k) => k === "match_accepted").length, 2);
    // Ada has had it already.
    assert.deepEqual(mails.map((m) => m.to), [address("ada"), address("ben")].slice(0, holder === "ada" ? 1 : 2));
  }
});

test("someone who was let go and says yes again has the task again, with the email they had", async () => {
  const id = await newTask();
  const first = await offered(id, "ada");
  await accept(first);
  await save(id, { status: "draft" });
  await accept(await offered(id, "ben"));
  await save(id, { status: "draft" });
  assert.equal((await submit(id)).json.decision, "wait", "neither is asked again by the matcher");
  assert.equal((await accept(await offerTo(id, "ada"))).status, 200);
  assert.equal((await stored(id)).holder, "ada");
  assert.deepEqual(mails.map((m) => m.to), [address("ada"), address("ben")]);
  assert.deepEqual(await reply(id, "ben"), setAside);
  assert.deepEqual(await reply(id, "ada"), confirmed("ada"));
  assert.match(await offerPage(first), /we've sent you an email/);
});

test("a new match while the first email is still on its way out doesn't cost the next volunteer theirs", async () => {
  const id = await newTask();
  const adas = await offered(id, "ada");
  let bens = "";
  meanwhile = async () => {
    meanwhile = async () => {};
    await save(id, { status: "draft" });
    bens = await offered(id, "ben");
  };
  assert.equal((await accept(adas)).status, 200);
  assert.deepEqual(await reply(id, "ada"), setAside);
  assert.equal((await accept(bens)).status, 200);
  assert.deepEqual(mails.map((m) => m.to), [address("ada"), address("ben")]);
  assert.deepEqual(await reply(id, "ben"), confirmed("ben"));
});

test("a task sent to a notify address goes there once, and to a volunteer who takes it on later", async () => {
  const id = await newTask({ deliveryChannels: [{ kind: "email", address: address("contact") }] });
  await save(id, { status: "open" });
  await save(id, { status: "draft" });
  await save(id, { status: "open" });
  assert.deepEqual(mails.map((m) => m.to), [address("contact")]);
  assert.deepEqual(await reply(id, "contact"), ["email_reply_received", undefined]);

  await save(id, { status: "draft" });
  assert.equal((await accept(await offered(id, "ada"))).status, 200);
  assert.deepEqual(mails.map((m) => m.to), [address("contact"), address("ada")]);
  assert.deepEqual(await reply(id, "ada"), confirmed("ada"));
  assert.deepEqual(await reply(id, "contact"), ["email_reply_received", undefined], "they didn't drop out");
  const { history } = (await call("GET", "/api/tasks")).json.tasks.find((t: { id: string }) => t.id === id);
  const note = confirmedReplyText(history)!;
  assert.match(note, /This page doesn't show who it was\..* and may not be from the person who said yes\./);
  assert.doesNotMatch(note, /ada|contact|@/, "nobody is named");

  // Let go again with nobody new, the owner opens it for the contact, who has it already.
  await save(id, { status: "draft" });
  await submit(id);
  await save(id, { status: "archived" });
  await save(id, { status: "open" });
  assert.equal(mails.length, 2);
  assert.deepEqual(await reply(id, "contact"), ["email_reply_received", undefined]);
  assert.deepEqual(await reply(id, "ada"), setAside);
});

const notify = (who: string) => ({ deliveryChannels: [{ kind: "email", address: address(who) }] });

test("the contact's replies count while they are the notify address, also on a task from before this", async () => {
  const id = await newTask(notify("contact"));
  await save(id, { status: "open" });
  await save(id, { status: "draft" });
  // On earlier versions the contact had used up the one email, and no note said whom it was for.
  await db.update(networkTasks).set({
    history: sql`(SELECT jsonb_agg(h - 'assigneeUserId') FROM jsonb_array_elements(${networkTasks.history}) h)
      || ${JSON.stringify([{ kind: "match_accepted", at: new Date().toISOString(), candidateUserId: ids.ada }])}::jsonb`,
    assigneeUserId: ids.ada!, status: "open",
  }).where(eq(networkTasks.id, id));
  assert.deepEqual(await reply(id, "contact"), ["email_reply_received", undefined]);

  await save(id, notify("ben"));
  assert.deepEqual(await reply(id, "contact"), setAside, "the owner took them off the task");
  assert.deepEqual(await reply(id, "ben", mails[0]), setAside, "we never wrote to them");
  await save(id, { deliveryChannels: [] });
  assert.deepEqual(await reply(id, "contact"), setAside);
});

test("someone who was let go is out, also when they are the notify address", async () => {
  const id = await newTask(notify("ada"));
  await save(id, { status: "open" });
  await save(id, { status: "draft" });
  assert.equal((await accept(await offered(id, "ada"))).status, 200);
  assert.deepEqual(await reply(id, "ada"), confirmed("ada"));

  await save(id, { status: "draft" });
  const bens = await offered(id, "ben");
  assert.deepEqual(await reply(id, "ada"), setAside, "while the task is out with someone else");
  assert.equal((await accept(bens)).status, 200);
  assert.deepEqual(await reply(id, "ada"), setAside, "once someone else has it");
  assert.deepEqual(await reply(id, "ben"), confirmed("ben"));

  // The owner ends up opening it without a volunteer, so it is with the notify address again.
  await save(id, { status: "draft" });
  await submit(id);
  assert.equal((await stored(id)).holder, null);
  assert.deepEqual(await reply(id, "ada"), setAside);
  await save(id, { status: "open" });
  assert.deepEqual(await reply(id, "ada"), ["email_reply_received", undefined]);
  assert.deepEqual(await reply(id, "ben"), setAside);
});
