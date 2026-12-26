/** What the messages with a task say, to each person who can get one. Needs a migrated, throwaway Postgres on this machine. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, beforeEach, test } from "node:test";
import { eq, inArray, like } from "drizzle-orm";
import { confirmedReplyText, unconfirmedReplyText } from "../client/src/features/dashboard/unconfirmed-reply";

const host = new URL(process.env.POSTGRES_URL ?? "postgres://unset").hostname;
assert.ok(["localhost", "127.0.0.1"].includes(host), "Run this against a local database only.");

const run = randomBytes(4).toString("hex");
const address = (name: string) => `words-${name}-${run}@example.org`;

for (const name of ["AGENTMAIL_API_KEY", "AGENTMAIL_INBOX_ID"]) delete process.env[name];
Object.assign(process.env, {
  EMAIL_PROVIDER: "resend",
  // Not real keys. The requests stop below, so nothing is sent.
  RESEND_API_KEY: "re_not_a_key",
  TELEGRAM_BOT_TOKEN: "not-a-token",
  TASK_EMAIL_DOMAIN: "example.org",
  TASK_EMAIL_ROUTE_SECRET: randomBytes(32).toString("hex"),
});

const { getDb } = await import("./db");
const { sendTaskHandoffEmailIfNeeded } = await import("./email/task-handoff-email");
const { applyInboundTaskEmailReply, findRouteTokenInRecipients } = await import("./email/apply-inbound-task-email");
const { sendConnectorHandoffsIfNeeded } = await import("./connectors/task-handoff-service");
const { decodeTaskEmailRouteToken } = await import("./task-email-route-token");
const { listCommunicationEventsForOrg } = await import("./network-communication-service");
const { taskForOwner } = await import("./task-organization");
const { channelCredentials, emailEvents, networkTasks, organizationMembers, organizations, users } =
  await import("@shared/schema");

const db = getDb()!;
const orgId = `words-${run}`;
const orgName = "Harbour & Sons Libraries";
const ids: Record<string, string> = {};
const mails: { to: string; subject: string; html: string; reply_to: string[] }[] = [];
const chats: { text: string }[] = [];
const realFetch = globalThis.fetch;

const FIRST = `This task comes to you through Sourceful. Someone in ${orgName} posted it there.`;
const LAST = [
  "Can't do this task, or have a question? If you know who posted it, tell them.",
  "If you don't, reply to this task's email within 90 days, from the address it went to.",
  "They'll see that a reply came, but not what you wrote.",
  "If you said yes on Sourceful, they may see your name.",
  `If ${orgName} uses a software agent there, it may get your reply.`,
].join(" ");

before(async () => {
  globalThis.fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    const body = JSON.parse(String(init?.body));
    if (url === "https://api.resend.com/emails") {
      mails.push(body);
      return Response.json({ id: `mail-${randomBytes(6).toString("hex")}` });
    }
    assert.equal(url, "https://api.telegram.org/botnot-a-token/sendMessage");
    chats.push(body);
    return Response.json({ ok: true, result: { message_id: randomBytes(4).readUInt32BE() } });
  };
  const rows = await db.insert(users).values(["owner", "ada", "ben"].map((name) => ({
    email: address(name), passwordHash: "none", firstName: name, lastName: "Writer",
  }))).returning();
  for (const r of rows) ids[r.firstName] = r.id;
  await db.insert(organizations).values({ id: orgId, name: orgName });
  await db.insert(organizationMembers).values({ organizationId: orgId, userId: ids.owner! });
  await db.insert(channelCredentials).values({
    userId: ids.owner!, provider: "telegram", accountLabel: "Telegram",
    credentialRef: JSON.stringify({ chatId: "1234567890" }), status: "active",
  });
});

beforeEach(() => {
  mails.length = chats.length = 0;
});

after(async () => {
  globalThis.fetch = realFetch;
  try {
    await db.delete(emailEvents).where(like(emailEvents.recipient, `%${run}@%`));
    await db.delete(networkTasks).where(eq(networkTasks.ownerUserId, ids.owner!));
    await db.delete(organizations).where(eq(organizations.id, orgId));
    await db.delete(users).where(inArray(users.id, Object.values(ids)));
  } finally {
    await (db.$client as unknown as { end(): Promise<void> }).end();
  }
});

async function newTask(values: Partial<typeof networkTasks.$inferInsert>) {
  const [task] = await db.insert(networkTasks).values({
    id: `T-${randomBytes(6).toString("hex")}`, organizationId: orgId, ownerUserId: ids.owner!, status: "open",
    title: "Scan the maps", description: "Forty maps.\nBring gloves.", ...values,
  }).returning();
  return task!;
}

async function stored(id: string) {
  const [task] = await db.select().from(networkTasks).where(eq(networkTasks.id, id));
  return task!;
}

/** The email's paragraphs, as someone reads them. */
const paragraphs = (html: string) =>
  [...html.matchAll(/<p[^>]*>(.*?)<\/p>/gs)].map((m) =>
    m[1]!.replace(/<br\s*\/?>\s*/g, "\n").replace(/<[^>]+>/g, "").replace(/&#39;/g, "'").replace(/&amp;/g, "&"));

const send = (task: typeof networkTasks.$inferSelect) => sendTaskHandoffEmailIfNeeded({ task, previousStatus: "draft" });

test("a volunteer, the next volunteer and a contact read the same true words", async () => {
  const contact = await newTask({ deliveryChannels: [{ kind: "email", address: address("contact") }] });
  await send(contact);
  const task = await newTask({ assigneeUserId: ids.ada! });
  await send(task);
  await db.update(networkTasks).set({ assigneeUserId: ids.ben! }).where(eq(networkTasks.id, task.id));
  await send(await stored(task.id));

  assert.deepEqual(mails.map((m) => m.to), [address("contact"), address("ada"), address("ben")]);
  for (const [i, mail] of mails.entries()) {
    const id = i === 0 ? contact.id : task.id;
    assert.equal(mail.subject, "[Task] Scan the maps");
    assert.deepEqual(paragraphs(mail.html), [
      FIRST, "Scan the maps", "Forty maps.\nBring gloves.", LAST, `Task ID: ${id}`,
    ]);
  }
});

test("the owner's Telegram message has the same words", async () => {
  const task = await newTask({});
  await sendConnectorHandoffsIfNeeded({ task, previousStatus: "draft" });
  assert.equal(chats.length, 1);
  const { text } = chats[0]!;
  assert.ok(text.includes(`\n\n${FIRST}\n\n`) && text.includes(`\n\n${LAST}\n\n`), text);
});

test("without an organization, the owner's Telegram message still comes, once, in words of its own", async () => {
  const task = await newTask({ organizationId: null });
  await sendConnectorHandoffsIfNeeded({ task, previousStatus: "draft" });
  await sendConnectorHandoffsIfNeeded({ task: await stored(task.id), previousStatus: "draft" });
  assert.equal(chats.length, 1);
  const { text } = chats[0]!;
  assert.ok(text.startsWith("[Task] Scan the maps\n\nYou set this task to open on Sourceful.\n\nForty maps.\nBring gloves.\n\nThis message is only for you."), text);
  assert.ok(!text.includes(orgName));
  assert.deepEqual((await stored(task.id)).history.map((h) => h.kind), ["handoff_telegram_sent"]);
  assert.ok(!(await listCommunicationEventsForOrg(orgId)).some((e) => e.taskId === task.id));
});

test("without an organization, a volunteer who said yes reads words that are true for them", async () => {
  const task = await newTask({
    organizationId: null, assigneeUserId: ids.ada!, history: [{ kind: "match_accepted", candidateUserId: ids.ada! }],
  });
  await send(task);
  assert.deepEqual(mails.map((m) => [m.to, m.subject]), [[address("ada"), "[Task] Scan the maps"]]);
  assert.deepEqual(paragraphs(mails[0]!.html), [
    "You said yes to this task on Sourceful. Thank you!",
    "Scan the maps",
    "Forty maps.\nBring gloves.",
    "Can't do this task, or have a question? If you know who posted it, tell them. If you don't, reply to this email within 90 days, from the address it went to. They'll see that a reply came, but not what you wrote. They may see your name.",
    `Task ID: ${task.id}`,
  ]);

  // The reply is filed as the email says.
  const deliver = () => applyInboundTaskEmailReply({
    provider: "resend", externalEmailId: `no-org-${run}`, from: address("ada"), senderConfirmed: true,
    subject: "Re: Task", bodyText: "Private words", bodyHtml: null, messageIdForThread: `no-org-${run}`,
    recipientAddresses: mails[0]!.reply_to,
  });
  // Mail services may deliver the same message more than once, also at the same time.
  for (const reply of [...await Promise.all([deliver(), deliver()]), await deliver()]) {
    assert.deepEqual(reply, { routed: true, taskId: task.id });
  }
  // Without a message log, our list of emails keeps the words, once.
  const kept = await db.select().from(emailEvents).where(eq(emailEvents.emailType, "task_reply"));
  assert.deepEqual(
    kept.filter((e) => e.payload?.taskId === task.id).map((e) => [e.recipient, e.subject, e.payload!.body]),
    [[address("ada"), "Re: Task", "Private words"]],
  );
  assert.equal((await stored(task.id)).history.filter((h) => h.kind === "email_reply_received").length, 1);
  const { history } = taskForOwner(await stored(task.id));
  assert.match(confirmedReplyText(history)!, /ada Writer replied to this task by email/);
  assert.ok(!JSON.stringify(history).includes("Private words"));
  assert.ok(!(await listCommunicationEventsForOrg(orgId)).some((e) => e.taskId === task.id));
});

test("what the email says about a reply is what happens to it", async () => {
  const task = await newTask({ assigneeUserId: ids.ada! });
  const sentAt = Date.now();
  await send(task);
  const [mail] = mails;

  const { exp } = decodeTaskEmailRouteToken(findRouteTokenInRecipients(mail!.reply_to)!)!;
  assert.equal(Math.round((exp - sentAt) / 86_400_000), 90);

  const words = "Is the kelp room open?";
  const reply = await applyInboundTaskEmailReply({
    provider: "resend", externalEmailId: `reply-${run}`, from: address("ada"), senderConfirmed: true,
    subject: "Re: Task", bodyText: words, bodyHtml: null, messageIdForThread: `reply-${run}`,
    recipientAddresses: mail!.reply_to,
  });
  assert.deepEqual(reply, { routed: true, taskId: task.id });

  // The owner sees that it came and the volunteer's name, but not the words.
  const seen = taskForOwner(await stored(task.id));
  assert.match(confirmedReplyText(seen.history)!, /^ada Writer replied to this task by email/);
  assert.ok(!JSON.stringify(seen).includes(words));
  // Nor do the organization's coordinators. (task-replies.test.ts checks what its agent gets.)
  const events = (await listCommunicationEventsForOrg(orgId)).filter((e) => e.taskId === task.id);
  assert.deepEqual(events.map((e) => e.body).sort(), ["Handoff", "Message received"]);
  assert.ok(!JSON.stringify(events).includes(words));
  assert.equal(mails.length, 1, "nobody gets an email about the reply");
});

test("a reply shows no name when it's from a contact, or when we can't confirm it", async () => {
  const contact = await newTask({ deliveryChannels: [{ kind: "email", address: address("contact") }] });
  const volunteer = await newTask({ assigneeUserId: ids.ada! });
  for (const [task, from, senderConfirmed] of [[contact, "contact", true], [volunteer, "ada", false]] as const) {
    await send(task);
    await applyInboundTaskEmailReply({
      provider: "resend", externalEmailId: `${from}-${run}`, from: address(from), senderConfirmed,
      subject: "Re: Task", bodyText: "Hello", bodyHtml: null, messageIdForThread: `${from}-${run}`,
      recipientAddresses: mails.at(-1)!.reply_to,
    });
    const { history } = taskForOwner(await stored(task.id));
    const note = confirmedReplyText(history) ?? unconfirmedReplyText(history);
    assert.match(note!, /^An email reply to this task came/);
    assert.doesNotMatch(note!, /ada|Writer|contact/);
  }
});
