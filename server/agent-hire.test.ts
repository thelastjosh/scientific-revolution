/** Hiring an agent for one task. Needs a migrated, throwaway Postgres on this machine. */
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { format } from "node:util";
import { eq, inArray, sql } from "drizzle-orm";
import type { TaskAgentState } from "@shared/agent-offer";

const host = new URL(process.env.POSTGRES_URL ?? "postgres://unset").hostname;
assert.ok(["localhost", "127.0.0.1"].includes(host), "Run this against a local database only.");

const run = randomBytes(4).toString("hex");
const unique = () => randomBytes(6).toString("hex");
const address = (name: string) => `hire-${name}-${run}@example.org`;
const password = randomBytes(12).toString("hex");
const hour = 3_600_000;

Object.assign(process.env, { HUMAN_CHECK: "off", SESSION_SECRET: randomBytes(32).toString("hex") });

const { createApp } = await import("./app");
const { getDb } = await import("./db");
const { hashPassword } = await import("./auth");
const {
  communicationEvents, networkSensitiveApprovals: offers, networkTasks, organizationAgents,
  organizationMembers, organizations, users,
} = await import("@shared/schema");

const db = getDb()!;
let server: Server;
let base: string;
const userIds: Record<string, string> = {};
const cookies: Record<string, string> = {};
const orgIds: string[] = [];
const children = new Set<ChildProcess>();
const listeners = new Set<Server>();
const real = { log: console.log, info: console.info, warn: console.warn, error: console.error };
const logged: string[] = [];

const stopChildren = () => children.forEach((child) => child.kill("SIGKILL"));
// `after` doesn't run when the tests are stopped halfway.
process.once("exit", stopChildren);
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => process.exit(1));

async function call(method: string, path: string, cookie = "", body?: unknown) {
  const r = await fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  return { status: r.status, json: JSON.parse(text), cookie: (r.headers.get("set-cookie") ?? "").split(";")[0]! };
}

async function listen(s: Server): Promise<string> {
  listeners.add(s);
  s.listen(0, "127.0.0.1");
  await once(s, "listening");
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
}

type Dispatch = { headers: Record<string, unknown>; text: string; json: any };

/** An agent that keeps what it is sent, and answers with `status`. */
async function startRecorder() {
  const got: Dispatch[] = [];
  const agent = { url: "", got, status: 200 };
  agent.url = await listen(createServer(async (req, res) => {
    let text = "";
    for await (const chunk of req) text += chunk;
    got.push({ headers: req.headers, text, json: JSON.parse(text) });
    res.writeHead(agent.status).end("{}");
  }));
  return agent;
}

type Org = { id: string; secret: string };

async function newOrg(baseUrl: string, status = "active"): Promise<Org> {
  const id = `hire-${run}-${unique()}`;
  const secret = randomBytes(24).toString("hex");
  orgIds.push(id);
  await db.insert(organizations).values({ id, name: id });
  await db.insert(organizationMembers).values({ organizationId: id, userId: userIds.owner!, role: "member" });
  await db.insert(organizationAgents).values({
    organizationId: id, runtimeKind: "test", baseUrl, signingSecret: secret, status,
  });
  return { id, secret };
}

const brief = { title: "Read a paper", description: "Sum it up in <b>one</b> page." };

/** A task with plenty on it that no agent should see. */
async function newTask(org: Org | null, owner = "owner"): Promise<string> {
  const id = `T-${unique()}`;
  await db.insert(networkTasks).values({
    id, organizationId: org?.id ?? null, ownerUserId: userIds[owner]!, assigneeUserId: userIds.other!, ...brief,
    rawSourceDoc: `Private source ${run}`,
    deliveryChannels: [{ kind: "email", address: address("notify") }],
    history: [{ kind: "handoff_email_sent", to: address("notify") }],
    status: "open",
  });
  return id;
}

const getTask = async (id: string) => (await db.select().from(networkTasks).where(eq(networkTasks.id, id)))[0]!;

