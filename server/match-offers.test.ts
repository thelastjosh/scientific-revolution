/** Saying yes or no to a task from the link in an offer. Needs a migrated, throwaway Postgres on this machine. */
import assert from "node:assert/strict";
import net, { type AddressInfo } from "node:net";
import type { Server } from "node:http";
import { randomBytes } from "node:crypto";
import { after, afterEach, before, test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import { and, desc, eq, inArray } from "drizzle-orm";

const database = new URL(process.env.POSTGRES_URL ?? "postgres://unset");
const local = ["localhost", "127.0.0.1"];
assert.ok(local.includes(database.hostname), "Run this against a local database only.");

const run = randomBytes(4).toString("hex");
const address = (name: string) => `${name}-${run}@example.org`;
const password = randomBytes(12).toString("hex");
const orgId = `org-offers-${run}`;

// The matcher weighs everyone in the database by the words they share with a task.
// These words exist only in this run, so nobody else can come first, or close.
const words = ["kelp", "tides", "maps", "boats"].map((w) => w + run);

const ownerPrivate = {
  email: address("owner"),
  firstName: `Ownerfirst${run}`,
  lastName: `Ownerlast${run}`,
  bio: `Owner bio ${run}`,
  profileMarkdown: `Owner profile ${run}`,
  relationshipMarkdown: `Owner relationships ${run}`,
  phoneNumber: "+1 555 0142",
};
const taskPrivate = {
  rawSourceDoc: `Notes to self ${run}`,
  deliveryChannels: [{ kind: "email", address: address("contact") }],
};

const mailSettings = [
  "EMAIL_PROVIDER", "RESEND_API_KEY", "AGENTMAIL_API_KEY", "AGENTMAIL_INBOX_ID",
];
for (const name of [...mailSettings, "MATCHMAKER_MODULE_ID", "MATCHMAKER_RERUN_ON_DECLINE"]) {
  delete process.env[name];
}
Object.assign(process.env, {
  SESSION_SECRET: randomBytes(32).toString("hex"),
  APP_BASE_URL: "https://example.org",
  MATCHMAKER_SKIP_EMAIL: "true",
});

// Only the database and the app under test can be reached. Anything else is stopped and noted.
const allowedPorts = new Set([Number(database.port || 5432)]);
const outbound: string[] = [];
const realConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  const to = typeof first === "object" ? first : { port: first, host: args[1] };
  const host = to.host ?? "localhost";
  if (local.includes(host) && allowedPorts.has(Number(to.port))) {
    return Reflect.apply(realConnect, this, args);
  }
  outbound.push(host);
  process.nextTick(() => this.destroy(new Error(`Tests stay on this machine, not ${host}`)));
  return this;
} as typeof realConnect;

const { createApp } = await import("./app");
const { getDb } = await import("./db");
const { hashPassword } = await import("./auth");
const {
  communicationEvents, emailEvents, matchmakingProposals, matchmakingRuns, networkTasks,
  organizationMembers, organizations, users,
} = await import("@shared/schema");

const db = getDb()!;
let server: Server;
let base: string;
const ids: Record<string, string> = {};
const cookies: Record<string, string> = {};
const realLog = console.log;

async function call(method: string, path: string, cookie = "", body?: unknown) {
  const r = await fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  return {
    status: r.status,
    text,
    json: JSON.parse(text),
    cookie: (r.headers.get("set-cookie") ?? "").split(";")[0]!,
  };
}

let made = 0;
async function newTask(): Promise<string> {
  const id = `T${++made}-${run}`;
  await db.insert(networkTasks).values({
    id, ownerUserId: ids.owner!, organizationId: orgId,
    title: words.slice(0, 2).join(" "), description: words.slice(2).join(" "),
    ...taskPrivate,
  });
  return id;
}

const submit = (taskId: string, who = "owner") =>
  call("POST", `/api/tasks/${taskId}/submit-for-matching`, cookies[who]);
const matching = (taskId: string, who = "owner") =>
  call("GET", `/api/tasks/${taskId}/matchmaking`, cookies[who]);
// People answer from their email, so none of these are signed in.
const read = (token: string) => call("GET", `/api/matchmaking/offer/${token}`);
const accept = (token: string) => call("POST", `/api/matchmaking/offer/${token}/accept`);
const decline = (token: string) => call("POST", `/api/matchmaking/offer/${token}/decline`);

