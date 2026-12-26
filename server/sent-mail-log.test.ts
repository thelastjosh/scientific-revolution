/** What we note down about an email that went out. Needs a migrated, throwaway Postgres on this machine. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { eq } from "drizzle-orm";

const host = new URL(process.env.POSTGRES_URL ?? "postgres://unset").hostname;
assert.ok(["localhost", "127.0.0.1"].includes(host), "Run this against a local database only.");

for (const name of ["MATCHMAKER_SKIP_EMAIL", "AGENTMAIL_API_KEY", "AGENTMAIL_INBOX_ID"]) delete process.env[name];
Object.assign(process.env, {
  APP_BASE_URL: "https://example.org",
  EMAIL_PROVIDER: "resend",
  // Not a real key. Every request stops below, so emails are kept instead of sent.
  RESEND_API_KEY: "re_not_a_key",
  TASK_EMAIL_DOMAIN: "example.org",
  TASK_EMAIL_ROUTE_SECRET: randomBytes(32).toString("hex"),
});

const { getDb } = await import("./db");
const { sendTaskMatchOfferEmail } = await import("./email/task-match-offer-email");
const { sendTaskHandoffEmailIfNeeded } = await import("./email/task-handoff-email");
const { decodeTaskEmailRouteToken, tokenFromReplyLocalPart } = await import("./task-email-route-token");
const {
  communicationEvents, emailEvents, matchmakingProposals, matchmakingRuns, networkTasks, organizationMembers,
  organizations, users,
} = await import("@shared/schema");

const db = getDb()!;
const run = randomBytes(4).toString("hex");
const orgId = `mail-log-${run}`;
const taskId = `T-${run}`;
const volunteer = `mail-log-volunteer-${run}@example.org`;
const sent: { to: string; html: string; reply_to?: string[] }[] = [];
const userIds: string[] = [];
let refuse = false;
const realFetch = globalThis.fetch;

before(async () => {
  globalThis.fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    assert.equal(url, "https://api.resend.com/emails");
    const mail = JSON.parse(String(init?.body));
    sent.push(mail);
    if (refuse) {
      const message = `We can't send this: ${mail.html} ${mail.reply_to}`;
      return Response.json({ name: "validation_error", statusCode: 422, message }, { status: 422 });
    }
    return Response.json({ id: `kept-${run}-${sent.length}` });
  };
  await db.insert(organizations).values({ id: orgId, name: orgId });
});

after(async () => {
  globalThis.fetch = realFetch;
  try {
    await db.delete(emailEvents).where(eq(emailEvents.recipient, volunteer));
    await db.delete(organizations).where(eq(organizations.id, orgId));
    for (const id of userIds) await db.delete(users).where(eq(users.id, id));
  } finally {
    await (db.$client as unknown as { end(): Promise<void> }).end();
  }
});

test("an email carries its link or reply address, and our log only notes that it went out", async () => {
  const person = { passwordHash: "unused", lastName: run };
  const [owner] = await db.insert(users)
    .values({ ...person, email: `mail-log-owner-${run}@example.org`, firstName: "Ola" }).returning();
  const [candidate] = await db.insert(users).values({ ...person, email: volunteer, firstName: "Maya" }).returning();
  userIds.push(owner!.id, candidate!.id);
  const [task] = await db.insert(networkTasks).values({
    id: taskId, organizationId: orgId, ownerUserId: owner!.id, assigneeUserId: candidate!.id,
    title: "Task", description: "Task", status: "open",
  }).returning();
  const [matching] = await db.insert(matchmakingRuns)
    .values({ taskId, moduleId: "test", moduleVersion: "1", decision: "propose" }).returning();
  const [proposal] = await db.insert(matchmakingProposals).values({
    taskId, runId: matching!.id, candidateUserId: candidate!.id, token: randomBytes(32).toString("hex"),
    expiresAt: new Date(Date.now() + 86_400_000),
  }).returning();

  const offer = { task: task!, proposal: proposal!, candidate: candidate!, reasons: [], organizationDisplayName: null };
  // Refused first: once the task's email has gone out, it isn't sent again.
  refuse = true;
  assert.equal((await sendTaskMatchOfferEmail(offer)).ok, false);
  assert.equal((await sendTaskHandoffEmailIfNeeded({ task: task!, previousStatus: "draft" })).ok, false);
  refuse = false;
  assert.deepEqual(await sendTaskMatchOfferEmail(offer), { ok: true });
  assert.deepEqual(await sendTaskHandoffEmailIfNeeded({ task: task!, previousStatus: "draft" }), { ok: true });
  process.env.MATCHMAKER_SKIP_EMAIL = "true";
  assert.deepEqual(await sendTaskMatchOfferEmail(offer), { ok: true, skipped: true });
  assert.deepEqual(sent.map((m) => m.to), Array(4).fill(volunteer));

  // What people get still works.
  const link = `https://example.org/match/offer/${proposal!.token}`;
  for (const part of [`"${link}?action=accept"`, `"${link}?action=decline"`, `"${link}"`]) {
    assert.ok(sent[2]!.html.includes(part), part);
  }
  const routeToken = tokenFromReplyLocalPart(sent[3]!.reply_to![0]!.split("@")[0]!)!;
  assert.equal(decodeTaskEmailRouteToken(routeToken)!.taskId, taskId);

  const log = await db.select().from(communicationEvents).where(eq(communicationEvents.organizationId, orgId));
  const mails = await db.select().from(emailEvents).where(eq(emailEvents.recipient, volunteer));
  const [after] = await db.select().from(networkTasks).where(eq(networkTasks.id, taskId));
  assert.deepEqual(log.map((e) => e.body).sort(), ["Handoff: Task", "Match offer: Task"]);
  assert.deepEqual(mails.map((e) => [e.emailType, e.status]).sort(), [
    ["task_handoff", "failed"], ["task_handoff", "sent"],
    ["task_match_offer", "failed"], ["task_match_offer", "sent"], ["task_match_offer", "skipped"],
  ]);
  assert.deepEqual(after!.history.map((h) => h.kind), ["handoff_email_not_sent", "handoff_email_unsure", "handoff_email_sent"]);
  assert.equal(mails.filter((e) => e.errorMessage?.startsWith("We can't send this:")).length, 2);
  const all = JSON.stringify([log, mails, after]);
  const refused = tokenFromReplyLocalPart(sent[1]!.reply_to![0]!.split("@")[0]!)!;
  for (const key of [proposal!.token, ...routeToken.split("."), refused.split(".")[1]!]) assert.ok(!all.includes(key));

  // The offer of a task without an organization is only in our list of emails.
  delete process.env.MATCHMAKER_SKIP_EMAIL;
  await db.insert(organizationMembers).values({ organizationId: orgId, userId: owner!.id });
  assert.deepEqual(await sendTaskMatchOfferEmail({ ...offer, task: { ...task!, organizationId: null } }), { ok: true });
  const logged = () => db.select().from(communicationEvents).where(eq(communicationEvents.organizationId, orgId));
  assert.equal((await logged()).length, log.length);
  const offers = await db.select().from(emailEvents).where(eq(emailEvents.recipient, volunteer));
  assert.equal(offers.length, mails.length + 1);
});