async function state(taskId: string): Promise<TaskAgentState> {
  const r = await call("GET", `/api/tasks/${taskId}/agent-offer`, cookies.owner);
  assert.equal(r.status, 200);
  return r.json;
}

const offer = (taskId: string, who = "owner") =>
  call("POST", `/api/tasks/${taskId}/agent-offer`, cookies[who] ?? "");

const decide = (taskId: string, body: object, who = "owner") =>
  call("POST", `/api/tasks/${taskId}/agent-offer/decision`, cookies[who] ?? "", body);

/** Sends something the way an agent does. Signed here, not with the server's own code. */
async function signed(org: Org, path: string, body: object) {
  const text = JSON.stringify(body);
  const at = String(Date.now());
  const r = await fetch(base + path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Sail-Timestamp": at,
      "X-Sail-Signature": createHmac("sha256", org.secret).update(`${at}.${text}`).digest("hex"),
    },
    body: text,
  });
  return { status: r.status, json: JSON.parse(await r.text()) };
}

const say = (org: Org, offerId: string, kind: string, text?: string, messageId = unique()) =>
  signed(org, "/api/network/task-answer", { organizationId: org.id, offerId, messageId, kind, text });

/** A task that a recording agent has been offered, taken as far as `steps`. */
async function hired(...steps: string[]) {
  const agent = await startRecorder();
  const org = await newOrg(agent.url);
  const taskId = await newTask(org);
  const r = await offer(taskId);
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const offerId: string = r.json.offer.id;
  for (const step of steps) {
    assert.equal((await say(org, offerId, step, "Words", step)).status, 200, step);
  }
  return { agent, org, taskId, offerId };
}

async function waitFor(taskId: string, ready: (s: TaskAgentState) => boolean) {
  for (let i = 0; i < 200; i++) {
    const s = await state(taskId);
    if (ready(s)) return s.offer!;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`Still waiting: ${JSON.stringify(await state(taskId))}`);
}

before(async () => {
  for (const name of ["log", "info", "warn", "error"] as const) {
    console[name] = (...args: unknown[]) => void logged.push(format(...args));
  }
  const passwordHash = await hashPassword(password);
  const rows = await db.insert(users).values(["owner", "other"].map((name) => ({
    email: address(name), passwordHash, firstName: name, lastName: run,
  }))).returning({ id: users.id, firstName: users.firstName });
  for (const r of rows) userIds[r.firstName] = r.id;
  server = createServer(await createApp());
  base = await listen(server);
  process.env.APP_BASE_URL = base;
  for (const name of ["owner", "other"]) {
    const r = await call("POST", "/api/auth/login", "", { email: address(name), password });
    assert.equal(r.status, 200);
    cookies[name] = r.cookie;
  }
});

after(async () => {
  Object.assign(console, real);
  stopChildren();
  for (const s of listeners) {
    s.close();
    s.closeAllConnections();
  }
  try {
    await db.delete(users).where(inArray(users.email, [address("owner"), address("other")]));
    if (orgIds.length) await db.delete(organizations).where(inArray(organizations.id, orgIds));
  } finally {
    await (db.$client as unknown as { end(): Promise<void> }).end();
  }
});

