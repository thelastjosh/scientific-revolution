/** One failed request gets a kind answer and doesn't stop the rest. Needs a migrated, throwaway Postgres on this machine. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, test } from "node:test";
import { APIError } from "@anthropic-ai/sdk";
import { eq, inArray } from "drizzle-orm";
import express, { type NextFunction, type Request, type Response } from "express";

const host = new URL(process.env.POSTGRES_URL ?? "postgres://unset").hostname;
assert.ok(["localhost", "127.0.0.1"].includes(host), "Run this against a local database only.");

const run = randomBytes(4).toString("hex");
const email = `errors-${run}@example.org`;
const adminEmail = `admin-${email}`;
const everyone = [email, `friend-${email}`, adminEmail];
const password = randomBytes(12).toString("hex");
const story = `Private story ${run}`;
const sorry = { message: "Something went wrong on our side. Please try again in a moment." };

Object.assign(process.env, {
  HUMAN_CHECK: "off",
  SESSION_SECRET: randomBytes(32).toString("hex"),
});

const { createApp } = await import("./app");
const { getDb } = await import("./db");
const { hashPassword } = await import("./auth");
const { answerError, catchFailures, ForThePerson } = await import("./errors");
const { adminEvents, networkTasks, users } = await import("@shared/schema");

const db = getDb()!;
const pool = db.$client as unknown as {
  query: (...args: unknown[]) => Promise<unknown>;
  end: () => Promise<void>;
};
const realQuery = pool.query;
const realLog = console.log;
const realError = console.error;
const servers: Server[] = [];
let logged: string[] = [];
let site: string;
let cookie: string;
let friend: string;
let admin: { id: string; cookie: string };

async function serve(app: express.Express): Promise<string> {
  const server = app.listen(0, "127.0.0.1");
  servers.push(server);
  await new Promise((resolve) => server.once("listening", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** A small app with the same protection, for cases our own routes don't have. */
async function serveSmall(add: (app: express.Express) => void): Promise<string> {
  const app = express();
  catchFailures(app);
  add(app);
  app.use(answerError);
  return serve(app);
}

async function call(url: string, init: RequestInit = {}) {
  const r = await fetch(url, {
    ...init,
    headers: { "Content-Type": "application/json", ...init.headers },
    signal: AbortSignal.timeout(20_000), // Reading a PDF for the first time is slow on a busy machine.
  });
  const body = await r.text();
  return { status: r.status, body, json: () => JSON.parse(body), headers: r.headers };
}

/** The next query that mentions `table` gets a real Postgres error that repeats someone's details. */
function failNextQuery(table: string): void {
  pool.query = (...args) => {
    const sql = typeof args[0] === "string" ? args[0] : (args[0] as { text: string }).text;
    if (!sql.includes(`"${table}"`)) return realQuery.apply(pool, args);
    pool.query = realQuery;
    return realQuery.call(
      pool,
      `do $$ begin raise exception 'No room for ${email}' using detail = '${story}', errcode = '23505'; end $$`,
    );
  };
}

function assertPrivate(...texts: string[]): void {
  for (const text of texts) {
    for (const secret of [email, story, password, "No room", "do $$"]) {
      assert.ok(!text.includes(secret), `${secret} in ${text}`);
    }
  }
}

before(async () => {
  console.log = (...args: unknown[]) => void logged.push(args.map(String).join(" "));
  console.error = (...args: unknown[]) =>
    void logged.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a, Object.getOwnPropertyNames(a)))).join(" "));
  const passwordHash = await hashPassword(password);
  const rows = await db.insert(users).values(everyone.map((address) => ({
    email: address, passwordHash, firstName: "Errors", lastName: run, role: address === adminEmail ? "admin" : "member",
  }))).returning();
  friend = rows[1]!.id;
  site = await serve(await createApp());
  const signIn = async (address: string) => {
    const r = await call(`${site}/api/auth/login`, { method: "POST", body: JSON.stringify({ email: address, password }) });
    assert.equal(r.status, 200);
    return r.headers.get("set-cookie")!.split(";")[0]!;
  };
  cookie = await signIn(email);
  admin = { id: rows[2]!.id, cookie: await signIn(adminEmail) };
});

beforeEach(() => {
  logged = [];
});

