/** A task whose message went out, but whose own note about it couldn't be saved. Needs a migrated, throwaway Postgres on this machine. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, afterEach, before, beforeEach, mock, test } from "node:test";
import { eq, inArray, like, sql } from "drizzle-orm";

const host = new URL(process.env.POSTGRES_URL ?? "postgres://unset").hostname;
assert.ok(["localhost", "127.0.0.1"].includes(host), "Run this against a local database only.");

const run = randomBytes(4).toString("hex");
const address = (name: string) => `missed-${name}-${run}@example.org`;
const password = randomBytes(16).toString("hex");
const chatId = "1234567890";

for (const name of ["AGENTMAIL_API_KEY", "AGENTMAIL_INBOX_ID", "ONBOARDING_EMAIL_INBOX"]) delete process.env[name];
Object.assign(process.env, {
  HUMAN_CHECK: "off",
  VERCEL: "0",
  SESSION_SECRET: randomBytes(32).toString("hex"),
  // Offers aren't emailed. Tasks are, but these aren't real keys and the requests stop below, so nothing is sent.
  MATCHMAKER_SKIP_EMAIL: "true",
  EMAIL_PROVIDER: "resend",
  RESEND_API_KEY: "re_not_a_key",
  TELEGRAM_BOT_TOKEN: "not-a-token",
  TASK_EMAIL_DOMAIN: "example.org",
  TASK_EMAIL_ROUTE_SECRET: randomBytes(32).toString("hex"),
});

const { createApp } = await import("./app");
const { getDb } = await import("./db");
const { hashPassword } = await import("./auth");
const { applyInboundTaskEmailReply } = await import("./email/apply-inbound-task-email");
const { appendCommunicationEvent } = await import("./network-communication-service");
const {
  channelCredentials, communicationEvents, emailEvents, matchmakingProposals, matchmakingRuns, networkTasks,
  organizationMembers, organizations, users,
} = await import("@shared/schema");

const db = getDb()!;
const orgId = `missed-${run}`;
const ids: Record<string, string> = {};
const mails: { to: string; reply_to: string[] }[] = [];
let chats = 0;
let refuse = false;
let errors: { mock: { calls: { arguments: unknown[] }[] } };
let warnings: typeof errors;
const realFetch = globalThis.fetch;
let server: Server;
let base: string;
let cookie = "";

/** Where we keep that a message went out, and what we refuse there while it is broken. */
const records = {
  note: ["network_tasks", `new.organization_id = '${orgId}' and new.external_refs <> old.external_refs`, "update"],
  list: ["email_events", `new.recipient like '%${run}@%'`, "insert"],
  log: ["communication_events", `new.organization_id = '${orgId}'`, "insert"],
} as const;
/**
 * Our triggers look in a table of ours for what is broken now. Adding and dropping them each time would hold up the
 * other tests, which use the same tables.
 */
const refused = `missed_refused_${run}`;

async function breakRecords(...names: (keyof typeof records)[]) {
  for (const name of names) await db.execute(sql.raw(`insert into ${refused} values ('${name}')`));
}
const mendRecords = () => db.execute(sql.raw(`delete from ${refused}`));

before(async () => {
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return realFetch(input, init);
    if (url.hostname === "api.telegram.org") {
      return Response.json({ ok: true, result: { message_id: `${run}-${++chats}` } });
    }
    assert.equal(url.href, "https://api.resend.com/emails");
    mails.push(JSON.parse(String(init?.body)));
    if (refuse) return Response.json({ name: "validation_error", statusCode: 422, message: "No" }, { status: 422 });
    return Response.json({ id: `mail-${randomBytes(6).toString("hex")}` });
  };
  await db.execute(sql.raw(`create table ${refused} (name text)`));
  await db.execute(sql.raw(`create function ${refused}() returns trigger language plpgsql as $$ begin
    if exists (select from ${refused} where name = tg_argv[0]) then raise exception 'refused for %', new; end if;
    return new;
  end $$`));
  for (const [name, [table, when, event]] of Object.entries(records)) {
    await db.execute(sql.raw(`create trigger ${refused} before ${event} on ${table} for each row
      when (${when}) execute function ${refused}('${name}')`));
  }
  const passwordHash = await hashPassword(password);
  const rows = await db.insert(users).values(["owner", "ada", "ben"].map((name) => ({
    email: address(name), passwordHash, firstName: name, lastName: "Writer",
  }))).returning();
  for (const r of rows) ids[r.firstName] = r.id;
  await db.insert(organizations).values({ id: orgId, name: orgId });
  await db.insert(organizationMembers).values({ organizationId: orgId, userId: ids.owner! });
  server = createServer(await createApp());
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  cookie = (await call("POST", "/api/auth/login", { email: address("owner"), password }))
    .headers.get("set-cookie")!.split(";")[0]!;
});