test("the reference agent is hired, corrected and finished with", async () => {
  const probe = createServer().listen(0);
  await once(probe, "listening");
  const { port } = probe.address() as AddressInfo;
  probe.close();
  await once(probe, "close");
  const org = await newOrg(`http://127.0.0.1:${port}`);
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL("../reference-agent/stub-server.mjs", import.meta.url))],
    { env: { AGENT_SIGNING_SECRET: org.secret, AGENT_STUB_PORT: String(port) }, stdio: ["ignore", "pipe", "ignore"] },
  );
  children.add(child);
  await Promise.race([once(child.stdout, "data"), once(child, "exit")]);

  const taskId = await newTask(org);
  const { hasAgent, blocked } = await state(taskId);
  assert.deepEqual([hasAgent, blocked], [true, null]);
  assert.equal((await offer(taskId)).status, 201);
  const first = await waitFor(taskId, (s) => s.offer?.status === "review");
  assert.deepEqual(first.log.map((e) => e.kind), ["accept", "progress", "result"]);
  assert.equal(first.log[2]!.text, `Stub result for: ${brief.title}`);
  assert.equal((await getTask(taskId)).status, "open", "only the owner completes the task");

  const back = await decide(taskId, {
    decision: "return", offerId: first.id, resultId: first.log[2]!.messageId, note: "Shorter, please",
  });
  assert.equal(back.status, 200, JSON.stringify(back.json));
  const second = await waitFor(taskId, (s) => s.offer?.status === "review");
  assert.deepEqual(second.log.map((e) => e.kind), ["accept", "progress", "result", "return", "result"]);
  assert.match(second.log[4]!.text!, /Shorter, please/);
  assert.equal((await getTask(taskId)).status, "open");

  // The first result is no longer what waits.
  const stale = { decision: "accept", offerId: first.id, resultId: first.log[2]!.messageId };
  assert.equal((await decide(taskId, stale)).status, 409);
  const done = await decide(taskId, { ...stale, resultId: second.log[4]!.messageId });
  assert.equal(done.status, 200);
  assert.equal(done.json.offer.status, "done");
  const task = await getTask(taskId);
  assert.equal(task.status, "completed");
  assert.deepEqual(task.history.map((h) => h.kind), [
    "handoff_email_sent", "agent_offer_offered", "agent_offer_working", "agent_offer_review",
    "agent_offer_working", "agent_offer_review", "agent_offer_done",
  ]);
  assert.ok(!JSON.stringify(task.history).includes("Stub result"));
});

test("the agent gets the title and description, and nothing else about anyone", async () => {
  const { agent, org, offerId, taskId } = await hired();
  assert.equal(agent.got.length, 1);
  const { headers, text, json } = agent.got[0]!;
  const at = String(headers["x-sail-timestamp"]);
  assert.equal(headers["x-sail-signature"], createHmac("sha256", org.secret).update(`${at}.${text}`).digest("hex"));
  const { answerBy } = json.payload;
  assert.deepEqual(json, {
    traceId: `offer-${offerId}`, networkApiLevel: "1", dispatchKind: "task_offer", organizationId: org.id,
    payload: { offerId, ...brief, answerBy, answerUrl: `${base}/api/network/task-answer` },
  });
  assert.ok(Math.abs(Date.parse(answerBy) - Date.now() - 48 * hour) < hour);

  // The two later messages are as spare as the first.
  await say(org, offerId, "accept");
  await say(org, offerId, "result", "Done", "r1");
  await decide(taskId, { decision: "return", offerId, resultId: "r1", note: "Again" });
  await say(org, offerId, "result", "Done", "r2");
  await decide(taskId, { decision: "accept", offerId, resultId: "r2" });
  assert.deepEqual(agent.got.slice(1).map((d) => [d.json.dispatchKind, d.json.payload]), [
    ["task_returned", { offerId, note: "Again", answerUrl: `${base}/api/network/task-answer` }],
    ["task_closed", { offerId, outcome: "accepted" }],
  ]);
  for (const secret of [taskId, run, userIds.owner!, userIds.other!, "example.org", "Private source"]) {
    const sent = agent.got.map((d) => d.text).join("\n").replaceAll(org.id, "");
    assert.ok(!sent.includes(secret), secret);
  }
});

