/** The agent gateway's locks. Needs a migrated, throwaway Postgres on this machine. */
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { format } from "node:util";
import { eq, inArray } from "drizzle-orm";

const host = new URL(process.env.POSTGRES_URL ?? "postgres://unset").hostname;
assert.ok(["localhost", "127.0.0.1"].includes(host), "Run this against a local database only.");

const run = randomBytes(4).toString("hex");
const unique = () => randomBytes(6).toString("hex");
const address = (name: string) => `gateway-${name}-${run}@example.org`;
const password = randomBytes(12).toString("hex");
const minute = 60_000;

Object.assign(process.env, {
  HUMAN_CHECK: "off",
  SESSION_SECRET: randomBytes(32).toString("hex"),
  TASK_EMAIL_ROUTE_SECRET: randomBytes(32).toString("hex"),
});

const { createApp } = await import("./app");
const { getDb } = await import("./db");
const { hashPassword } = await import("./auth");
const { applyInboundTaskEmailReply } = await import("./email/apply-inbound-task-email");
const { appendCommunicationEvent } = await import("./network-communication-service");
const { encodeTaskEmailRouteToken } = await import("./task-email-route-token");
const {
  communicationEvents, networkSensitiveApprovals, networkTasks, organizationAgents,
  organizationMembers, organizations, users,
} = await import("@shared/schema");

const db = getDb()!;
let app: Awaited<ReturnType<typeof createApp>>;
let server: Server;
let base: string;
let admin: string;
let coordinator: string;
const userIds: Record<string, string> = {};
const orgIds: string[] = [];
const secrets: string[] = [];
const children = new Set<ChildProcess>();
const listeners = new Set<Server>();
const logged: string[] = [];
const real = { log: console.log, info: console.info, warn: console.warn, error: console.error };

const stopChildren = () => children.forEach((child) => child.kill("SIGKILL"));
// `after` doesn't run when the tests are stopped halfway.
process.once("exit", stopChildren);
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => process.exit(1));

type Reply = { status: number; body: string; cookie: string };

async function call(method: string, path: string, cookie = "", body?: unknown): Promise<Reply> {
  const r = await fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return {
    status: r.status,
    body: await r.text(),
    cookie: (r.headers.get("set-cookie") ?? "").split(";")[0]!,
  };
}

async function signIn(name: string): Promise<string> {
  const r = await call("POST", "/api/auth/login", "", { email: address(name), password });
  assert.equal(r.status, 200);
  return r.cookie;
}

async function listen(s: Server): Promise<string> {
  listeners.add(s);
  s.listen(0, "127.0.0.1");
  await once(s, "listening");
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
}

type Org = { id: string; agentId: string; secret: string; taskId: string; offerId: string };

/** An organization with an active agent, registered the way an admin does it, at work on one task. */
async function newOrg(baseUrl = "http://127.0.0.1:1", capabilityManifest: string[] = []): Promise<Org> {
  const id = `gateway-${run}-${unique()}`;
  const taskId = `T-${unique()}`;
  const offerId = randomUUID();
  orgIds.push(id);
  await db.insert(organizations).values({ id, name: `Name of ${id}` });
  await db.insert(organizationMembers).values({
    organizationId: id, userId: userIds.coordinator!, role: "coordinator",
  });
  await db.insert(networkTasks).values({
    id: taskId, organizationId: id, ownerUserId: userIds.coordinator!, title: "Task", description: "Task",
  });
  await db.insert(networkSensitiveApprovals).values({
    id: offerId, organizationId: id, traceId: unique(), requestKind: "task_offer", status: "working",
    payload: { taskId, title: "Task", description: "Task", answerBy: new Date().toISOString(), log: [] },
  });
  const r = await call("POST", "/api/admin/network/agents", admin, {
    organizationId: id, runtimeKind: "test", baseUrl, capabilityManifest, activate: true,
  });
  assert.equal(r.status, 201);
  const { agent } = JSON.parse(r.body);
  secrets.push(agent.signingSecret);
  return { id, agentId: agent.id, secret: agent.signingSecret, taskId, offerId };
}

async function setStatus(org: Org, status: string) {
  const r = await call("PATCH", `/api/admin/network/agents/${org.agentId}/status`, admin, { status });
  assert.equal(r.status, 200);
}

const getAgent = async (org: Org) =>
  (await db.select().from(organizationAgents).where(eq(organizationAgents.id, org.agentId)))[0]!;

