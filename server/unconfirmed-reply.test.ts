/** What a task's owner is told about email replies, confirmed or not. Needs a migrated, throwaway Postgres on this machine. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { eq, sql } from "drizzle-orm";
import { confirmedReplyText, replyLine, unconfirmedReplyText } from "../client/src/features/dashboard/unconfirmed-reply";

const host = new URL(process.env.POSTGRES_URL ?? "postgres://unset").hostname;
assert.ok(["localhost", "127.0.0.1"].includes(host), "Run this against a local database only.");

const run = randomBytes(4).toString("hex");
const address = (name: string) => `unconfirmed-${name}-${run}@example.org`;
const password = randomBytes(12).toString("hex");

Object.assign(process.env, {
  HUMAN_CHECK: "off",
  SESSION_SECRET: randomBytes(32).toString("hex"),
  TASK_EMAIL_ROUTE_SECRET: randomBytes(32).toString("hex"),
  MATCHMAKER_SKIP_EMAIL: "true",
});
for (const name of ["RESEND_API_KEY", "AGENTMAIL_API_KEY"]) delete process.env[name];

const { createApp } = await import("./app");
const { hashPassword } = await import("./auth");
const { getDb } = await import("./db");
const { applyInboundTaskEmailReply } = await import("./email/apply-inbound-task-email");
const { encodeTaskEmailRouteToken } = await import("./task-email-route-token");
const { emailEvents, networkTasks, users } = await import("@shared/schema");

const db = getDb()!;
const [withReplies, without, answered] = [`T-${run}-1`, `T-${run}-2`, `T-${run}-3`];
let server: Server;
let base: string;
let ownerId: string;
let volunteerId: string;

before(async () => {
  const [owner] = await db.insert(users).values({
    email: address("owner"), passwordHash: await hashPassword(password), firstName: "Ola", lastName: "Owner",
  }).returning({ id: users.id });
  ownerId = owner!.id;
  const [volunteer] = await db.insert(users).values({
    email: address("volunteer"), passwordHash: "unused", firstName: "Maya", lastName: "Writer",
  }).returning({ id: users.id });
  volunteerId = volunteer!.id;
  await db.insert(networkTasks).values([withReplies, without, answered].map((id) => ({
    id, ownerUserId: ownerId, title: "Task", description: "Task", status: "open" as const,
    assigneeUserId: id === answered ? volunteerId : null,
    history: [{ kind: "handoff_email_sent", to: address("volunteer") }],
  })));
  server = createServer(await createApp());
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  server?.close();
  server?.closeAllConnections();
  try {
    await db.delete(emailEvents).where(sql`${emailEvents.payload}->>'taskId' IN (${withReplies}, ${answered})`);
    if (ownerId) {
      await db.delete(networkTasks).where(eq(networkTasks.ownerUserId, ownerId));
      await db.delete(users).where(eq(users.id, ownerId));
      if (volunteerId) await db.delete(users).where(eq(users.id, volunteerId));
    }
  } finally {
    await (db.$client as unknown as { end(): Promise<void> }).end();
  }
});

async function signInOwner() {
  const login = await fetch(`${base}/api/auth/login`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: address("owner"), password }),
  });
  assert.equal(login.status, 200);
  return login.headers.get("set-cookie")!.split(";")[0]!;
}

test("the owner's browser gets that a reply came and when, and nothing from the reply", async () => {
  const token = encodeTaskEmailRouteToken({ taskId: withReplies, ownerUserId: ownerId, exp: Date.now() + 60_000 });
  for (const n of [1, 2]) {
    await applyInboundTaskEmailReply({
      provider: "resend", externalEmailId: `mailid-${run}-${n}`, from: `Stranger Name <${address("elsewhere")}>`,
      senderConfirmed: true, subject: "Unseen subject", bodyText: "Unseen words", bodyHtml: null,
      messageIdForThread: `mailid-${run}-${n}`, recipientAddresses: [`reply-${token}@example.org`],
    });
  }

  const cookie = await signInOwner();
  for (const path of ["/api/dashboard", "/api/tasks"]) {
    const response = await fetch(base + path, { headers: { cookie } });
    assert.equal(response.status, 200, path);
    const { tasks } = await response.json() as { tasks: { id: string; history: Record<string, unknown>[] }[] };
    const task = tasks.find((t) => t.id === withReplies)!;
    const replies = task.history.filter((h) => h.kind !== "handoff_email_sent");
    assert.equal(replies.length, 2, path);
    for (const entry of replies) {
      assert.deepEqual(Object.keys(entry).sort(), ["at", "kind", "provider"], path);
      assert.equal(entry.kind, "email_reply_unconfirmed");
      assert.equal(entry.provider, "resend");
      assert.ok(!Number.isNaN(Date.parse(String(entry.at))));
    }
    const sent = JSON.stringify(tasks);
    for (const hidden of ["Stranger", "elsewhere", "Unseen", "mailid", address("volunteer")]) {
      assert.ok(!sent.includes(hidden), `${path}: ${hidden}`);
    }
    assert.match(unconfirmedReplyText(task.history)!, /^More than one email reply/);
    assert.equal(unconfirmedReplyText(tasks.find((t) => t.id === without)!.history), null, path);
  }
});

test("of a confirmed reply, the owner's browser gets the name we hold and when, and nothing the sender wrote", async () => {
  const token = encodeTaskEmailRouteToken({ taskId: answered, ownerUserId: ownerId, exp: Date.now() + 60_000 });
  const send = (n: number, from: string) => applyInboundTaskEmailReply({
    provider: "agentmail", externalEmailId: `mailid-${run}-c${n}`, from: `Stranger Name <${from}>`,
    senderConfirmed: true, subject: "Unseen subject", bodyText: "Unseen words", bodyHtml: null,
    messageIdForThread: `mailid-${run}-c${n}`, recipientAddresses: [`reply-${token}@example.org`],
  });
  await send(1, address("elsewhere"));
  await send(2, address("volunteer"));

  const cookie = await signInOwner();
  const calls: [string, RequestInit][] = [
    ["/api/dashboard", {}],
    ["/api/tasks", {}],
    [`/api/tasks/${answered}`, {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: "New title" }),
    }],
  ];
  for (const [path, init] of calls) {
    const response = await fetch(base + path, { ...init, headers: { ...init.headers, cookie } });
    assert.equal(response.status, 200, path);
    const sent = await response.json() as { task?: Seen; tasks?: Seen[] };
    const task = sent.task ?? sent.tasks!.find((t) => t.id === answered)!;
    const received = task.history.filter((h) => h.kind === "email_reply_received");
    assert.deepEqual(received.map(({ at: _at, ...h }) => h), [
      { kind: "email_reply_received", name: "Maya Writer", provider: "agentmail" },
    ], path);
    const history = JSON.stringify(task.history);
    for (const hidden of ["Stranger", "elsewhere", "Unseen", "mailid", "@"]) {
      assert.ok(!history.includes(hidden), `${path}: ${hidden}`);
    }
    assert.match(confirmedReplyText(task.history)!, /^Maya Writer replied to this task by email on /);
    assert.equal(unconfirmedReplyText(task.history), null, path);
  }
});

type Seen = { id: string; history: Record<string, unknown>[] };
const reply = (at: unknown, extra = {}) => ({ kind: "email_reply_unconfirmed", at, ...extra });
const shown = (at: string) => new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const [first, last] = ["2026-12-20T09:00:00.000Z", "2026-12-24T15:30:00.000Z"];

test("one reply: when it came, and what the owner can do", () => {
  const text = unconfirmedReplyText([{ kind: "handoff_email_sent", at: last }, reply(first)])!;
  assert.ok(text.includes(`came on ${shown(first)},`), text);
  assert.match(text, /ask them if they wrote/);
});

test("many replies: one note, with the time of the latest", () => {
  const text = unconfirmedReplyText([reply(first), reply(last), reply(first)])!;
  assert.ok(text.includes(`The latest came on ${shown(last)}.`), text);
  assert.ok(!text.includes(shown(first)));
});

test("nothing else in the entry reaches the note, and a missing time is left out", () => {
  const text = unconfirmedReplyText([reply(undefined, { name: "Stranger", from: "x@example.org", subject: "Unseen", provider: "resend" })])!;
  assert.doesNotMatch(text, /Stranger|@|Unseen|resend|Invalid/);
  assert.match(text, /came, but/);
});

const confirmed = (at: unknown, extra = {}) => ({ kind: "email_reply_received", at, ...extra });
const middle = "2026-12-22T12:00:00.000Z";

test("only unconfirmed: the note about that, and no other", () => {
  const history = [reply(first)];
  assert.equal(confirmedReplyText(history), null);
  assert.match(unconfirmedReplyText(history)!, /couldn't confirm/);
  assert.equal(replyLine(history), "A reply came that we couldn't confirm");
});

test("only confirmed: who replied, and when", () => {
  const history = [confirmed(first, { name: "Maya Writer" })];
  assert.ok(confirmedReplyText(history)!.startsWith(`Maya Writer replied to this task by email on ${shown(first)}.`));
  assert.equal(unconfirmedReplyText(history), null);
  assert.equal(replyLine(history), "A reply came");
});

test("unconfirmed, then confirmed: the note about the first one goes", () => {
  const history = [reply(first), reply(middle), confirmed(last)];
  assert.ok(confirmedReplyText(history)!.startsWith(`An email reply to this task came on ${shown(last)}.`));
  assert.equal(unconfirmedReplyText(history), null);
  assert.equal(replyLine(history), "A reply came");
});

test("confirmed, then unconfirmed: both notes, and only the new one counts as unconfirmed", () => {
  const history = [reply(first), confirmed(middle, { name: "Maya Writer" }), reply(last)];
  assert.ok(confirmedReplyText(history)!.includes(shown(middle)));
  assert.ok(unconfirmedReplyText(history)!.startsWith(`An email reply to this task came on ${shown(last)}, but`));
  assert.equal(replyLine(history), "A reply came that we couldn't confirm");
});

test("many confirmed replies: one note, about the latest", () => {
  const text = confirmedReplyText([confirmed(first), confirmed(last, { name: "Maya Writer" })])!;
  assert.ok(text.includes(`The latest came on ${shown(last)}, from Maya Writer.`), text);
  assert.ok(!text.includes(shown(first)));
});

test("a confirmed reply's address, subject and service stay out of the note, and a missing time is left out", () => {
  const extra = { from: "x@example.org", subject: "Unseen", emailId: "mailid", provider: "resend" };
  for (const history of [[confirmed(undefined, extra)], [confirmed(undefined, extra), confirmed(undefined, extra)]]) {
    assert.doesNotMatch(confirmedReplyText(history)!, /@|Unseen|mailid|resend|Invalid|undefined/);
  }
});

test("a task without a reply gets no note", () => {
  for (const history of [[], [{ kind: "handoff_email_sent", at: last }]]) {
    assert.deepEqual([confirmedReplyText(history), unconfirmedReplyText(history), replyLine(history)], [null, null, null]);
  }
});