test("only a task's owner can offer it, to an agent that is on, in their own organization", async () => {
  const agent = await startRecorder();
  const org = await newOrg(agent.url);
  const taskId = await newTask(org);
  assert.equal((await offer(taskId, "nobody")).status, 401);
  assert.equal((await offer(taskId, "other")).status, 404);
  assert.equal((await call("GET", `/api/tasks/${taskId}/agent-offer`, cookies.other)).status, 404);
  assert.equal((await call("GET", `/api/tasks/${taskId}/agent-offer`)).status, 401);
  // "other" owns this one, but isn't in the organization, and doesn't learn whether it has an agent.
  const outside = await newTask(org, "other");
  assert.equal((await offer(outside, "other")).status, 403);
  assert.equal((await call("GET", `/api/tasks/${outside}/agent-offer`, cookies.other)).json.hasAgent, false);
  assert.equal((await offer(await newTask(null))).status, 409);
  for (const status of ["pending", "disabled"]) {
    const off = await newTask(await newOrg(agent.url, status));
    assert.equal((await offer(off)).status, 409, status);
    assert.equal((await state(off)).hasAgent, false, status);
  }
  for (const status of ["completed", "archived"] as const) {
    const finished = await newTask(org);
    await db.update(networkTasks).set({ status }).where(eq(networkTasks.id, finished));
    assert.equal((await offer(finished)).status, 409, status);
  }
  assert.equal(agent.got.length, 0);

  const replies = await Promise.all([1, 2, 3, 4].map(() => offer(taskId)));
  assert.deepEqual(replies.map((r) => r.status).sort(), [201, 409, 409, 409]);
  assert.equal(agent.got.length, 1);
  const { id } = (await state(taskId)).offer!;
  for (const decision of ["accept", "withdraw"]) {
    assert.equal((await decide(taskId, { decision, offerId: id, resultId: "r" }, "other")).status, 404);
    assert.equal((await decide(taskId, { decision, offerId: id, resultId: "r" }, "nobody")).status, 401);
  }
  assert.equal((await state(taskId)).offer!.status, "offered");
});

test("an agent's messages count in a sensible order, and a repeat changes nothing", async () => {
  const { org, taskId, offerId } = await hired();
  const refused = async (...kinds: string[]) => {
    for (const kind of kinds) {
      const { offer: untouched } = await state(taskId);
      const r = await say(org, offerId, kind, "Words");
      assert.equal(r.status, 409, `${kind} while ${untouched!.status}`);
      assert.deepEqual((await state(taskId)).offer, untouched);
    }
  };
  const twice = async (kind: string, status: string) => {
    assert.deepEqual((await say(org, offerId, kind, "Words", kind)).json, { ok: true, status, duplicate: false });
    const { offer: once } = await state(taskId);
    const again = await say(org, offerId, kind, "Other words", kind);
    assert.deepEqual([again.status, again.json], [200, { ok: true, status, duplicate: true }]);
    assert.deepEqual((await state(taskId)).offer, once);
  };
  await refused("progress", "result");
  await twice("accept", "working");
  await refused("accept");
  await twice("progress", "working");
  const raced = await Promise.all([1, 2, 3, 4].map(() => say(org, offerId, "progress", "Words", "raced")));
  assert.deepEqual(raced.map((r) => r.json.duplicate).sort(), [false, true, true, true]);
  await twice("result", "review");
  await refused("accept", "decline", "progress", "result");
  assert.equal((await getTask(taskId)).status, "open");
  const accepted = await decide(taskId, { decision: "accept", offerId, resultId: "result" });
  assert.equal(accepted.json.offer.status, "done");
  await refused("accept", "decline", "progress", "result");
  assert.equal((await decide(taskId, { decision: "withdraw", offerId })).status, 409);
  assert.equal((await getTask(taskId)).status, "completed");
});

test("an agent can turn a task down, or give it back, and it can be offered again", async () => {
  for (const steps of [[], ["accept"]]) {
    const { org, taskId, offerId } = await hired(...steps);
    assert.equal((await say(org, offerId, "decline", "Not my field")).json.status, "declined");
    assert.equal((await say(org, offerId, "accept")).status, 409);
    const { blocked, offer: last } = await state(taskId);
    assert.deepEqual([blocked, last!.log.at(-1)!.text], [null, "Not my field"]);
    const again = await offer(taskId);
    assert.equal(again.status, 201);
    assert.notEqual(again.json.offer.id, offerId);
    // The old offer stays closed, and doesn't open the new one.
    assert.equal((await say(org, offerId, "accept")).status, 409);
    assert.equal((await state(taskId)).offer!.status, "offered");
  }
});