/** A task's newest offer, and what we noted about its email. The key to its link is only with the offer itself. */
async function newestOffer(taskId: string) {
  const [proposal] = await db.select().from(matchmakingProposals)
    .where(eq(matchmakingProposals.taskId, taskId))
    .orderBy(desc(matchmakingProposals.createdAt)).limit(1);
  const mails = await db.select().from(emailEvents)
    .where(and(eq(emailEvents.emailType, "task_match_offer"), eq(emailEvents.userId, proposal!.candidateUserId)));
  const mail = mails.find((m) => m.payload?.proposalId === proposal!.id)!;
  assert.match(proposal!.token, /^[0-9a-f]{64}$/);
  assert.deepEqual(mail.payload, { taskId, proposalId: proposal!.id });
  return { to: mail.recipient, mailStatus: mail.status, token: proposal!.token };
}

/** A task that is out with the best match. */
async function offeredTask() {
  const taskId = await newTask();
  const r = await submit(taskId);
  assert.equal(r.status, 200);
  assert.equal(r.json.decision, "propose");
  const { to, token } = await newestOffer(taskId);
  assert.equal(to, address("first"));
  return { taskId, token };
}

/** Everything an answer to an offer can change. */
async function saved(taskId: string) {
  const [task] = await db.select().from(networkTasks).where(eq(networkTasks.id, taskId));
  const offers = await db.select().from(matchmakingProposals)
    .where(eq(matchmakingProposals.taskId, taskId)).orderBy(matchmakingProposals.createdAt);
  const runs = await db.select().from(matchmakingRuns).where(eq(matchmakingRuns.taskId, taskId));
  return {
    status: task!.status,
    assignee: task!.assigneeUserId,
    history: task!.history.map((h) => [h.kind, h.candidateUserId]),
    offers: offers.map((o) => [o.candidateUserId, o.status]),
    runs: runs.length,
  };
}

before(async () => {
  console.log = () => {};
  const passwordHash = await hashPassword(password);
  const person = (name: string, more = {}) => ({
    email: address(name), passwordHash, firstName: name, lastName: run, ...more,
  });
  const rows = await db.insert(users).values([
    // The owner fits their own task perfectly, and still must never be offered it.
    person("owner", { ...ownerPrivate, skillMarkdown: words.join(" ") }),
    person("first", { skillMarkdown: words.join(" ") }),
    person("second", { bio: words.slice(0, 2).join(" ") }),
    person("outsider"),
    person("admin", { role: "admin" }),
  ]).returning({ id: users.id, email: users.email });
  for (const r of rows) ids[r.email.split("-")[0]!] = r.id;
  await db.insert(organizations).values({ id: orgId, name: orgId });
  await db.insert(organizationMembers).values({ organizationId: orgId, userId: ids.owner!, role: "coordinator" });

  const app = await createApp();
  server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address() as AddressInfo;
  allowedPorts.add(port);
  base = `http://127.0.0.1:${port}`;
  for (const name of Object.keys(ids)) {
    const r = await call("POST", "/api/auth/login", "", { email: address(name), password });
    assert.equal(r.status, 200);
    cookies[name] = r.cookie;
  }
});

afterEach(() => {
  assert.deepEqual(outbound.splice(0), [], "nothing leaves this machine");
});

after(async () => {
  console.log = realLog;
  server?.close();
  server?.closeAllConnections();
  // Tasks, runs, offers and sessions go with the people. The email log stays unless we clear it.
  await db.delete(emailEvents).where(inArray(emailEvents.recipient, Object.keys(ids).map(address)));
  await db.delete(organizations).where(eq(organizations.id, orgId));
  await db.delete(users).where(inArray(users.id, Object.values(ids)));
  await (db.$client as unknown as { end(): Promise<void> }).end();
  net.Socket.prototype.connect = realConnect;
});

