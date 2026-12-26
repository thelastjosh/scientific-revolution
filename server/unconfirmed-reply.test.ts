/** What a task's owner is told about an email reply we couldn't confirm. Needs a migrated, throwaway Postgres on this machine. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { eq, sql } from "drizzle-orm";
import { unconfirmedReplyText } from "../client/src/features/dashboard/unconfirmed-reply";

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
const [withReplies, without] = [`T-${run}-1`, `T-${run}-2`];
let server: Server;
let base: string;
let ownerId: string;

before(async () => {
  const [owner] = await db.insert(users).values({
    email: address("owner"), passwordHash: await hashPassword(password), firstName: "Ola", lastName: "Owner",
  }).returning({ id: users.id });
  ownerId = owner!.id;
  await db.insert(networkTasks).values([withReplies, without].map((id) => ({
    id, ownerUserId: ownerId, title: "Task", description: "Task", status: "open" as const,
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
    await db.delete(emailEvents).where(sql`${emailEvents.payload}->>'taskId' = ${withReplies}`);
    if (ownerId) {
      await db.delete(networkTasks).where(eq(networkTasks.ownerUserId, ownerId));
      await db.delete(users).where(eq(users.id, ownerId));
    }
  } finally {
    await (db.$client as unknown as { end(): Promise<void> }).end();
  }
});

test("the owner's browser gets that a reply came and when, and nothing from the reply", async () => {
  const token = encodeTaskEmailRouteToken({ taskId: withReplies, ownerUserId: ownerId, exp: Date.now() + 60_000 });
  for (const n of [1, 2]) {
    await applyInboundTaskEmailReply({
      provider: "resend", externalEmailId: `mailid-${run}-${n}`, from: `Stranger Name <${address("elsewhere")}>`,
      senderConfirmed: true, subject: "Unseen subject", bodyText: "Unseen words", bodyHtml: null,
      messageIdForThread: `mailid-${run}-${n}`, recipientAddresses: [`reply-${token}@example.org`],
    });
  }

  const login = await fetch(`${base}/api/auth/login`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: address("owner"), password }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie")!.split(";")[0]!;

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

test("a task without such a reply gets no note", () => {
  assert.equal(unconfirmedReplyText([]), null);
  assert.equal(unconfirmedReplyText([{ kind: "email_reply_received", at: last }]), null);
});