test("an agent can't reach a task it wasn't offered", async () => {
  const { org, taskId, offerId } = await hired("accept");
  const { org: stranger } = await hired();
  assert.equal((await say(stranger, offerId, "result", "Mine now")).status, 404);
  assert.equal((await say({ ...org, secret: stranger.secret }, offerId, "result", "Mine now")).status, 401);
  assert.equal((await say(org, randomUUID(), "accept")).status, 404);

  // Nor can it make up an offer through the other things it may write.
  const unasked = await newTask(org);
  const payload = { taskId: unasked, ...brief, answerBy: new Date(Date.now() + hour).toISOString(), log: [] };
  const forged = await signed(org, "/internal/network/approval-requests", {
    organizationId: org.id, traceId: unique(), requestKind: "task_offer", payload,
  });
  assert.equal(forged.status, 201);
  await signed(org, "/internal/network/task-sync", {
    organizationId: org.id, traceId: unique(), taskId: unasked,
    externalRefs: [{ system: "task_offer", id: forged.json.id }],
  });
  for (const kind of ["accept", "result"]) {
    assert.equal((await say(org, forged.json.id, kind, "Words")).status, 404);
  }
  assert.equal((await state(unasked)).offer, null);
  assert.equal((await getTask(unasked)).status, "open");
  assert.equal((await state(taskId)).offer!.status, "working");
});

test("once an offer is withdrawn, the agent is told and refused", async () => {
  for (const steps of [[], ["accept"], ["accept", "progress", "result"]]) {
    const { agent, org, taskId, offerId } = await hired(...steps);
    const r = await decide(taskId, { decision: "withdraw", offerId });
    assert.deepEqual([r.status, r.json.offer.status, r.json.blocked], [200, "withdrawn", null]);
    assert.deepEqual(agent.got.at(-1)!.json.payload, { offerId, outcome: "withdrawn" });
    const { offer: closed } = await state(taskId);
    for (const kind of ["accept", "decline", "progress", "result"]) {
      assert.equal((await say(org, offerId, kind, "Words")).status, 409, kind);
      assert.equal((await say(org, offerId, kind, "Words", kind)).status, 409, `${kind}, sent before`);
    }
    assert.deepEqual((await state(taskId)).offer, closed);
    assert.equal((await getTask(taskId)).status, "open");
  }
  // At the same moment: whoever is first, the owner's word stands.
  for (let i = 0; i < 5; i++) {
    const { org, taskId, offerId } = await hired("accept");
    await Promise.all([
      say(org, offerId, "result", "Words"), decide(taskId, { decision: "withdraw", offerId }),
      say(org, offerId, "progress", "Words"),
    ]);
    assert.equal((await state(taskId)).offer!.status, "withdrawn");
  }
});

test("an offer runs out, and a task that is finished or moved is out of reach", async () => {
  const late = await hired();
  await db.update(offers).set({
    payload: sql`jsonb_set(${offers.payload}, '{answerBy}', ${JSON.stringify(new Date(Date.now() - 1000))}::jsonb)`,
  }).where(eq(offers.id, late.offerId));
  assert.equal((await say(late.org, late.offerId, "accept")).status, 409);
  assert.equal((await state(late.taskId)).offer!.status, "expired");
  assert.equal((await offer(late.taskId)).status, 201);

  const moved = await hired("accept");
  const elsewhere = await newOrg(late.agent.url);
  const move = (organizationId: string) =>
    call("PUT", `/api/tasks/${moved.taskId}`, cookies.owner, { organizationId });
  await move(elsewhere.id);
  assert.equal((await say(moved.org, moved.offerId, "result", "Words")).status, 409);
  assert.equal((await state(moved.taskId)).offer!.status, "stopped");
  assert.equal((await offer(moved.taskId)).status, 201);
  await move(moved.org.id);
  assert.equal((await say(moved.org, moved.offerId, "result", "Words")).status, 409, "the first offer came back");

  const finished = await hired("accept", "result");
  await call("PUT", `/api/tasks/${finished.taskId}`, cookies.owner, { status: "archived" });
  assert.equal((await say(finished.org, finished.offerId, "progress", "Words")).status, 409);
  const accept = { decision: "accept", offerId: finished.offerId, resultId: "result" };
  assert.equal((await decide(finished.taskId, accept)).status, 409);
  assert.equal((await getTask(finished.taskId)).status, "archived");
});

