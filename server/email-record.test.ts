/** What happens when we can't note an email down. Needs a migrated, throwaway Postgres on this machine. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, afterEach, before, beforeEach, mock, test } from "node:test";
import { and, count, eq, inArray, like, sql } from "drizzle-orm";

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
const { adminSendTestEmail } = await import("./admin-member-notify-service");
const {
  adminEvents, communicationEvents, emailEvents, matchmakingProposals, matchmakingRuns, networkTasks, organizations,
  users,
} = await import("@shared/schema");

const db = getDb()!;
const run = randomBytes(4).toString("hex");
const orgId = `email-record-${run}`;
const volunteer = `email-record-volunteer-${run}@example.org`;
const title = `Kelp ${run}`;
const words = `Private words ${run}`;
const token = randomBytes(32).toString("hex");
const mails: { to: string; subject: string; html: string; reply_to?: string[] }[] = [];
/** What the mail service does with an email. */
let service: "takes it" | "refuses" | "can't be reached" = "takes it";
let sentId = (n: number) => `kept-${run}-${n}`;
let ownerId: string;
let volunteerId: string;
let proposal: typeof matchmakingProposals.$inferSelect;
let errors: { mock: { calls: { arguments: unknown[] }[] } };
const realFetch = globalThis.fetch;

before(async () => {
  globalThis.fetch = async (input, init) => {
    assert.equal(input instanceof Request ? input.url : String(input), "https://api.resend.com/emails");
    const mail = JSON.parse(String(init?.body));
    mails.push(mail);
    if (service === "can't be reached") throw new Error(`No answer about ${mail.to}`);
    if (service === "refuses") {
      const message = `We can't send this to ${mail.to}: ${mail.html}`;
      return Response.json({ name: "validation_error", statusCode: 422, message }, { status: 422 });
    }
    return Response.json({ id: sentId(mails.length) });
  };
  const person = { passwordHash: "unused", lastName: "Writer" };
  const [owner] = await db.insert(users)
    .values({ ...person, email: `email-record-owner-${run}@example.org`, firstName: "Ola" }).returning();
  const [helper] = await db.insert(users).values({ ...person, email: volunteer, firstName: "Maya" }).returning();
  ownerId = owner!.id;
  volunteerId = helper!.id;
  await db.insert(organizations).values({ id: orgId, name: orgId });
  const task = await newTask();
  const [matching] = await db.insert(matchmakingRuns)
    .values({ taskId: task.id, moduleId: "test", moduleVersion: "1", decision: "propose" }).returning();
  [proposal] = await db.insert(matchmakingProposals).values({
    taskId: task.id, runId: matching!.id, candidateUserId: volunteerId, token,
    expiresAt: new Date(Date.now() + 86_400_000),
  }).returning() as [typeof proposal];
});

beforeEach(() => {
  mails.length = 0;
  service = "takes it";
  sentId = (n) => `kept-${run}-${n}-${randomBytes(4).toString("hex")}`;
  errors = mock.method(console, "error", () => {});
});

afterEach(async () => {
  mock.restoreAll();
  await db.execute(sql.raw(`drop trigger if exists ${broken} on email_events`));
  await db.execute(sql.raw(`drop function if exists ${broken}`));
});

after(async () => {
  globalThis.fetch = realFetch;
  try {
    await db.delete(emailEvents).where(like(emailEvents.recipient, `%${run}@%`));
    await db.delete(networkTasks).where(eq(networkTasks.organizationId, orgId));
    await db.delete(organizations).where(eq(organizations.id, orgId));
    await db.delete(adminEvents).where(eq(adminEvents.actorUserId, ownerId));
    await db.delete(users).where(inArray(users.id, [ownerId, volunteerId]));
  } finally {
    await (db.$client as unknown as { end(): Promise<void> }).end();
  }
});

async function newTask() {
  const [task] = await db.insert(networkTasks).values({
    id: `T-${randomBytes(6).toString("hex")}`, organizationId: orgId, ownerUserId: ownerId, assigneeUserId: volunteerId,
    title, description: words, status: "open",
  }).returning();
  return task!;
}

const broken = `email_record_${run}`;

/** Postgres refuses every note about an email to the volunteer. Its own error repeats the whole row, address and all. */
async function breakRecord() {
  await db.execute(sql.raw(`create function ${broken}() returns trigger language plpgsql as $$
    begin new.email_type := null; return new; end $$`));
  await db.execute(sql.raw(`create trigger ${broken} before insert on email_events for each row
    when (new.recipient = '${volunteer}') execute function ${broken}()`));
}