test("submitting a task offers it to the best match, once", async () => {
  const taskId = await newTask();
  assert.deepEqual((await matching(taskId)).json.matchmaking, {
    latestRun: null, pendingProposal: null, waitingForMatch: false, lastOffer: null,
  });

  const r = await submit(taskId);
  assert.equal(r.status, 200);
  assert.equal(r.json.decision, "propose");
  assert.equal(r.json.matchmaking.latestRun.id, r.json.runId);
  assert.equal(r.json.matchmaking.lastOffer, null, "it isn't over yet");
  assert.deepEqual((await matching(taskId)).json.matchmaking, r.json.matchmaking);
  const days = (Date.parse(r.json.matchmaking.pendingProposal.expiresAt) - Date.now()) / 86_400_000;
  assert.ok(days > 6.9 && days <= 7, "an offer is open for a week");

  const { to, token } = await newestOffer(taskId);
  assert.equal(to, address("first"));
  assert.ok(!r.text.includes(token), "the owner can't answer for them");

  const offered = await saved(taskId);
  assert.deepEqual(offered, {
    status: "draft", assignee: null, history: [], offers: [[ids.first, "pending"]], runs: 1,
  });
  assert.equal((await submit(taskId)).status, 409);
  assert.deepEqual(await saved(taskId), offered);
});

test("only a task's owner can submit it or see how matching is going", async () => {
  const untouched = await newTask();
  const { taskId } = await offeredTask();
  // Not even an admin, or the person who has the offer.
  for (const who of ["signed out", "outsider", "first", "admin"]) {
    const expected = who === "signed out" ? 401 : 404;
    assert.equal((await submit(untouched, who)).status, expected, who);
    for (const id of [untouched, taskId]) {
      const r = await matching(id, who);
      assert.equal(r.status, expected, who);
      assert.deepEqual(Object.keys(r.json), ["message"], who);
    }
  }
  assert.deepEqual(await saved(untouched), {
    status: "draft", assignee: null, history: [], offers: [], runs: 0,
  });
});

test("the offer page shows the task and nothing about its owner", async () => {
  const { taskId, token } = await offeredTask();
  const secrets = [
    ids.owner!, ...Object.values(ownerPrivate),
    taskPrivate.rawSourceDoc, taskPrivate.deliveryChannels[0]!.address,
  ];
  for (const status of ["pending", "accepted"]) {
    const r = await read(token);
    assert.equal(r.status, 200);
    const { offer } = r.json;
    // Email isn't set up here, so after the yes the page hears that none went out.
    const afterYes = status === "accepted" ? ["taskEmailSent"] : [];
    assert.deepEqual(Object.keys(offer).sort(), ["candidate", "proposal", "reasons", "task", ...afterYes]);
    assert.equal(offer.taskEmailSent, status === "accepted" ? false : undefined);
    assert.deepEqual(offer.task, {
      id: taskId, title: words.slice(0, 2).join(" "), description: words.slice(2).join(" "),
      organizationId: orgId,
    });
    assert.deepEqual(offer.candidate, { firstName: "first", lastName: run });
    assert.equal(offer.proposal.status, status);
    assert.ok(Date.parse(offer.proposal.expiresAt) > Date.now());
    assert.deepEqual(offer.reasons, ["It touches on skills or interests in your profile."]);
    for (const secret of secrets) assert.ok(!r.text.includes(secret), secret);

    if (status === "pending") {
      assert.deepEqual((await saved(taskId)).offers, [[ids.first, "pending"]], "looking is not answering");
      const answer = await accept(token);
      for (const secret of secrets) assert.ok(!answer.text.includes(secret), secret);
    }
  }
});

test("the offer page gets the reasons we have words for, and none of the matcher's own notes", async () => {
  const { taskId, token } = await offeredTask();
  const [{ reasons: notes }] = await db.select().from(matchmakingRuns)
    .where(eq(matchmakingRuns.taskId, taskId)) as [{ reasons: string[] }];
  assert.ok(notes.some((n) => /score \d/.test(n)), "the notes this is about");
  const r = await read(token);
  for (const note of notes) assert.ok(!r.text.includes(note), note);
  assert.doesNotMatch(r.text, /score|margin/i);

  // Admins still see the notes as the matcher wrote them.
  const runs = await call("GET", "/api/admin/matchmaking/runs?limit=200", cookies.admin);
  assert.deepEqual(runs.json.runs.find((x: { taskId: string }) => x.taskId === taskId).reasons, notes);

  const pageReasons = async (reasons: string[]) => {
    await db.update(matchmakingRuns).set({ reasons }).where(eq(matchmakingRuns.taskId, taskId));
    return (await read(token)).json.offer.reasons;
  };
  assert.deepEqual(await pageReasons(["skill overlap score 0.21", "same organization (+0.15)"]), [
    "It touches on skills or interests in your profile.", "It comes from an organization you belong to.",
  ]);
  assert.deepEqual(await pageReasons(["Selected Ada Example", "rules-v0.2 says yes"]), []);
});