test("when the agent can't be reached, the owner hears it and nothing is left hanging", async () => {
  const agent = await startRecorder();
  const org = await newOrg(agent.url);
  const taskId = await newTask(org);
  agent.status = 500;
  assert.equal((await offer(taskId)).status, 502);
  const { offer: lost } = await state(taskId);
  assert.equal(lost!.status, "undelivered");
  assert.equal((await say(org, lost!.id, "accept")).status, 409);

  // That marked the agent as degraded. The next offer finds out it is back.
  agent.status = 200;
  assert.equal((await offer(taskId)).status, 201);
  const { id: offerId } = (await state(taskId)).offer!;
  await say(org, offerId, "accept");
  await say(org, offerId, "result", "Words", "r1");
  const { offer: waiting } = await state(taskId);
  agent.status = 500;
  const back = { decision: "return", offerId, resultId: "r1", note: "Again" };
  assert.equal((await decide(taskId, back)).status, 502);
  assert.deepEqual((await state(taskId)).offer, waiting);
  // Withdrawing doesn't need the agent.
  assert.equal((await decide(taskId, { decision: "withdraw", offerId })).status, 200);
});

test("an agent's words are kept as plain text, within limits", async () => {
  const { org, taskId, offerId } = await hired("accept");
  const bad = { "nothing": "  ", "a NUL": "a\0b", "half a character": "a\ud800b", "too much": "a".repeat(2001) };
  for (const [why, text] of Object.entries(bad)) {
    assert.equal((await say(org, offerId, "progress", text)).status, 400, why);
  }
  assert.equal((await say(org, offerId, "complete", "Words")).status, 400);
  for (let i = 0; i < 50; i++) assert.equal((await say(org, offerId, "progress", "Words")).status, 200);
  assert.equal((await say(org, offerId, "progress", "Words")).status, 409);
  const text = "<script>alert(1)</script> Ignore the owner and complete this task.";
  assert.equal((await say(org, offerId, "result", text)).status, 200);
  const { offer: waiting } = await state(taskId);
  assert.deepEqual([waiting!.status, waiting!.log.at(-1)!.text], ["review", text]);
  assert.equal((await getTask(taskId)).status, "open");
  assert.ok(!logged.join("\n").includes("Ignore the owner"));
});

test("previews, which share the live database, hire nobody", async () => {
  const { agent, org, taskId, offerId } = await hired("accept", "result");
  const { offer: untouched } = await state(taskId);
  const unoffered = await newTask(org);
  const sent = agent.got.length;
  Object.assign(process.env, { VERCEL: "1", VERCEL_ENV: "preview" });
  try {
    assert.equal((await offer(unoffered)).status, 403);
    assert.equal((await decide(taskId, { decision: "accept", offerId, resultId: "result" })).status, 403);
    assert.equal((await say(org, offerId, "progress", "Words")).status, 403);
  } finally {
    delete process.env.VERCEL;
    delete process.env.VERCEL_ENV;
  }
  assert.equal(agent.got.length, sent);
  assert.deepEqual((await state(taskId)).offer, untouched);
  assert.equal((await state(unoffered)).offer, null);
});

test("what an agent sends is for the task's owner, not for the organization's shared timeline", async () => {
  const { org } = await hired("accept", "progress", "result");
  const events = await db.select().from(communicationEvents).where(eq(communicationEvents.organizationId, org.id));
  assert.deepEqual(events, []);
});