const eventsOf = (org: Org) =>
  db.select().from(communicationEvents).where(eq(communicationEvents.organizationId, org.id));

/** Everything an agent can change for an organization. */
async function stored(org: Org) {
  const [task] = await db.select().from(networkTasks).where(eq(networkTasks.id, org.taskId));
  const approvals = await db.select().from(networkSensitiveApprovals)
    .where(eq(networkSensitiveApprovals.organizationId, org.id));
  return { events: await eventsOf(org), approvals, task, agent: await getAgent(org) };
}

const event = (org: Org) => ({
  organizationId: org.id, traceId: unique(), dedupeKey: `${org.id}:${unique()}`,
  direction: "inbound", channel: "email", threadKey: "thread", taskId: org.taskId, body: "Hello",
});

const progress = (org: Org) => ({
  organizationId: org.id, offerId: org.offerId, messageId: unique(), kind: "progress", text: "Started",
});

/** Every route an agent can call, and a good request for each. The one GET has no body. */
const routes: Record<string, { status: number; body?: (org: Org) => object }> = {
  "POST /internal/network/append-event": { status: 201, body: event },
  "POST /internal/network/task-sync": {
    status: 200,
    body: (org) => ({
      organizationId: org.id, traceId: unique(), taskId: org.taskId,
      externalRefs: [{ system: "test", id: unique() }],
    }),
  },
  "POST /internal/network/heartbeat": {
    status: 200, body: (org) => ({ organizationId: org.id, traceId: unique() }),
  },
  "GET /internal/network/templates": { status: 200 },
  "POST /internal/network/approval-requests": {
    status: 201, body: (org) => ({ organizationId: org.id, traceId: unique(), requestKind: "send" }),
  },
  "POST /internal/network/task-answer": { status: 200, body: progress },
  "POST /api/network/task-answer": { status: 200, body: progress },
};

/**
 * Written out here, so a change to the server's own signing shows up as a failure. For the GET,
 * the text already starts with the timestamp, so the server expects it twice.
 */
const sign = (secret: string, at: string, text: string) =>
  createHmac("sha256", secret).update(`${at}.${text}`).digest("hex");

type Changes = {
  /** Whose secret signs it. */
  secret?: string;
  at?: number;
  /** What is signed, when it isn't what is sent. */
  signedText?: string;
  headers?: Record<string, string>;
  body?: object;
};