beforeEach(() => {
  mails.length = chats = 0;
  refuse = false;
  errors = mock.method(console, "error", () => {});
  warnings = mock.method(console, "warn", () => {});
});

afterEach(async () => {
  mock.restoreAll();
  await mendRecords();
});

after(async () => {
  globalThis.fetch = realFetch;
  server?.close();
  server?.closeAllConnections();
  try {
    await db.execute(sql.raw(`drop function if exists ${refused} cascade`));
    await db.execute(sql.raw(`drop table if exists ${refused}`));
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
    method, headers: { "Content-Type": "application/json", cookie }, body: body && JSON.stringify(body),
  });
  assert.ok(r.ok, `${method} ${path}: ${r.status}`);
  return r;
}
const setStatus = (id: string, status: "draft" | "open") => call("PUT", `/api/tasks/${id}`, { status });
async function reopen(id: string) {
  await setStatus(id, "draft");
  await setStatus(id, "open");
}
async function newTask(values: Partial<typeof networkTasks.$inferInsert> = {}) {
  const id = `T-${randomBytes(6).toString("hex")}`;
  await db.insert(networkTasks).values({
    id, organizationId: orgId, ownerUserId: ids.owner!, title: "Task", description: "Task", ...values,
  });
  return id;
}
const contact = { deliveryChannels: [{ kind: "email", address: address("contact") }] };

/** Someone says yes to an offer of the task. */
async function accept(taskId: string, who: string) {
  const [matching] = await db.insert(matchmakingRuns)
    .values({ taskId, moduleId: "test", moduleVersion: "1", decision: "propose" }).returning();
  const token = randomBytes(32).toString("hex");
  await db.insert(matchmakingProposals).values({
    taskId, runId: matching!.id, candidateUserId: ids[who]!, token, expiresAt: new Date(Date.now() + 86_400_000),
  });
  await call("POST", `/api/matchmaking/offer/${token}/accept`);
}
const kinds = async (id: string) =>
  (await db.select().from(networkTasks).where(eq(networkTasks.id, id)))[0]!.history.map((h) => h.kind);

let replies = 0;
/** Writes back to the address in the last email, and says whether the reply counted as the volunteer's or the contact's. */
async function replyCounts(who: string) {
  const n = `reply-${run}-${++replies}`;
  const { routed } = await applyInboundTaskEmailReply({
    provider: "resend", externalEmailId: n, from: address(who), senderConfirmed: true, subject: "Re: Task",
    bodyText: "Hello", bodyHtml: null, messageIdForThread: n, recipientAddresses: mails.at(-1)!.reply_to,
  });
  return routed;
}
const said = (calls: typeof errors) => calls.mock.calls.map((c) => c.arguments.map(String).join(" "));

for (const [left, broken] of [
  ["only our list of emails has", ["note", "log"]],
  ["only the message log has", ["note", "list"]],
  ["both other records have", ["note"]],
] as const) {
  test(`the note is missing, but ${left} the email: it isn't sent again, and a reply still counts`, async () => {
    const id = await newTask();
    await breakRecords(...broken);
    await accept(id, "ada");
    await mendRecords();
    assert.deepEqual(mails.map((m) => m.to), [address("ada")]);
    assert.deepEqual(await kinds(id), ["match_accepted"], "the note was meant to fail");
    assert.equal(errors.mock.calls.length, broken.length);
    assert.deepEqual(said(warnings), []);

    await reopen(id);
    assert.equal(mails.length, 1);
    assert.ok(await replyCounts("ada"));
    assert.ok(!(await replyCounts("ben")));
  });

  test(`the note is missing, but ${left} the email: the next volunteer still gets theirs`, async () => {
    const id = await newTask();
    await breakRecords(...broken);
    await accept(id, "ada");
    await setStatus(id, "draft");
    await accept(id, "ben");
    await mendRecords();
    assert.deepEqual(mails.map((m) => m.to), [address("ada"), address("ben")]);
    await reopen(id);
    assert.equal(mails.length, 2);
    assert.ok(await replyCounts("ben"));
    assert.ok(!(await replyCounts("ada")), "it isn't theirs any more");

    // Back with Ada, who has had it.
    await setStatus(id, "draft");
    await accept(id, "ada");
    assert.equal(mails.length, 2);
    assert.ok(await replyCounts("ada"));
  });

  test(`the note is missing, but ${left} the email to the contact: a volunteer still gets theirs`, async () => {
    const id = await newTask(contact);
    await breakRecords(...broken);
    await setStatus(id, "open");
    await reopen(id);
    await mendRecords();
    assert.deepEqual(mails.map((m) => m.to), [address("contact")]);
    assert.ok(await replyCounts("contact"));
    await setStatus(id, "draft");
    await accept(id, "ada");
    assert.deepEqual(mails.map((m) => m.to), [address("contact"), address("ada")]);
    assert.ok(await replyCounts("ada"));
    assert.ok(await replyCounts("contact"), "they are still on the task");
  });
}

