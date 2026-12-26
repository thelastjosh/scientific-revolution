/** What a task remembers about the messages we sent for it. Needs a migrated, throwaway Postgres on this machine. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { eq, like, sql } from "drizzle-orm";

const host = new URL(process.env.POSTGRES_URL ?? "postgres://unset").hostname;
assert.ok(["localhost", "127.0.0.1"].includes(host), "Run this against a local database only.");

const run = randomBytes(4).toString("hex");
const address = (name: string) => `handoff-${name}-${run}@example.org`;
const password = randomBytes(16).toString("hex");
const chatId = "1234567890";

for (const name of ["AGENTMAIL_API_KEY", "AGENTMAIL_INBOX_ID", "ONBOARDING_EMAIL_INBOX"]) delete process.env[name];
Object.assign(process.env, {
  HUMAN_CHECK: "off",
  VERCEL: "0",
  SESSION_SECRET: randomBytes(32).toString("hex"),
  EMAIL_PROVIDER: "resend",
  // Not real keys. The requests stop below, so nothing is sent.
  RESEND_API_KEY: "re_not_a_key",
  TELEGRAM_BOT_TOKEN: "not-a-token",
  TASK_EMAIL_DOMAIN: "example.org",
  TASK_EMAIL_ROUTE_SECRET: randomBytes(32).toString("hex"),
});

const { createApp } = await import("./app");
const { getDb } = await import("./db");
const { hashPassword } = await import("./auth");
const { applyInboundTaskEmailReply } = await import("./email/apply-inbound-task-email");
const { syncTaskExternalRefs } = await import("./network-communication-service");
const { resetTaskMatchmakingForDemo } = await import("./matchmaking/runner");
const { channelCredentials, emailEvents, networkTasks, organizationMembers, organizations, users } =
  await import("@shared/schema");

const db = getDb()!;
const orgId = `handoff-${run}`;
const mails: { to: string; reply_to: string[] }[] = [];
const chats: { chat_id: string }[] = [];
/** Runs while a message is on its way out, as another request might. */
let meanwhile: (service: "email" | "telegram") => Promise<void> = async () => {};
const realFetch = globalThis.fetch;
let server: Server;
let base: string;
let ownerId: string;
let cookie: string;

before(async () => {
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return realFetch(input, init);
    const body = JSON.parse(String(init?.body));
    if (url.href === "https://api.resend.com/emails") {
      mails.push(body);
      await meanwhile("email");
      return Response.json({ id: `mail-${run}-${mails.length}` });
    }
    assert.equal(url.href, "https://api.telegram.org/botnot-a-token/sendMessage");
    chats.push(body);
    await meanwhile("telegram");
    return Response.json({ ok: true, result: { message_id: chats.length } });
  };
  const [owner] = await db.insert(users).values({
    email: address("owner"), passwordHash: await hashPassword(password), firstName: "Ola", lastName: "Owner",
  }).returning();
  ownerId = owner!.id;
  await db.insert(organizations).values({ id: orgId, name: orgId });
  await db.insert(organizationMembers).values({ organizationId: orgId, userId: ownerId });
  await db.insert(channelCredentials).values({
    userId: ownerId, provider: "telegram", accountLabel: "Telegram", credentialRef: JSON.stringify({ chatId }),
    status: "active",
  });
  server = createServer(await createApp());
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const login = await fetch(`${base}/api/auth/login`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: address("owner"), password }),
  });
  assert.equal(login.status, 200);
  cookie = login.headers.get("set-cookie")!.split(";")[0]!;
});

beforeEach(() => {
  mails.length = chats.length = 0;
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
    if (ownerId) await db.delete(users).where(eq(users.id, ownerId));
  } finally {
    await (db.$client as unknown as { end(): Promise<void> }).end();
  }
});

async function newTask() {
  const id = `T-${randomBytes(6).toString("hex")}`;
  await db.insert(networkTasks).values({
    id, organizationId: orgId, ownerUserId: ownerId, title: "Task", description: "Task",
    deliveryChannels: [{ kind: "email", address: address("helper") }],
  });
  return id;
}

async function setStatus(id: string, status: "draft" | "open") {
  const r = await fetch(`${base}/api/tasks/${id}`, {
    method: "PUT", headers: { "Content-Type": "application/json", cookie }, body: JSON.stringify({ status }),
  });
  assert.equal(r.status, 200);
  return (await r.json() as { task: { history: { kind: string }[] } }).task;
}

async function stored(id: string) {
  const [task] = await db.select().from(networkTasks).where(eq(networkTasks.id, id));
  return { kinds: task!.history.map((h) => h.kind), refs: task!.externalRefs.map((r) => `${r.system}:${r.id}`) };
}

/** Another request's note, written in the database. */
const note = (id: string, kind: string) => ({
  history: sql`${networkTasks.history} || ${JSON.stringify([{ kind }])}::jsonb`,
  externalRefs: sql`${networkTasks.externalRefs} || ${JSON.stringify([{ system: "other", id: kind }])}::jsonb`,
});

