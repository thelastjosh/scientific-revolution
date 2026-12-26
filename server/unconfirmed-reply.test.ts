/** What a task's owner is told about email replies, confirmed or not, and about a yes. Needs a migrated, throwaway Postgres on this machine. */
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
const { emailEvents, matchmakingProposals, matchmakingRuns, networkTasks, users } = await import("@shared/schema");

const db = getDb()!;
const [withReplies, without, answered, saidYes] = [1, 2, 3, 4].map((n) => `T-${run}-${n}`) as [string, string, string, string];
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

test("after a real yes, the owner reads that someone said yes and when, and no name or address", async () => {
  await db.insert(networkTasks).values({
    id: saidYes, ownerUserId: ownerId, title: "Task", description: "Task", status: "draft", history: [],
  });
  const offer = async () => {
    const [matching] = await db.insert(matchmakingRuns)
      .values({ taskId: saidYes, moduleId: "test", moduleVersion: "1", decision: "propose" }).returning();
    const token = randomBytes(32).toString("hex");
    await db.insert(matchmakingProposals).values({
      taskId: saidYes, runId: matching!.id, candidateUserId: volunteerId, token,
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    return token;
  };
  const answer = async (token: string, how: "accept" | "decline") =>
    assert.equal((await fetch(`${base}/api/matchmaking/offer/${token}/${how}`, { method: "POST" })).status, 200);
  const cookie = await signInOwner();
  const seen = async (path: string) => {
    const response = await fetch(base + path, { headers: { cookie } });
    assert.equal(response.status, 200, path);
    return ((await response.json()) as { tasks: Seen[] }).tasks.find((t) => t.id === saidYes)!;
  };

  const token = await offer();
  assert.equal(confirmedReplyText((await seen("/api/tasks")).history), null, "nothing while the offer is out");
  await answer(token, "accept");
  let said = "";
  for (const path of ["/api/dashboard", "/api/tasks"]) {
    const task = await seen(path);
    const yes = task.history.find((h) => h.kind === "match_accepted")!;
    said = `Someone we offered this task to said yes on ${shown(String(yes.at))}.`;
    // No mail service is set up here, so the owner also reads that the email didn't go out.
    const { at } = task.history.find((h) => h.kind === "handoff_email_not_sent")!;
    assert.equal(
      confirmedReplyText(task.history),
      `Our email with this task didn't go out on ${shown(String(at))}. The person who said yes can still read the task on the page where they answered. To try again, set the status to draft and save, then to open and save. If it fails again, ask an admin. ${said} This page doesn't show who it was. ${ifAsked}`,
      path,
    );
    assert.equal(replyLine(task.history), `Someone said yes, but our email with the task didn't go out on ${shown(String(at))}`, path);
    const emailed = task.history.filter((h) => h.kind !== "handoff_email_not_sent");
    assert.equal(confirmedReplyText(emailed), `${said} This page doesn't show who it was. ${ifAsked}`, path);
    assert.equal(replyLine(emailed), `Someone said yes on ${day(String(yes.at))}`, path);
    for (const hidden of ["Maya", "Writer", address("volunteer")]) {
      assert.ok(!JSON.stringify(task).includes(hidden), `${path}: ${hidden}`);
    }
  }

  // Put back to draft and offered again, and this time the answer is no, so nobody has it. The yes still happened.
  const saved = await fetch(`${base}/api/tasks/${saidYes}`, {
    method: "PUT", headers: { "Content-Type": "application/json", cookie }, body: JSON.stringify({ status: "draft" }),
  });
  assert.equal(saved.status, 200);
  await answer(await offer(), "decline");
  const { history } = await seen("/api/tasks");
  assert.deepEqual(history.map((h) => h.kind).filter((k) => String(k).startsWith("match_")), ["match_accepted", "match_declined", "match_released"]);
  assert.ok(confirmedReplyText(history)!.startsWith(said));
  assert.match(replyLine(history)!, /^Someone said yes on .*\d/, "dated, so it isn't taken for the newer offer");
});

const ifAsked = "If you put the task back to draft for a small edit, set the status to open and save, and it stays theirs. If you submit it for matching instead, we look for someone else, and it's no longer theirs.";
type Seen = { id: string; history: Record<string, unknown>[] };
const reply = (at: unknown, extra = {}) => ({ kind: "email_reply_unconfirmed", at, ...extra });
const shown = (at: string) => new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const day = (at: string) => new Date(at).toLocaleDateString(undefined, { dateStyle: "medium" });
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

const yes = (at: unknown, extra = {}) => ({ kind: "match_accepted", at, ...extra });

test("a yes, then replies: the list shows the reply, and the task shows both", () => {
  const unsure = [yes(first), reply(last)];
  assert.equal(replyLine(unsure), "A reply came that we couldn't confirm");
  assert.ok(confirmedReplyText(unsure)!.startsWith(`Someone we offered this task to said yes on ${shown(first)}.`));
  assert.match(unconfirmedReplyText(unsure)!, /couldn't confirm/);

  const sure = [yes(first), confirmed(last, { name: "Maya Writer" })];
  assert.equal(replyLine(sure), "A reply came");
  const text = confirmedReplyText(sure)!;
  assert.ok(text.startsWith(
    `Someone we offered this task to said yes on ${shown(first)}. ${ifAsked} Maya Writer replied to this task by email on ${shown(last)}.`,
  ), text);
  assert.doesNotMatch(text, /doesn't show who/, "a name is right there");
});

test("replies, then a yes: the list shows the yes, and the task shows both in that order", () => {
  const said = `Someone we offered this task to said yes on ${shown(last)}. This page doesn't show who it was. ${ifAsked}`;

  const unsure = [reply(first), yes(last)];
  assert.equal(replyLine(unsure), `Someone said yes on ${day(last)}`);
  assert.equal(confirmedReplyText(unsure), said);
  assert.match(unconfirmedReplyText(unsure)!, /couldn't confirm/);

  const sure = [confirmed(first), yes(last)];
  assert.equal(replyLine(sure), `Someone said yes on ${day(last)}`);
  const text = confirmedReplyText(sure)!;
  assert.ok(text.startsWith(`An email reply to this task came on ${shown(first)}.`), text);
  assert.ok(text.endsWith(` ${said}`), text);

  assert.equal(replyLine([confirmed(first), yes(middle), reply(last)]), "A reply came that we couldn't confirm");
});

const who = "This page doesn't show who it was.";
const maybeNot = "may not be from the person who said yes.";

test("a yes, then a filed reply without a name: the note doesn't pass it off as the volunteer's", () => {
  assert.equal(
    confirmedReplyText([yes(first), confirmed(last)]),
    `Someone we offered this task to said yes on ${shown(first)}. ${who} ${ifAsked} An email reply to this task came on ${shown(last)}. It ${maybeNot} The words aren't shown on this page. If you're in touch with the person who wrote, you can ask them.`,
  );
  const more = confirmedReplyText([yes(first), confirmed(middle, { name: "Maya Writer" }), confirmed(last)])!;
  assert.ok(more.includes(`${who} ${ifAsked} More than one email reply to this task came. The latest came on ${shown(last)}, and ${maybeNot}`), more);
  assert.ok(confirmedReplyText([yes(undefined), confirmed(undefined), confirmed(undefined)])!.includes(` came. The latest ${maybeNot}`));
});

test("in every order of yes, replies and new match, the note is true and says nothing twice", () => {
  const kinds = {
    yes, named: (at: string) => confirmed(at, { name: "Maya Writer" }), nameless: confirmed, unsure: reply,
    released: (at: string) => ({ kind: "match_released", at }),
    unsent: (at: string) => ({ kind: "handoff_email_not_sent", at }),
    needsOrg: (at: string) => ({ kind: "handoff_email_needs_organization", at }),
    sent: (at: string) => ({ kind: "handoff_email_sent", at }),
  };
  type Kind = keyof typeof kinds;
  let orders: Kind[][] = [[]];
  for (let length = 1; length <= 5; length++) {
    orders = orders.flatMap((o) => (Object.keys(kinds) as Kind[]).map((k) => [...o, k]));
    for (const order of orders) {
      const history = order.map((k, i) => kinds[k](`2026-12-2${i}T09:00:00.000Z`));
      const notes = [confirmedReplyText(history), unconfirmedReplyText(history)].filter((n) => n !== null);
      const text = notes.join(" ");
      const lastYes = order.lastIndexOf("yes");
      const lastFiled = Math.max(order.lastIndexOf("named"), order.lastIndexOf("nameless"));
      const nameless = order[lastFiled] === "nameless";
      const label = `${order.join(", ")}: ${text}`;

      assert.equal(text.includes("said yes on"), lastYes >= 0, label);
      assert.equal(text.includes(who), lastYes >= 0 && (lastFiled < lastYes || nameless), label);
      assert.equal(text.includes(maybeNot), lastYes >= 0 && lastFiled > lastYes && nameless, label);
      assert.equal(text.includes("Maya Writer"), order[lastFiled] === "named", label);
      assert.equal(text.includes("Since then you asked for a new match"), lastYes >= 0 && order.lastIndexOf("released") > lastYes, label);
      assert.equal(text.includes("couldn't confirm"), order.lastIndexOf("unsure") > lastFiled, label);
      const clears = Math.max(...(["yes", "released", "sent"] as const).map((k) => order.lastIndexOf(k)));
      const unsentAt = Math.max(order.lastIndexOf("unsent"), order.lastIndexOf("needsOrg"));
      assert.equal(text.includes("didn't go out"), unsentAt > clears, label);
      const holds = lastYes > order.lastIndexOf("released");
      assert.equal(text.includes("The person who said yes can still"), unsentAt > clears && holds && order[unsentAt] === "unsent", label);
      const line = replyLine(history);
      assert.equal(!!line?.includes("didn't go out"), unsentAt > clears, label);
      assert.equal(!!line?.startsWith("Someone said yes, but"), unsentAt > clears && holds && line!.indexOf("A reply") < 0, label);
      for (const note of notes) {
        const sentences = note.split(/(?<=\.) (?=[A-Z])/);
        assert.equal(new Set(sentences).size, sentences.length, label);
      }
    }
  }
});

test("a yes: nothing else in the entry reaches the note, and a missing time is left out", () => {
  assert.equal(
    confirmedReplyText([yes(undefined, { candidateUserId: "someone-id", name: "Maya Writer", proposalId: "p" })]),
    `Someone we offered this task to said yes. This page doesn't show who it was. ${ifAsked}`,
  );
});

test("after a new match, the first yes stays with what came of it, until the next yes", () => {
  const released = { kind: "match_released", at: middle };
  const gone = "Since then you asked for a new match, so it isn't theirs any more.";
  const text = confirmedReplyText([yes(first), released])!;
  assert.ok(text.includes(shown(first)) && text.endsWith(gone), text);
  const written = confirmedReplyText([yes(first), confirmed(first, { name: "Maya Writer" }), released])!;
  assert.match(written, new RegExp(`${gone} Maya Writer replied`));
  const next = confirmedReplyText([yes(first), released, yes(last)])!;
  assert.ok(next.includes(shown(last)) && next.endsWith(ifAsked), next);
});

test("a yes without a time still shows in the list, without a date", () => {
  assert.equal(replyLine([yes(undefined)]), "Someone said yes");
});

test("a no, or an agent's step, says nothing about a yes", () => {
  for (const kind of ["match_declined", "agent_offer_working", "agent_offer_done"]) {
    const history = [{ kind, at: last }];
    assert.deepEqual([confirmedReplyText(history), replyLine(history)], [null, null], kind);
  }
});