after(async () => {
  console.log = realLog;
  console.error = realError;
  pool.query = realQuery;
  for (const server of servers) {
    server.close();
    server.closeAllConnections();
  }
  if (admin) await db.delete(adminEvents).where(eq(adminEvents.actorUserId, admin.id));
  await db.delete(users).where(inArray(users.email, everyone));
  await pool.end();
});

test("a route that doesn't catch its own failure still answers, and the next request works", async () => {
  const routes = [
    ["network_tasks", "/api/tasks"],
    ["onboarding_contexts", "/api/onboarding/context"],
    ["onboarding_invites", `/api/invites/none-${run}/validate`],
    ["channel_credentials", "/api/connectors/mine"],
    ["organization_agents", `/internal/network/templates?organizationId=none-${run}`],
    ["matchmaking_proposals", `/api/matchmaking/offer/none-${run}`],
  ] as const;
  for (const [table, path] of routes) {
    logged = [];
    const usual = (await call(site + path, { headers: { cookie } })).status;
    failNextQuery(table);
    const failed = await call(site + path, { headers: { cookie } });
    assert.equal(failed.status, 500, path);
    assert.deepEqual(failed.json(), sorry, path);
    assert.equal((await call(site + path, { headers: { cookie } })).status, usual, path);
    assert.notEqual(usual, 500, path);
    const line = logged.find((l) => l.startsWith("[express]"));
    assert.match(line ?? "", /^\[express\] GET \/\S+ 500 error 23505\n {4}at /, path);
    assert.ok(!line!.includes(run), "the log has the route, not the link");
    assertPrivate(failed.body, ...logged);
  }
});

test("a failure while saving or signing in keeps the person's details out of the answer and the log", async () => {
  const profile = { method: "PUT", headers: { cookie }, body: JSON.stringify({ bio: story }) };
  failNextQuery("users"); // looking up who is signed in
  assert.deepEqual((await call(`${site}/api/profile/me`, profile)).json(), sorry);

  const login = { method: "POST", body: JSON.stringify({ email, password }) };
  failNextQuery("users");
  const failed = await call(`${site}/api/auth/login`, login);
  assert.equal(failed.status, 500);
  assert.deepEqual(failed.json(), sorry);
  assert.equal(logged.filter((l) => l.startsWith("[express]")).length, 2);
  assertPrivate(...logged);

  assert.equal((await call(`${site}/api/auth/login`, login)).status, 200);
});

test("signed-in and public routes answer their own failures the same way", async () => {
  const me = JSON.parse((await call(`${site}/api/auth/me`, { headers: { cookie } })).body).user.id;
  const [task] = await db.insert(networkTasks).values({
    id: `T-${run}`, ownerUserId: me, title: "Task", description: "Task",
  }).returning();
  const cases: [string, string, string, unknown?][] = [
    ["network_tasks", "GET", "/api/dashboard"],
    ["chat_sessions", "POST", "/api/onboarding/graduate", {}],
    ["chat_sessions", "POST", "/api/workspace/chat", { sessionId: "none", content: story }],
    ["organization_members", "POST", "/api/tasks", { title: "Task", description: story, organizationId: "none" }],
    ["organization_members", "PUT", `/api/tasks/${task!.id}`, { organizationId: "none" }],
    ["organization_members", "GET", "/api/org/none/network-agent"],
    ["user_edges", "GET", "/api/graph/edges"],
    ["user_edges", "POST", "/api/graph/edges", { targetUserId: friend, kind: "knows" }],
    ["onboarding_invites", "POST", "/api/onboarding/chat", {
      inviteToken: `none-${run}`, messages: [{ role: "user", content: story }],
    }],
  ];
  for (const [table, method, path, body] of cases) {
    logged = [];
    failNextQuery(table);
    const r = await call(site + path, { method, headers: { cookie }, body: body && JSON.stringify(body) });
    assert.deepEqual([r.status, r.json()], [500, sorry], path);
    assertPrivate(...logged);
  }

  // Answers written for the person still reach them.
  const put = await call(`${site}/api/tasks/${task!.id}`, {
    method: "PUT", headers: { cookie }, body: JSON.stringify({ organizationId: "none" }),
  });
  assert.deepEqual([put.status, put.json()], [403, { message: "Not a member of this organization" }]);
  const own = await call(`${site}/api/graph/edges`, {
    method: "POST", headers: { cookie }, body: JSON.stringify({ targetUserId: me, kind: "knows" }),
  });
  assert.deepEqual([own.status, own.json()], [400, { message: "Cannot connect a user to themselves" }]);
});