test("opening a task keeps a note of both the email and the Telegram message", async () => {
  const id = await newTask();
  const answer = await setStatus(id, "open");
  assert.deepEqual(mails.map((m) => m.to), [address("helper")]);
  assert.deepEqual(chats.map((c) => c.chat_id), [chatId]);

  const kinds = ["handoff_email_sent", "handoff_telegram_sent"];
  const refs = [`resend:handoff:mail-${run}-1`, "telegram:handoff:1"];
  assert.deepEqual(await stored(id), { kinds, refs });
  // The answer to the owner's browser says the same.
  assert.deepEqual(answer.history.map((h) => h.kind), kinds);

  const reply = await applyInboundTaskEmailReply({
    provider: "resend", externalEmailId: `reply-${run}`, from: address("helper"), senderConfirmed: true,
    subject: "Re: Task", bodyText: "Happy to", bodyHtml: null, messageIdForThread: `reply-${run}`,
    recipientAddresses: mails[0]!.reply_to,
  });
  assert.deepEqual(reply, { routed: true, taskId: id });
  assert.deepEqual((await stored(id)).kinds, [...kinds, "email_reply_received"]);

  await setStatus(id, "draft");
  await setStatus(id, "open");
  assert.equal(mails.length, 1);
  assert.equal(chats.length, 1);
});

test("what someone else notes while a message goes out stays too", async () => {
  const id = await newTask();
  meanwhile = async (service) => {
    await db.update(networkTasks).set(note(id, `during_${service}`)).where(eq(networkTasks.id, id));
  };
  await setStatus(id, "open");
  assert.deepEqual(await stored(id), {
    kinds: ["during_email", "handoff_email_sent", "during_telegram", "handoff_telegram_sent"],
    refs: ["other:during_email", `resend:handoff:mail-${run}-1`, "other:during_telegram", "telegram:handoff:1"],
  });
});

test("every answer describes a task in the same few fields", async () => {
  const id = await newTask();
  await setStatus(id, "open");
  const reply = {
    provider: "resend" as const, externalEmailId: `same-${run}`, from: address("helper"), senderConfirmed: true,
    subject: "Re: Task", bodyText: "Happy to", bodyHtml: null, messageIdForThread: `same-${run}`,
    recipientAddresses: mails[0]!.reply_to,
  };
  // Mail services may deliver the same message more than once.
  await applyInboundTaskEmailReply(reply);
  await applyInboundTaskEmailReply(reply);
  const kinds = ["handoff_email_sent", "handoff_telegram_sent", "email_reply_received"];
  const refs = [`resend:handoff:mail-${run}-1`, "telegram:handoff:1", `resend:inbound:same-${run}`];
  assert.deepEqual(await stored(id), { kinds, refs });

  const call = async (method: string, path: string, body?: object) => {
    const r = await fetch(base + path, {
      method, headers: { "Content-Type": "application/json", cookie }, body: body && JSON.stringify(body),
    });
    assert.ok(r.ok, `${method} ${path}: ${r.status}`);
    return await r.json() as { task: Sent; tasks: Sent[] };
  };
  const mine = (tasks: Sent[]) => tasks.find((t) => t.id === id)!;
  const answers = {
    dashboard: mine((await call("GET", "/api/dashboard")).tasks),
    list: mine((await call("GET", "/api/tasks")).tasks),
    saved: (await call("PUT", `/api/tasks/${id}`, { title: "Task" })).task,
    created: (await call("POST", "/api/tasks", { title: "Task", description: "Task", organizationId: orgId })).task,
  };
  for (const [name, task] of Object.entries(answers)) {
    assert.deepEqual(Object.keys(task).sort(), [
      "assigneeUserId", "createdAt", "deliveryChannels", "description", "extractedBy", "history", "id",
      "organizationId", "ownerUserId", "rawSourceDoc", "sourceSessionId", "status", "title", "updatedAt",
    ], name);
    if (name === "created") continue;
    assert.deepEqual(task.history.map((h) => [h.kind, Object.keys(h).sort().join()]), [
      ["handoff_email_sent", "at,kind,provider"],
      ["handoff_telegram_sent", "at,kind"],
      ["email_reply_received", "at,kind,provider"],
    ], name);
  }

  // Saving from the page leaves what is stored alone.
  assert.deepEqual(await stored(id), { kinds, refs });
});

type Sent = { id: string; history: Record<string, unknown>[] };

/** Starts `change` while another request is halfway through adding a note, then lets that one finish. */
async function duringANote(id: string, change: () => Promise<unknown>) {
  let changing: Promise<unknown>;
  await db.transaction(async (tx) => {
    await tx.update(networkTasks).set(note(id, "other_note")).where(eq(networkTasks.id, id));
    changing = change();
    // Until it is waiting for this task, so that it has read whatever it reads first.
    for (let tries = 0; ; tries++) {
      const { rows } = await db.execute(sql`
        SELECT 1 FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%network_tasks%'`);
      if (rows.length) break;
      assert.ok(tries < 200, "the change never waited for the task");
      await wait(25);
    }
  });
  await changing!;
}

test("an agent's references are added to the ones the task has by then", async () => {
  const id = await newTask();
  const externalRefs = [{ system: "agent", id: "1" }, { system: "agent", id: "1" }];
  await duringANote(id, () => syncTaskExternalRefs({ organizationId: orgId, taskId: id, externalRefs }));
  assert.deepEqual((await stored(id)).refs, ["other:other_note", "agent:1"]);
});

test("starting the matching demo over keeps the task's history", async () => {
  const id = await newTask();
  await duringANote(id, () => resetTaskMatchmakingForDemo(id));
  assert.deepEqual((await stored(id)).kinds, ["other_note", "matchmaking_demo_reset"]);
});