test("when nothing at all could be saved, it is sent again, and the server log says so without naming anyone", async () => {
  const id = await newTask();
  await breakRecords("note", "list", "log");
  await accept(id, "ada");
  await mendRecords();
  assert.equal(said(warnings).length, 1);
  assert.match(said(warnings)[0]!, new RegExp(`^\\[task-handoff/email-unrecorded\\] task ${id}: .*second copy`));
  for (const line of [...said(warnings), ...said(errors)]) assert.ok(!line.includes("@") && !line.includes(run), line);

  await reopen(id);
  assert.deepEqual(mails.map((m) => m.to), [address("ada"), address("ada")]);
  assert.deepEqual(await kinds(id), ["match_accepted", "handoff_email_sent"]);
  await reopen(id);
  assert.equal(mails.length, 2);
});

test("an email the mail service refused is no proof: opening the task again tries again", async () => {
  const id = await newTask();
  refuse = true;
  await accept(id, "ada");
  refuse = false;
  await reopen(id);
  assert.deepEqual(mails.map((m) => m.to), [address("ada"), address("ada")]);
  await reopen(id);
  assert.equal(mails.length, 2);
});

test("records from before they said whom an email was for go by where it went", async () => {
  for (const broken of [["note", "log"], ["note", "list"]] as const) {
    mails.length = 0;
    const id = await newTask();
    await breakRecords(...broken);
    await accept(id, "ada");
    await mendRecords();
    await db.update(emailEvents).set({ payload: sql`${emailEvents.payload} - 'assigneeUserId'` })
      .where(sql`${emailEvents.payload}->>'taskId' = ${id}`);
    await db.update(communicationEvents).set({ payload: sql`${communicationEvents.payload} - 'assigneeUserId'` })
      .where(eq(communicationEvents.taskId, id));
    await reopen(id);
    assert.equal(mails.length, 1);
    assert.ok(await replyCounts("ada"));
    await setStatus(id, "draft");
    await accept(id, "ben");
    assert.deepEqual(mails.map((m) => m.to), [address("ada"), address("ben")]);
  }
});

test("the message log alone doesn't add an address we don't hold, and only the task's own organization counts", async () => {
  const id = await newTask();
  const line = (organizationId: string) => appendCommunicationEvent({
    organizationId, traceId: "handoff-x", dedupeKey: `resend:handoff:${randomBytes(6).toString("hex")}`,
    direction: "outbound", channel: "email", threadKey: "x", taskId: id, actorExternalHandle: address("stranger"),
    body: "", payload: { assigneeUserId: ids.ada },
  });
  const other = `missed-other-${run}`;
  await db.insert(organizations).values({ id: other, name: other });
  try {
    await line(other);
    await breakRecords("note", "list");
    await accept(id, "ada");
    await mendRecords();
    assert.equal(mails.length, 1, "another organization's line isn't about this email");
    await line(orgId);
    assert.ok(!(await replyCounts("stranger")));
    assert.ok(await replyCounts("ada"));
  } finally {
    await db.delete(organizations).where(eq(organizations.id, other));
  }
});

test("a Telegram message whose note is missing isn't sent again when the message log has it", async () => {
  await db.insert(channelCredentials).values({
    userId: ids.owner!, provider: "telegram", accountLabel: "Telegram", credentialRef: JSON.stringify({ chatId }),
    status: "active",
  });
  try {
    const logged = await newTask();
    await breakRecords("note");
    await setStatus(logged, "open");
    await reopen(logged);
    assert.equal(chats, 1);
    assert.deepEqual(said(warnings), []);

    const lost = await newTask();
    await breakRecords("log");
    await setStatus(lost, "open");
    assert.match(said(warnings).join("\n"), new RegExp(`^\\[task-handoff/telegram-unrecorded\\] task ${lost}: `));
    assert.ok(!said(warnings).join().includes(chatId));
    await mendRecords();
    await reopen(lost);
    await reopen(lost);
    assert.equal(chats, 3);
  } finally {
    await db.delete(channelCredentials).where(eq(channelCredentials.userId, ids.owner!));
  }
});