test("network admin pages use the shared error reply", async () => {
  const none = `none-${run}`;
  const agents = "/api/admin/network/agents";
  const approvals = "/api/admin/network/approvals";
  const cases: [string, string, string, unknown?][] = [
    ["organization_agents", "GET", agents],
    ["organizations", "POST", agents, { organizationId: none, runtimeKind: "test", baseUrl: "https://example.org" }],
    ["organization_agents", "POST", `${agents}/${none}/rotate-secret`],
    ["organization_agents", "POST", `${agents}/${none}/ping`],
    ["organization_agents", "PATCH", `${agents}/${none}/status`, { status: "active" }],
    ["network_sensitive_approvals", "GET", approvals],
    ["network_sensitive_approvals", "POST", `${approvals}/${none}/resolve`, { status: "approved" }],
    ["communication_events", "POST", "/api/admin/network/test-append-event", {
      organizationId: none, traceId: none, dedupeKey: none, channel: "test", threadKey: none, body: story,
    }],
  ];
  const send = (method: string, path: string, body: unknown) =>
    call(site + path, { method, headers: { cookie: admin.cookie }, body: body && JSON.stringify(body) });
  const answers: Record<string, unknown> = {};
  for (const [table, method, path, body] of cases) {
    logged = [];
    failNextQuery(table);
    const r = await send(method, path, body);
    answers[`${method} ${path}`] = [r.status, r.json()];
    assert.ok(!logged.some((l) => l.includes(story)), path);
  }
  assert.deepEqual(answers, Object.fromEntries(cases.map(([, method, path]) => [`${method} ${path}`, [500, sorry]])));

  // Answers written for the person still reach them, and so does a change we couldn't record.
  const missing = {
    [cases[1]![2]]: "Organization not found",
    [cases[2]![2]]: "Agent registration not found",
    [cases[4]![2]]: "Agent not found",
    [cases[6]![2]]: "Approval not found or already resolved",
  };
  for (const [, method, path, body] of cases.filter(([, method, path]) => method !== "GET" && path in missing)) {
    const r = await send(method, path, body);
    assert.deepEqual([r.status, r.json()], [404, { message: missing[path] }], path);
  }
  failNextQuery("admin_events");
  const unrecorded = await send("POST", `${agents}/${none}/rotate-secret`, undefined);
  assert.equal(unrecorded.status, 503);
  assert.match(unrecorded.json().message, /^We couldn't record this change/);
});

test("trouble at the model provider reads as ours, and stays out of the answer", async () => {
  const asked: string[] = [];
  const provider = await serveSmall((app) => {
    app.use((req, res) => {
      asked.push(req.path);
      res.status(401).json({ type: "error", error: { type: "authentication_error", message: story } });
    });
  });
  const before = { ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY, ANTHROPIC_BASE_URL: process.env.ANTHROPIC_BASE_URL };
  Object.assign(process.env, { ANTHROPIC_API_KEY: "not-a-key", ANTHROPIC_BASE_URL: provider });
  try {
    const r = await call(`${site}/api/onboarding/chat`, {
      method: "POST", body: JSON.stringify({ messages: [{ role: "user", content: story }] }),
    });
    assert.equal(r.status, 503);
    assert.match(r.json().message, /^Sorry, we can't reply just now\. The problem is on our side/);
    assert.deepEqual(asked, ["/v1/messages"]);
    assertPrivate(r.body, ...logged);
  } finally {
    for (const [name, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

test("a CV we can't read gets an answer in plain words", async () => {
  const send = async (filename: string, content: string) => {
    const r = await call(`${site}/api/onboarding/cv/extract`, {
      method: "POST",
      body: JSON.stringify({ filename, mimeType: "x/y", contentBase64: Buffer.from(content).toString("base64") || "=" }),
    });
    return [r.status, r.json().message ?? r.json().summary];
  };
  assert.deepEqual(await send("cv.txt", story), [200, story]);
  assert.deepEqual(await send("cv.pdf", story), [400, "We couldn't read that PDF. Please try a DOCX or TXT file."]);
  assert.deepEqual(await send("cv.docx", story), [400, "We couldn't read that file. Please try a DOCX, PDF or TXT file."]);
  assert.deepEqual(await send("cv.png", story), [400, "Unsupported file type. Use PDF, DOCX, TXT, or MD."]);
  assert.deepEqual(await send("cv.txt", ""), [400, "That file is empty. Please try another one."]);
});

test("a body we can't read gets the same answer as before, and isn't logged", async () => {
  const post = (body: string) => call(`${site}/api/auth/login`, { method: "POST", body });
  const broken = await post(`{"email":"${email}","password":"${password}"`);
  assert.equal(broken.status, 400);
  assert.match(broken.json().message, /JSON/);
  const huge = await post(JSON.stringify({ password, more: "x".repeat(9_000_000) }));
  assert.equal(huge.status, 413);
  assert.equal(huge.json().message, "request entity too large");
  assert.match(logged.join("\n"), /POST \/api\/auth 400 SyntaxError/);
  assertPrivate(...logged);
});

test("only errors written for the person asking reach them", async () => {
  const cases: [unknown, number, string][] = [
    [Object.assign(new Error("That task has moved"), { status: 404 }), 404, "That task has moved"],
    [Object.assign(new Error("That link has expired"), { statusCode: 410 }), 410, "That link has expired"],
    [Object.assign(new Error(story), { status: 503 }), 503, sorry.message],
    [new ForThePerson("We can't do that just now"), 503, "We can't do that just now"],
    [Object.assign(new Error(story), { status: 200 }), 500, sorry.message],
    [new APIError(401, undefined, story, new Headers()), 500, sorry.message],
    [new Error(`${story}\n    at ${story} (x:1:1)`), 500, sorry.message],
    [story, 500, sorry.message],
    [undefined, 500, sorry.message],
    ["route", 500, sorry.message],
  ];
  const base = await serveSmall((app) => {
    app.get("/:n", async (req) => { throw cases[Number(req.params.n)]![0]; });
    app.get("/:n", (_req, res) => res.json({ message: "A failure must not fall through to here" }));
  });
  for (let i = 0; i < cases.length; i++) {
    const r = await call(`${base}/${i}`);
    assert.equal(r.status, cases[i]![1], `case ${i}`);
    assert.deepEqual(r.json(), { message: cases[i]![2] }, `case ${i}`);
  }
  assertPrivate(...logged);
});

test("handler lists, middleware and error handlers are covered and keep working", async () => {
  const pass = async (_req: Request, _res: Response, next: NextFunction) => next();
  const fail = async () => { throw new Error("no"); };
  const base = await serveSmall((app) => {
    app.set("greeting", "hello");
    assert.equal(app.get("greeting"), "hello");
    app.use(["/closed", "/shut"], fail);
    app.get(["/list", "/other"], [pass, pass], pass, (_req: Request, res: Response) => res.json({ ok: true }));
    app.get("/list-fails", [pass, fail]);
    app.get("/handled", fail);
    app.get("/handled-badly", fail);
    app.use("/handled", async (_e: unknown, _req: Request, res: Response, _next: NextFunction) => {
      res.status(418).json({ handled: true });
    });
    app.use("/handled-badly", async (_e: unknown, _req: Request, _res: Response, _next: NextFunction) => fail());
    const router = express.Router();
    router.get("/inside", (_req, res) => res.json({ ok: true }));
    app.use("/router", router);
  });
  const statuses = {
    "/closed": 500, "/shut/deeper": 500, "/list": 200, "/other": 200, "/list-fails": 500,
    "/handled": 418, "/handled-badly": 500, "/router/inside": 200, "/nowhere": 404,
  };
  for (const [path, status] of Object.entries(statuses)) {
    assert.equal((await call(base + path)).status, status, path);
  }
});

test("a failure after the answer started doesn't stop the server or spoil a finished answer", async () => {
  const base = await serveSmall((app) => {
    app.get("/finished", async (_req, res) => { res.json({ ok: true }); throw new Error(story); });
    app.get("/halfway", async (_req, res) => { res.write("half"); throw new Error(story); });
  });
  const finished = await call(`${base}/finished`);
  assert.equal(finished.status, 200);
  assert.deepEqual(finished.json(), { ok: true });
  await assert.rejects(call(`${base}/halfway`), (e: Error) => e.name !== "TimeoutError");
  assert.equal((await call(`${base}/finished`)).status, 200);
  assertPrivate(...logged);
});