test("saying yes gives you the task", async () => {
  const { taskId, token } = await offeredTask();
  const r = await accept(token);
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { ok: true, taskId, taskEmailSent: false });
  assert.deepEqual(await saved(taskId), {
    // No mail service is set up in this file.
    status: "open", assignee: ids.first, history: [["match_accepted", ids.first], ["handoff_email_not_sent", undefined]],
    offers: [[ids.first, "accepted"]], runs: 1,
  });
  assert.equal((await matching(taskId)).json.matchmaking.pendingProposal, null);
});

test("saying no passes the task to the next person, and then it waits", async () => {
  const { taskId, token } = await offeredTask();
  const r = await decline(token);
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, true);
  assert.deepEqual(await saved(taskId), {
    status: "draft", assignee: null, history: [["match_declined", ids.first]],
    offers: [[ids.first, "declined"], [ids.second, "pending"]], runs: 2,
  });

  const next = await newestOffer(taskId);
  assert.equal(next.to, address("second"));
  assert.notEqual(next.token, token);
  assert.equal((await decline(next.token)).status, 200);
  const waiting = {
    status: "draft", assignee: null,
    history: [["match_declined", ids.first], ["match_declined", ids.second]],
    offers: [[ids.first, "declined"], [ids.second, "declined"]], runs: 3,
  };
  assert.deepEqual(await saved(taskId), waiting);
  assert.equal((await matching(taskId)).json.matchmaking.waitingForMatch, true);

  // Trying again doesn't go back to people who said no.
  assert.equal((await submit(taskId)).json.decision, "wait");
  assert.deepEqual(await saved(taskId), { ...waiting, runs: 4 });
});

test("a link works once", async () => {
  for (const [answer, status] of [[accept, "accepted"], [decline, "declined"]] as const) {
    const { taskId, token } = await offeredTask();
    assert.equal((await answer(token)).status, 200);
    const settled = await saved(taskId);
    for (const again of [accept, decline]) {
      const r = await again(token);
      assert.equal(r.status, 400);
      assert.equal(r.json.message, `Offer already ${status}`);
      assert.deepEqual(await saved(taskId), settled);
    }
  }
});

const runOut = (token: string) =>
  db.update(matchmakingProposals).set({ expiresAt: new Date(Date.now() - 1000) })
    .where(eq(matchmakingProposals.token, token));

test("once an offer runs out unanswered, the owner can ask again", async () => {
  const { taskId, token } = await offeredTask();
  assert.equal((await submit(taskId)).status, 409, "there is still time to answer");

  await runOut(token);
  const { matchmaking } = (await matching(taskId)).json;
  assert.equal(matchmaking.pendingProposal, null, "nobody is being waited for");
  assert.equal(matchmaking.waitingForMatch, false);
  assert.equal((await read(token)).json.offer.proposal.status, "expired");

  const r = await submit(taskId);
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.decision, "propose");
  const again = await newestOffer(taskId);
  assert.notEqual(again.token, token);
  assert.equal((await submit(taskId)).status, 409, "the new offer has time left");
  assert.equal((await accept(again.token)).status, 200);
  assert.equal((await saved(taskId)).assignee, ids.first);
});

test("the owner hears that an offer ran out or was turned down", async () => {
  const { taskId, token } = await offeredTask();
  await runOut(token);
  assert.equal((await matching(taskId)).json.matchmaking.lastOffer, "expired");

  // Asking again starts a new offer, so the old one is no longer news.
  assert.equal((await submit(taskId)).json.matchmaking.lastOffer, null);
  const again = await newestOffer(taskId);

  // A no sends the task on to the next person, and that offer is open.
  assert.equal((await decline(again.token)).status, 200);
  const passedOn = (await matching(taskId)).json.matchmaking;
  assert.ok(passedOn.pendingProposal);
  assert.equal((await newestOffer(taskId)).to, address("second"));
  assert.equal(passedOn.lastOffer, null);

  // When they say no too, nobody is left to ask, and nothing here says who was.
  assert.equal((await decline((await newestOffer(taskId)).token)).status, 200);
  const r = await matching(taskId);
  assert.equal(r.json.matchmaking.lastOffer, "declined");
  assert.equal(r.json.matchmaking.waitingForMatch, true);
  for (const name of ["first", "second"]) {
    assert.ok(!r.text.includes(ids[name]!) && !r.text.includes(address(name)), name);
  }
});