const kinds = {
  task_match_offer: async () => {
    const task = await newTask();
    const answer = await sendTaskMatchOfferEmail({
      task, proposal, candidate: { id: volunteerId, email: volunteer, firstName: "Maya" } as typeof users.$inferSelect,
      reasons: [], organizationDisplayName: null,
    });
    return { answer, taskId: task.id };
  },
  task_handoff: async () => {
    const task = await newTask();
    return { answer: await sendTaskHandoffEmailIfNeeded({ task, previousStatus: "draft" }), taskId: task.id };
  },
  admin_test: async () => {
    const answer = await adminSendTestEmail({
      targetUserId: volunteerId, actorUserId: ownerId, subject: title, body: words,
    });
    return { answer: { ...answer, detail: undefined }, taskId: null };
  },
};

const notesAbout = async (taskId: string | null) => {
  if (!taskId) return null;
  const [task] = await db.select().from(networkTasks).where(eq(networkTasks.id, taskId));
  return task!.history.map((h) => [h.kind, h.to]);
};
const records = async () =>
  (await db.select({ n: count() }).from(emailEvents).where(eq(emailEvents.recipient, volunteer)))[0]!.n;

for (const [emailType, send] of Object.entries(kinds)) {
  for (const [does, status] of [["takes it", "sent"], ["refuses", "failed"], ["can't be reached", "failed"], ["isn't set up", "skipped"]] as const) {
    test(`${emailType}: when the mail service ${does}, a note we can't save changes only the server log`, async () => {
      if (does === "isn't set up") {
        delete process.env.EMAIL_PROVIDER;
        delete process.env.RESEND_API_KEY;
      } else service = does;
      try {
        const attempt = async () => {
          mails.length = 0;
          const { answer, taskId } = await send();
          const went = mails.map((m) => [m.to, m.subject]);
          return { taskId, seen: { answer, went, notes: await notesAbout(taskId) } };
        };
        const start = await records();
        const noted = await attempt();
        assert.equal(await records(), start + 1);
        assert.deepEqual(errors.mock.calls, []);
        assert.equal(noted.seen.answer.ok, status === "sent");
        assert.equal(noted.seen.went.length, status === "skipped" ? 0 : 1);

        await breakRecord();
        const missed = await attempt();
        assert.equal(await records(), start + 1, "the note was meant to fail");
        // The mail service's words repeat the email, and so the task or the reply address in it.
        const same = (seen: typeof noted.seen) => JSON.stringify(seen).replace(/T-[0-9a-f]{12}/g, "T");
        assert.equal(same(missed.seen), same(noted.seen));

        assert.equal(errors.mock.calls.length, 1);
        const said = errors.mock.calls[0]!.arguments.map(String).join(" ");
        const task = missed.taskId ? `, task ${missed.taskId}` : "";
        assert.equal(said.split("\n")[0], `[email-record/${emailType} ${status}${task}] error 23502`);
        for (const secret of [volunteer, "@example.org", title, words, token, "https://", "No answer", "can't send"]) {
          assert.ok(!said.includes(secret), secret);
        }
      } finally {
        Object.assign(process.env, { EMAIL_PROVIDER: "resend", RESEND_API_KEY: "re_not_a_key" });
      }
    });
  }
}

test("a task email whose note is missing isn't sent again when the task is reopened", async () => {
  await breakRecord();
  const { taskId } = await kinds.task_handoff();
  const [task] = await db.select().from(networkTasks).where(eq(networkTasks.id, taskId));
  assert.deepEqual(await sendTaskHandoffEmailIfNeeded({ task: task!, previousStatus: "draft" }), {
    ok: true, skipped: "already_sent",
  });
  assert.equal(mails.length, 1);
});

test("an offer that went out counts as sent, even when the organization's message log can't be written", async () => {
  // Longer than the log has room for.
  sentId = (n) => `kept-${run}-${n}-${"x".repeat(300)}`;
  const { answer, taskId } = await kinds.task_match_offer();
  const [log] = await db.select({ n: count() }).from(communicationEvents).where(eq(communicationEvents.taskId, taskId));
  assert.equal(log!.n, 0, "the log was meant to fail");
  assert.deepEqual(answer, { ok: true });
  const noted = await db.select().from(emailEvents)
    .where(and(eq(emailEvents.recipient, volunteer), eq(emailEvents.emailType, "task_match_offer")));
  assert.deepEqual(noted.filter((e) => e.payload?.taskId === taskId).map((e) => e.status), ["sent"]);
  assert.equal(errors.mock.calls.length, 1);
  assert.match(String(errors.mock.calls[0]!.arguments[0]), /^\[match-offer\/email-log\] error 22001\n/);
});