/** Sends a route's good request to `org`, with whatever a test wants to be different. */
async function send(route: string, org: Org, changes: Changes = {}) {
  const [method, path] = route.split(" ") as [string, string];
  const at = String(changes.at ?? Date.now());
  const good = routes[route]!.body;
  const text = good ? JSON.stringify(changes.body ?? good(org)) : `${at}.${org.id}`;
  const r = await fetch(good ? base + path : `${base}${path}?organizationId=${org.id}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      "X-Sail-Timestamp": at,
      "X-Sail-Signature": sign(changes.secret ?? org.secret, at, changes.signedText ?? text),
      ...changes.headers,
    },
    body: good ? text : undefined,
  });
  const body = await r.text();
  return { status: r.status, body, json: JSON.parse(body) };
}

type Dispatch = { method?: string; url?: string; headers: IncomingHttpHeaders; text: string };

/** An agent that keeps whatever Sourceful sends it. */
async function startRecorder() {
  const got: Dispatch[] = [];
  const url = await listen(createServer(async (req, res) => {
    let text = "";
    for await (const chunk of req) text += chunk;
    got.push({ method: req.method, url: req.url, headers: req.headers, text });
    res.end("{}");
  }));
  return { url, got };
}

/** The reference agent, in its own process, with nothing from this one's environment. */
async function startReferenceAgent(secret: string): Promise<string> {
  const probe = createServer().listen(0);
  await once(probe, "listening");
  const { port } = probe.address() as AddressInfo;
  probe.close();
  await once(probe, "close");
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL("../reference-agent/stub-server.mjs", import.meta.url))],
    {
      env: { AGENT_SIGNING_SECRET: secret, AGENT_STUB_PORT: String(port) },
      stdio: ["ignore", "pipe", "ignore"],
    },
  );
  children.add(child);
  const [line] = await Promise.race([once(child.stdout, "data"), once(child, "exit")]);
  assert.match(String(line), /reference-agent stub on/, "the reference agent didn't start");
  return `http://127.0.0.1:${port}`;
}

const ping = async (org: Org) => {
  const r = await call("POST", `/api/admin/network/agents/${org.id}/ping`, admin);
  assert.equal(r.status, 200);
  return JSON.parse(r.body);
};

before(async () => {
  for (const name of ["log", "info", "warn", "error"] as const) {
    console[name] = (...args: unknown[]) => void logged.push(format(...args));
  }
  const passwordHash = await hashPassword(password);
  const rows = await db.insert(users).values(["admin", "coordinator"].map((name) => ({
    email: address(name), passwordHash, firstName: name, lastName: run,
    role: name === "admin" ? "admin" : "member",
  }))).returning({ id: users.id, firstName: users.firstName });
  for (const r of rows) userIds[r.firstName] = r.id;
  app = await createApp();
  server = createServer(app);
  base = await listen(server);
  admin = await signIn("admin");
  coordinator = await signIn("coordinator");
});

after(async () => {
  Object.assign(console, real);
  stopChildren();
  for (const s of listeners) {
    s.close();
    s.closeAllConnections();
  }
  try {
    if (orgIds.length) await db.delete(organizations).where(inArray(organizations.id, orgIds));
    await db.delete(users).where(inArray(users.email, [address("admin"), address("coordinator")]));
  } finally {
    await (db.$client as unknown as { end(): Promise<void> }).end();
  }
});

test("no agent route is missing from these tests", () => {
  type Layer = { route?: { path: string | string[]; methods: Record<string, boolean> } };
  const found = (app as unknown as { _router: { stack: Layer[] } })._router.stack.flatMap(({ route }) =>
    route
      ? [route.path].flat().filter((path) => /^\/(internal|api)\/network\//.test(path))
        .flatMap((path) => Object.keys(route.methods).map((m) => `${m.toUpperCase()} ${path}`))
      : [],
  );
  assert.deepEqual(found.sort(), Object.keys(routes).sort());
});

for (const [route, { status, body }] of Object.entries(routes)) {
  test(`${route} needs a fresh signature, and refuses an agent we switched off`, async () => {
    const org = await newOrg();
    const untouched = await stored(org);
    const now = Date.now();
    const refused: Record<string, Changes> = {
      "someone else's secret": { secret: randomBytes(24).toString("hex") },
      "no signature": { headers: { "X-Sail-Signature": "" } },
      "a signature that isn't one": { headers: { "X-Sail-Signature": "not a signature" } },
      "no timestamp": { headers: { "X-Sail-Timestamp": "" } },
      "a timestamp that isn't one": { headers: { "X-Sail-Timestamp": "soon" } },
      "another timestamp than the signed one": { headers: { "X-Sail-Timestamp": String(now + 1000) }, at: now },
      "an old timestamp": { at: now - 6 * minute },
      "a future timestamp": { at: now + 6 * minute },
      "something else than what was signed": {
        signedText: body ? JSON.stringify(body(org)) : `${now}.another-organization`, at: now,
      },
    };
    for (const [why, changes] of Object.entries(refused)) {
      assert.equal((await send(route, org, changes)).status, 401, why);
    }
    await setStatus(org, "disabled");
    assert.equal((await send(route, org)).status, 401, "a disabled agent");
    assert.equal((await getAgent(org)).status, "disabled");
    await setStatus(org, "active");
    const { agent, ...rest } = await stored(org);
    assert.deepEqual(rest, { events: untouched.events, approvals: untouched.approvals, task: untouched.task });
    assert.equal(agent.lastHeartbeatAt, null);

    for (const at of [undefined, now - 4 * minute, now + 4 * minute]) {
      const r = await send(route, org, { at });
      assert.equal(r.status, status, r.body);
    }
  });
}

test("a good request does what it says", async () => {
  const org = await newOrg();
  for (const route of Object.keys(routes)) await send(route, org);
  const { events, approvals, task, agent } = await stored(org);
  assert.deepEqual(events.map((e) => [e.body, e.taskId]), [["Hello", org.taskId]]);
  assert.deepEqual(approvals.map((a) => [a.requestKind, a.status]).sort(), [
    ["send", "pending"], ["task_offer", "working"],
  ]);
  const offer = approvals.find((a) => a.id === org.offerId)!;
  assert.equal((offer.payload.log as unknown[]).length, 2);
  assert.equal(task!.externalRefs.length, 1);
  assert.ok(agent.lastHeartbeatAt);
  const { json } = await send("GET /internal/network/templates", org);
  assert.equal(json.brandName, `Name of ${org.id}`);
});

test("one organization's agent can't act for another", async () => {
  const [ours, theirs] = [await newOrg(), await newOrg()];
  const untouched = await stored(theirs);
  for (const route of Object.keys(routes)) {
    const r = await send(route, theirs, { secret: ours.secret });
    assert.equal(r.status, 401, route);
    assert.ok(!r.body.includes(theirs.id), route);
  }
  // Signed as itself, but pointing at the other organization's task.
  const r = await send("POST /internal/network/task-sync", ours, {
    body: { ...routes["POST /internal/network/task-sync"]!.body!(ours), taskId: theirs.taskId },
  });
  assert.equal(r.status, 404);
  // What it does for its own organization leaves the other one alone too.
  for (const route of Object.keys(routes)) await send(route, ours);
  assert.deepEqual(await stored(theirs), untouched);
});

test("an event sent twice is stored once, and the answer says so", async () => {
  const org = await newOrg();
  const body = event(org);
  const route = "POST /internal/network/append-event";
  const first = await send(route, org, { body });
  assert.equal(first.status, 201);
  assert.equal(first.json.duplicate, false);
  const again = await send(route, org, { body: { ...body, body: "Hello again" } });
  assert.equal(again.status, 200);
  assert.deepEqual(again.json, { id: first.json.id, duplicate: true });
  assert.deepEqual((await eventsOf(org)).map((e) => e.body), ["Hello"]);

  const raced = event(org);
  const replies = await Promise.all([1, 2, 3, 4].map(() => send(route, org, { body: raced })));
  assert.deepEqual(replies.map((r) => r.status).sort(), [200, 200, 200, 201]);
  assert.equal(new Set(replies.map((r) => r.json.id)).size, 1);
  assert.equal((await eventsOf(org)).length, 2);
});

test("an agent's references are kept, apart from the kind only the server writes", async () => {
  const org = await newOrg();
  const sync = (externalRefs: object[]) => send("POST /internal/network/task-sync", org, {
    body: { organizationId: org.id, traceId: unique(), taskId: org.taskId, externalRefs },
  });
  const theirs = [
    { system: "telegram", id: "123" }, { system: "openclaw", id: "handoff:1" }, { system: "resend", id: "message-1" },
    { system: "crm", id: "inbound:7" },
  ];
  const ours = ["resend", "agentmail", "telegram"].flatMap((system) => ["handoff", "inbound"].flatMap((kind) => [
    { system, id: `${kind}:1` }, { system: `${system}:${kind}`, id: "1" },
  ]));
  const r = await sync([...ours, ...theirs]);
  assert.deepEqual([r.status, r.json], [200, { ok: true, taskId: org.taskId }]);
  assert.deepEqual((await stored(org)).task!.externalRefs, theirs);

  // What the server noted earlier stays.
  const noted = ours.filter((ref) => !ref.system.includes(":"));
  await db.update(networkTasks).set({ externalRefs: noted }).where(eq(networkTasks.id, org.taskId));
  assert.equal((await sync([ours[0]!, theirs[0]!])).status, 200);
  assert.deepEqual((await stored(org)).task!.externalRefs, [...noted, theirs[0]]);
});

test("an agent's event names a task only when its organization has that task", async () => {
  const [ours, theirs] = [await newOrg(), await newOrg()];
  const [loose, elsewhere] = [`T-${unique()}`, `T-${unique()}`];
  // A task without an organization counts for the first one its owner is in, which is the owner's oldest.
  const [owner] = await db.insert(users).values({
    email: address("owner"), passwordHash: "none", firstName: "Ola", lastName: "Owner",
  }).returning();
  await db.insert(organizationMembers).values([
    { organizationId: ours.id, userId: owner!.id, createdAt: new Date(Date.now() - minute) },
    { organizationId: theirs.id, userId: owner!.id, createdAt: new Date() },
  ]);
  await db.insert(networkTasks).values([
    { id: loose, ownerUserId: owner!.id, title: "Task", description: "Task" },
    { id: elsewhere, organizationId: theirs.id, ownerUserId: owner!.id, title: "Task", description: "Task" },
  ]);
  try {
    for (const [taskId, kept] of [
      [ours.taskId, ours.taskId], [loose, loose], [theirs.taskId, null], [elsewhere, null], ["T-none", null], [null, null],
    ]) {
      const r = await send("POST /internal/network/append-event", ours, { body: { ...event(ours), taskId } });
      assert.deepEqual([r.status, r.json.duplicate], [201, false], String(taskId));
      const [line] = await db.select().from(communicationEvents).where(eq(communicationEvents.id, r.json.id));
      assert.deepEqual([line!.taskId, line!.body], [kept, "Hello"], String(taskId));
    }
  } finally {
    await db.delete(users).where(eq(users.id, owner!.id));
  }
});

test("each organization's agent has its own event keys", async () => {
  const [ours, theirs] = [await newOrg(), await newOrg()];
  const route = "POST /internal/network/append-event";
  const dedupeKey = `telegram:handoff:${unique()}`;
  const first = await send(route, ours, { body: { ...event(ours), dedupeKey } });
  const second = await send(route, theirs, { body: { ...event(theirs), dedupeKey } });
  assert.deepEqual([first.status, second.status], [201, 201]);
  assert.notEqual(first.json.id, second.json.id);

  const line = {
    organizationId: ours.id, traceId: `handoff-${unique()}`, dedupeKey, direction: "outbound" as const,
    channel: "telegram", threadKey: "telegram:1:2", taskId: ours.taskId, body: "Handoff: Task", ownHandoff: true as const,
  };
  const own = await appendCommunicationEvent(line);
  assert.equal(own.duplicate, false);
  // The same line again is fine. Another one under that key isn't, and whoever wrote it hears so.
  assert.deepEqual(await appendCommunicationEvent(line), { event: own.event, duplicate: true });
  for (const other of [{ threadKey: "telegram:3:2" }, { taskId: theirs.taskId }, { organizationId: theirs.id }]) {
    await assert.rejects(appendCommunicationEvent({ ...line, ...other }), { code: "line_key_taken" });
  }

  // A line saved the earlier way, with the key as it came, is still recognized.
  const body = event(ours);
  const [earlier] = await db.insert(communicationEvents).values({
    ...body, dedupeKey: body.dedupeKey, occurredAt: new Date(),
  }).returning();
  const again = await send(route, ours, { body });
  assert.deepEqual([again.status, again.json], [200, { id: earlier!.id, duplicate: true }]);
  // Another organization's agent that picks the same key gets a line of its own.
  const separate = await send(route, theirs, { body: { ...event(theirs), dedupeKey: body.dedupeKey } });
  assert.deepEqual([separate.status, separate.json.duplicate], [201, false]);
  assert.notEqual(separate.json.id, earlier!.id);
  await assert.rejects(appendCommunicationEvent({
    ...line, dedupeKey: body.dedupeKey, threadKey: body.threadKey,
  }), { code: "line_key_taken" });
});

test("the message log calls an agent's lines messages, whatever they are named", async () => {
  const org = await newOrg();
  for (const direction of ["inbound", "outbound"]) {
    await send("POST /internal/network/append-event", org, {
      body: { ...event(org), direction, traceId: `handoff-${unique()}`, threadKey: `match-offer:${unique()}` },
    });
  }
  const r = await call("GET", `/api/org/${org.id}/network-events`, coordinator);
  assert.deepEqual(JSON.parse(r.body).events.map((e: { body: string }) => e.body).sort(), ["Message received", "Message sent"]);
});

test("a dispatch goes to that organization's own agent, signed", async () => {
  const [ourAgent, theirAgent] = [await startRecorder(), await startRecorder()];
  const ours = await newOrg(`${ourAgent.url}/ours/`, ["email"]);
  await newOrg(`${theirAgent.url}/theirs`, ["email"]);

  assert.equal((await ping(ours)).ok, true);
  await db.update(networkTasks).set({ history: [{ kind: "handoff_email_sent", to: address("someone") }] })
    .where(eq(networkTasks.id, ours.taskId));
  await applyInboundTaskEmailReply({
    provider: "resend", externalEmailId: unique(), from: address("someone"), senderConfirmed: true, subject: "Re: Task",
    bodyText: "Done", bodyHtml: null, messageIdForThread: `<${unique()}@example.org>`,
    recipientAddresses: [`reply-${encodeTaskEmailRouteToken({
      taskId: ours.taskId, ownerUserId: userIds.coordinator!, exp: Date.now() + minute,
    })}@example.org`],
  });
  for (let i = 0; i < 100 && ourAgent.got.length < 2; i++) await new Promise((r) => setTimeout(r, 20));

  assert.deepEqual(ourAgent.got.map((d) => JSON.parse(d.text).dispatchKind), ["ping", "task_update"]);
  for (const { method, url, headers, text } of ourAgent.got) {
    assert.equal(`${method} ${url}`, "POST /ours/v1/network/dispatch");
    const at = String(headers["x-sail-timestamp"]);
    assert.ok(Math.abs(Date.now() - Number(at)) < minute);
    assert.equal(headers["x-sail-signature"], sign(ours.secret, at, text));
    assert.equal(headers["x-sail-organization-id"], ours.id);
    assert.equal(JSON.parse(text).organizationId, ours.id);
    assert.ok(!(JSON.stringify(headers) + text).includes(ours.secret));
  }
  assert.deepEqual(theirAgent.got, []);

  // Sourceful saves how the dispatch went just after the agent has it.
  await new Promise((r) => setTimeout(r, 300));
  for (const status of ["pending", "disabled"]) {
    await setStatus(ours, status);
    assert.equal((await ping(ours)).ok, false, status);
    assert.equal((await getAgent(ours)).status, status);
  }
  assert.equal(ourAgent.got.length, 2);
});

test("an organization's message log says what happened, and leaves the words to the people they were for", async () => {
  const org = await newOrg();
  const [volunteer, chatId] = [address("volunteer"), `${Date.now()}`];
  const token = encodeTaskEmailRouteToken({
    taskId: org.taskId, ownerUserId: userIds.coordinator!, exp: Date.now() + minute,
  });
  const replyTo = `reply-${token}@example.org`;
  // The rows as a sent email, a sent chat message and an organization's own agent save them.
  const row = { organizationId: org.id, taskId: org.taskId, direction: "outbound", occurredAt: new Date() };
  await db.insert(communicationEvents).values([
    {
      ...row, traceId: `handoff-${unique()}`, dedupeKey: `resend:handoff:${unique()}`, channel: "email",
      threadKey: `email:task-${org.taskId}@example.org`, actorExternalHandle: volunteer, body: "Handoff: Task",
      payload: { provider: "resend", replyTo },
    },
    {
      ...row, traceId: `handoff-${unique()}`, dedupeKey: `telegram:handoff:${unique()}`, channel: "telegram",
      threadKey: `telegram:${chatId}:7`, actorExternalHandle: `+${chatId}`, body: "Handoff: Task",
      payload: { provider: "telegram", externalId: "7" },
    },
    {
      ...row, taskId: null, traceId: volunteer, dedupeKey: `email:${volunteer}:${unique()}`, channel: "email",
      threadKey: `email:${volunteer}`, actorExternalHandle: volunteer, body: `For ${volunteer}`,
      payload: { to: volunteer },
    },
  ]);

  const wrap = (by: string) => token.replace(/.{30}/g, `$&${by}`);
  const written = {
    bodyHtml: [
      "maya&#64;example.org", "maya&#x40;example.org", "maya&commat;example.org", "maya<wbr>@example.org",
      "<b>maya</b>@example.org", "maya@<span>example.org</span>", `reply&#45;${token}@example.org`,
      `<b>reply</b>-${token}@example.org`,
    ],
    bodyText: [
      "maya@example.org", "maya\n@example.org", "maya\u200b@example.org", "maya%2540example.org",
      "maya\uff20example.org", '"maya x"@example.org', "maya.josé@example.org", "maya@exämple.org",
      `reply%2D${token}%40example.org`, token, `reply-${wrap("\n| ")}@example.org`, `reply-${wrap("\u200b")}@example.org`,
    ],
  };
  const replies = [
    ...written.bodyHtml.map((bodyHtml) => ({ bodyHtml, bodyText: null })),
    ...written.bodyText.map((bodyText) => ({ bodyHtml: null, bodyText })),
  ];
  await db.update(networkTasks).set({ history: [{ kind: "handoff_email_sent", to: volunteer }] })
    .where(eq(networkTasks.id, org.taskId));
  for (const reply of replies) {
    assert.equal((await applyInboundTaskEmailReply({
      ...reply, provider: "resend", externalEmailId: unique(), from: `Maya <${volunteer}>`, senderConfirmed: true,
      subject: `Re: ${replyTo}`, messageIdForThread: `<${unique()}@example.org>`, recipientAddresses: [replyTo],
    })).routed, true);
  }

  const r = await call("GET", `/api/org/${org.id}/network-events`, coordinator);
  assert.equal(r.status, 200);
  const { events } = JSON.parse(r.body);
  assert.equal(events.length, replies.length + 3);
  const task = { taskId: org.taskId, threadKey: `task:${org.taskId}`, actorExternalHandle: null, payload: {} };
  const expected = new Map<string, object>([
    ["Handoff email", { ...task, direction: "outbound" }],
    ["Handoff telegram", { ...task, direction: "outbound" }],
    ["Message received email", { ...task, direction: "inbound" }],
    ["Message sent email", { ...task, direction: "outbound", taskId: null }],
  ]);
  const seen = new Set<string>();
  for (const { id, occurredAt, body, channel, ...rest } of events) {
    const kind = `${body} ${channel}`;
    seen.add(kind);
    assert.ok(Date.parse(occurredAt));
    // Nothing else is in there, so a new field has to be added here on purpose.
    const threadKey = rest.taskId ? task.threadKey : id;
    assert.deepEqual(rest, { ...expected.get(kind), threadKey, traceId: id, dedupeKey: id });
  }
  assert.deepEqual([...seen].sort(), [...expected.keys()].sort());
  for (const hidden of [volunteer, chatId, "maya", "example", ...token.split(".")]) {
    assert.ok(!r.body.toLowerCase().includes(hidden.toLowerCase()));
  }
});

test("the reference agent takes our dispatch, and refuses a wrong secret", async () => {
  const org = await newOrg();
  const baseUrl = await startReferenceAgent(org.secret);
  const moved = await call("PUT", `/api/org/${org.id}/network-agent`, coordinator, {
    runtimeKind: "test", baseUrl,
  });
  assert.equal(moved.status, 200);
  const taken = await ping(org);
  assert.equal(taken.ok, true, taken.reason);
  assert.ok(taken.bodySnippet.includes(`"organizationId":"${org.id}"`));

  // Our side gets a new secret, and the agent still has the old one.
  const rotated = await call("POST", `/api/admin/network/agents/${org.id}/rotate-secret`, admin);
  secrets.push(JSON.parse(rotated.body).signingSecret);
  assert.deepEqual(await ping(org), { ok: false, reason: "upstream_401", status: 401 });
  assert.equal((await getAgent(org)).status, "degraded");
});

test("a signing secret is shown once, when it is made", async () => {
  const org = await newOrg();
  const rotated = await call("POST", `/api/admin/network/agents/${org.id}/rotate-secret`, admin);
  const { signingSecret: secret } = JSON.parse(rotated.body);
  secrets.push(secret);
  assert.notEqual(secret, org.secret);
  assert.equal((await send("POST /internal/network/heartbeat", org)).status, 401, "the old secret still works");
  assert.equal((await send("POST /internal/network/heartbeat", org, { secret })).status, 200);

  // The coordinator's own way in: the first save makes the secret, the next one doesn't repeat it.
  await db.delete(organizationAgents).where(eq(organizationAgents.id, org.agentId));
  const agentPath = `/api/org/${org.id}/network-agent`;
  const settings = { runtimeKind: "test", baseUrl: "http://127.0.0.1:1" };
  const saved = JSON.parse((await call("PUT", agentPath, coordinator, settings)).body);
  secrets.push(saved.signingSecret);
  assert.equal((await send("POST /internal/network/append-event", org, { secret: saved.signingSecret })).status, 201);
  assert.equal((await send(
    "POST /internal/network/approval-requests", org, { secret: saved.signingSecret },
  )).status, 201);

  const replies = {
    "saved again": await call("PUT", agentPath, coordinator, settings),
    "registered again": await call("POST", "/api/admin/network/agents", admin, { ...settings, organizationId: org.id }),
    status: await call("PATCH", `/api/admin/network/agents/${saved.agent.id}/status`, admin, { status: "active" }),
    ping: await call("POST", `/api/admin/network/agents/${org.id}/ping`, admin),
    list: await call("GET", "/api/admin/network/agents", admin),
    approvals: await call("GET", "/api/admin/network/approvals", admin),
    summary: await call("GET", "/api/admin/summary", admin),
    settings: await call("GET", agentPath, coordinator),
    events: await call("GET", `/api/org/${org.id}/network-events`, coordinator),
    dashboard: await call("GET", "/api/dashboard", coordinator),
  };
  for (const [name, r] of Object.entries(replies)) {
    if (name === "registered again") assert.notEqual(r.status, 201);
    else assert.equal(r.status, 200, name);
    assert.ok(!r.body.includes('"signingSecret":"'), name);
    for (const s of secrets) assert.ok(!r.body.includes(s), name);
  }
  assert.ok(replies.list.body.includes(org.id));
  assert.ok(replies.approvals.body.includes(org.id));
  assert.equal(JSON.parse(replies.settings.body).registered, true);
  assert.equal(JSON.parse(replies.events.body).events.length, 1);
});

test("an organization that has an agent keeps it, and the admin hears why", async () => {
  const org = await newOrg();
  const kept = await getAgent(org);
  const register = (organizationId: string) => call("POST", "/api/admin/network/agents", admin, {
    organizationId, runtimeKind: "second", baseUrl: "http://127.0.0.1:2", activate: true,
  });
  const taken = {
    message: "This organization already has an agent. You can switch that one off or give it a new secret, "
      + "and the organization's coordinator can change its other settings.",
  };
  const again = await register(org.id);
  assert.deepEqual([again.status, JSON.parse(again.body)], [409, taken]);
  assert.deepEqual(await getAgent(org), kept);
  assert.equal((await send("POST /internal/network/heartbeat", org)).status, 200, "the first secret still works");

  // At the same moment, one gets in and the others get that same answer.
  await db.delete(organizationAgents).where(eq(organizationAgents.id, org.agentId));
  const replies = await Promise.all([1, 2, 3, 4].map(() => register(org.id)));
  const [made, ...rest] = replies.sort((a, b) => a.status - b.status);
  assert.equal(made!.status, 201);
  const { agent } = JSON.parse(made!.body);
  secrets.push(agent.signingSecret);
  for (const r of rest) assert.deepEqual([r.status, JSON.parse(r.body)], [409, taken]);
  const saved = await db.select().from(organizationAgents).where(eq(organizationAgents.organizationId, org.id));
  assert.deepEqual(saved.map((a) => [a.id, a.signingSecret]), [[agent.id, agent.signingSecret]]);
});

test("coordinators who save an agent's first settings at the same moment share one agent", async () => {
  const org = await newOrg();
  await db.delete(organizationAgents).where(eq(organizationAgents.id, org.agentId));
  const replies = await Promise.all([1, 2, 3, 4].map(() => call("PUT", `/api/org/${org.id}/network-agent`, coordinator, {
    runtimeKind: "test", baseUrl: "http://127.0.0.1:1",
  })));
  assert.deepEqual(replies.map((r) => r.status), [200, 200, 200, 200]);
  const made = replies.map((r) => JSON.parse(r.body).signingSecret).filter(Boolean);
  secrets.push(...made);
  const saved = await db.select().from(organizationAgents).where(eq(organizationAgents.organizationId, org.id));
  assert.deepEqual(saved.map((a) => a.signingSecret), made);
});

test("a test message for an organization we don't have says so", async () => {
  const r = await call("POST", "/api/admin/network/test-append-event", admin, {
    organizationId: `nobody-${run}`, traceId: unique(), dedupeKey: unique(), channel: "email", threadKey: "thread",
  });
  assert.deepEqual([r.status, JSON.parse(r.body)], [404, { message: "Organization not found" }]);
});

test("a test message is saved the way an agent's own is", async () => {
  const [ours, theirs] = [await newOrg(), await newOrg()];
  const body = { ...event(ours), taskId: theirs.taskId };
  const r = await call("POST", "/api/admin/network/test-append-event", admin, body);
  assert.equal(r.status, 201);
  const { id } = JSON.parse(r.body);
  const [line] = await eventsOf(ours);
  assert.deepEqual([line!.id, line!.taskId], [id, null]);
  const again = await send("POST /internal/network/append-event", ours, { body });
  assert.deepEqual([again.status, again.json], [200, { id, duplicate: true }]);
  assert.notEqual(line!.dedupeKey, body.dedupeKey);
});

test("logs hold no signing secrets", async () => {
  await new Promise((resolve) => setTimeout(resolve, 50));
  const text = logged.join("\n");
  assert.ok(text.includes("POST /api/admin/network/agents 201"));
  assert.match(text, /rotate-secret 200/);
  assert.ok(secrets.length > 10);
  for (const secret of secrets) assert.ok(!text.includes(secret));
});