test("a task's owner is sent what the page shows, and who it is once someone says yes", async () => {
  const taskId = await newTask();
  const names = ["first", "second"];
  /** Everything the owner can load about the task and its matching. */
  const ownerSees = async () => {
    const [status, tasks, dashboard, events] = await Promise.all([
      matching(taskId),
      call("GET", "/api/tasks", cookies.owner),
      call("GET", "/api/dashboard", cookies.owner),
      call("GET", `/api/org/${orgId}/network-events`, cookies.owner),
    ]);
    for (const r of [status, tasks, dashboard, events]) assert.equal(r.status, 200);
    const mine = (r: typeof tasks) => r.json.tasks.find((t: { id: string }) => t.id === taskId);
    assert.deepEqual(mine(dashboard), mine(tasks));
    return {
      matchmaking: status.json.matchmaking,
      task: mine(tasks),
      events: events.json.events.filter((e: { taskId: string }) => e.taskId === taskId),
    };
  };
  const namesNobody = (seen: unknown, when: string) => {
    const text = JSON.stringify(seen);
    for (const name of names) {
      for (const hint of [ids[name]!, address(name), `${name} ${run}`]) assert.ok(!text.includes(hint), when);
    }
  };
  /** What goes in the organization's log when an offer is really emailed. */
  const logged = async () => {
    const { to, token } = await newestOffer(taskId);
    const link = `https://example.org/match/offer/${token}`;
    const id = randomBytes(8).toString("hex");
    await db.insert(communicationEvents).values({
      organizationId: orgId, traceId: `match-offer-${id}`, dedupeKey: `test:match_offer:${id}`,
      direction: "outbound", channel: "email", threadKey: `match-offer:${id}`, taskId,
      actorExternalHandle: to, body: "Match offer", payload: { provider: "test", offerPage: link, acceptPage: link },
      occurredAt: new Date(),
    });
    return token;
  };

  const submitted = await submit(taskId);
  namesNobody(submitted.json, "submitted");
  const firstToken = await logged();
  const waiting = await ownerSees();
  namesNobody(waiting, "waiting");
  assert.ok(waiting.matchmaking.pendingProposal);
  assert.equal(waiting.events.length, 1);
  assert.equal(waiting.events[0].body, "Match offer");

  await runOut(firstToken);
  const over = await ownerSees();
  namesNobody(over, "ran out");
  assert.equal(over.matchmaking.lastOffer, "expired");

  namesNobody((await submit(taskId)).json, "submitted again");
  assert.equal((await decline(await logged())).status, 200);
  const passedOn = await ownerSees();
  namesNobody(passedOn, "turned down");
  assert.deepEqual(passedOn.task.history.map((h: { kind: string }) => h.kind), ["match_declined"]);

  const lastToken = await logged();
  assert.equal((await accept(lastToken)).status, 200);
  const accepted = await ownerSees();
  assert.equal(accepted.task.assigneeUserId, ids.second);
  assert.equal(accepted.task.history.find((h: { kind: string }) => h.kind === "match_accepted").candidateUserId, ids.second);
  names.splice(1);
  namesNobody(accepted, "someone else said yes");
  for (const token of [firstToken, lastToken]) assert.ok(!JSON.stringify(accepted).includes(token));

  // Admins still see who was asked.
  const runs = await call("GET", "/api/admin/matchmaking/runs?limit=200", cookies.admin);
  const asked = runs.json.runs.filter((r: { taskId: string }) => r.taskId === taskId);
  assert.ok(asked.some((r: { proposedUserId: string }) => r.proposedUserId === ids.first));
});

test("while no match is found, the owner sees why", async () => {
  const { taskId, token } = await offeredTask();
  await decline(token);
  await decline((await newestOffer(taskId)).token);
  const { latestRun } = (await matching(taskId)).json.matchmaking;
  assert.equal(latestRun.reasons.length, 1);
  assert.match(latestRun.reasons[0], /^((Top score|Margin) below threshold|No eligible candidates)$/, "the kind of reason, without a score");
});

test("a late yes or no gets a kind answer and changes nothing", async () => {
  const { taskId, token } = await offeredTask();
  await runOut(token);
  const answerLate = async () => {
    const before = await saved(taskId);
    // Twice, because people press again.
    for (const answer of [accept, decline, accept, decline]) {
      const r = await answer(token);
      assert.equal(r.status, 410);
      assert.match(r.json.message, /ran out .* Thank you/);
    }
    assert.deepEqual(await saved(taskId), before);
  };

  await answerLate();
  assert.equal((await submit(taskId)).json.decision, "propose");
  const again = await newestOffer(taskId);
  await answerLate();
  assert.ok((await matching(taskId)).json.matchmaking.pendingProposal);
  assert.equal((await newestOffer(taskId)).token, again.token);

  assert.equal((await accept(again.token)).status, 200);
  await answerLate();

  // Older offers may already be saved as run out. They get the same answer.
  await db.update(matchmakingProposals).set({ status: "expired" })
    .where(eq(matchmakingProposals.token, token));
  await answerLate();
});

test("the admin numbers count a run-out offer as expired, not pending", async () => {
  await offeredTask();
  await runOut((await offeredTask()).token);
  const count = async () => {
    const now = Date.now();
    const rows = await db.select().from(matchmakingProposals);
    const open = rows.filter((o) => o.status === "pending" && o.expiresAt.getTime() >= now).length;
    const answered = rows.filter((o) => ["accepted", "declined"].includes(o.status)).length;
    return { pending: open, expired: rows.length - open - answered };
  };
  // Other test files share this database. An offer that comes and goes while we ask can't be told from a wrong
  // count, so try again: a count that is really wrong stays wrong.
  let last: unknown;
  for (let tries = 0; tries < 50; tries++) {
    const before = await count();
    const r = await call("GET", "/api/admin/matchmaking/metrics", cookies.admin);
    assert.equal(r.status, 200);
    const { pendingProposals, expiredProposals } = r.json.metrics.totals;
    last = { counted: { pending: pendingProposals, expired: expiredProposals }, before };
    if (isDeepStrictEqual({ pending: pendingProposals, expired: expiredProposals }, before)) return;
  }
  assert.fail(`the numbers never matched the offers: ${JSON.stringify(last)}`);
});

test("a link nobody was sent does nothing", async () => {
  const { taskId } = await offeredTask();
  const offered = await saved(taskId);
  for (const token of [randomBytes(32).toString("hex"), taskId, "%20"]) {
    for (const use of [read, accept, decline]) {
      const r = await use(token);
      assert.equal(r.status, 404);
      assert.deepEqual(r.json, { message: "Offer not found" });
    }
  }
  assert.deepEqual(await saved(taskId), offered);
});

test("after someone else says yes, a used link and a second submit change nothing", async () => {
  const { taskId, token } = await offeredTask();
  assert.equal((await decline(token)).status, 200);
  assert.equal((await accept((await newestOffer(taskId)).token)).status, 200);
  const taken = await saved(taskId);
  assert.equal(taken.status, "open");
  assert.equal(taken.assignee, ids.second);

  // The first person changes their mind, too late.
  const late = await accept(token);
  assert.equal(late.status, 400);
  assert.equal(late.json.message, "Offer already declined");
  // And the owner can't send it out again.
  const r = await submit(taskId);
  assert.equal(r.status, 400);
  assert.equal(r.json.message, "Only draft tasks can be submitted for matching");
  assert.deepEqual(await saved(taskId), taken);
});

test("MATCHMAKER_SKIP_EMAIL keeps offers from being sent, even with email set up", async () => {
  // Not a real key, and the guard above stops the request before it leaves.
  Object.assign(process.env, { EMAIL_PROVIDER: "resend", RESEND_API_KEY: "re_not_a_key" });
  try {
    const { taskId, token } = await offeredTask();
    assert.equal((await newestOffer(taskId)).mailStatus, "skipped");
    assert.equal((await decline(token)).status, 200);
    assert.equal((await newestOffer(taskId)).mailStatus, "skipped");
    assert.deepEqual(outbound, []);

    // With the switch off the same step does reach for the network, so the guard is looking.
    process.env.MATCHMAKER_SKIP_EMAIL = "false";
    assert.equal((await submit(await newTask())).status, 200);
    assert.deepEqual([...new Set(outbound.splice(0))], ["api.resend.com"]);
  } finally {
    process.env.MATCHMAKER_SKIP_EMAIL = "true";
    for (const name of mailSettings) delete process.env[name];
  }
});
