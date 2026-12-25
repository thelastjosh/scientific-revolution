/** Who can use the admin pages, and the record of what they do. Needs a migrated, seeded, throwaway Postgres on this machine. */
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { and, asc, eq, inArray, sql } from "drizzle-orm";

const host = new URL(process.env.POSTGRES_URL ?? "postgres://unset").hostname;
assert.ok(["localhost", "127.0.0.1"].includes(host), "Run this against a local database only.");

const run = randomBytes(4).toString("hex");
const address = (name: string) => `${name}-roles-${run}@example.org`;
const password = randomBytes(12).toString("hex");
const phone = "+1 555 0142";
const words = `Private words ${run}`;
const orgId = `org-${run}`;
const experimentKey = `test.${run}`;

Object.assign(process.env, {
  HUMAN_CHECK: "off",
  SESSION_SECRET: randomBytes(32).toString("hex"),
  FELLOWSHIP_REVIEWER_EMAILS: address("listed"),
  EMAIL_PROVIDER: "resend",
  RESEND_API_KEY: "re_test",
});

// Only this machine gets a real request. Mail and organizations' agents get a made-up answer.
const realFetch = globalThis.fetch;
let outside: string[] = [];
globalThis.fetch = async (input, init) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.startsWith("http://127.0.0.1:")) return realFetch(input, init);
  outside.push(new URL(url).hostname);
  return Response.json({ id: "made-up" });
};

const { createApp } = await import("./app");
const { getDb } = await import("./db");
const { hashPassword } = await import("./auth");
const {
  adminEvents, chatSessions, networkSensitiveApprovals, organizationAgents, organizations, uiExperiments, users,
} = await import("@shared/schema");

const db = getDb()!;
let server: Server;
let base: string;
let routes: { method: string; path: string }[] = [];
let nestedRouters = 0;
const ids: Record<string, string> = {};
const cookies: Record<string, string> = { visitor: "" };
const logged: string[] = [];
const realConsole = { log: console.log, warn: console.warn, error: console.error };

async function call(method: string, path: string, name: string, body?: unknown) {
  const r = await fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", cookie: cookies[name]! },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: await r.text() };
}

/** What someone did, oldest first, without the parts that differ every time. */
async function recordOf(name: string) {
  const rows = await db.select().from(adminEvents)
    .where(eq(adminEvents.actorUserId, ids[name]!)).orderBy(asc(adminEvents.createdAt));
  return rows.map(({ eventType, targetType, targetId, payload }) => ({ eventType, targetType, targetId, payload }));
}

const forAdmins = ({ method, path }: { method: string; path: string }) =>
  /^\/api\/(admin|users|profiles)(\/|$)/i.test(path) ||
  (method === "PUT" && path === "/api/ui-experiments/:key");

before(async () => {
  for (const level of ["log", "warn", "error"] as const) {
    console[level] = (...args: unknown[]) => void logged.push(args.join(" "));
  }
  const passwordHash = await hashPassword(password);
  const roles = {
    member: "member", reviewer: "reviewer", listed: "member", admin: "admin", unrecorded: "admin", reader: "admin",
  };
  const rows = await db.insert(users).values(
    Object.entries(roles).map(([name, role]) => ({
      email: address(name), passwordHash, firstName: name, lastName: run, bio: words, role,
    })),
  ).returning({ id: users.id, firstName: users.firstName });
  for (const r of rows) ids[r.firstName] = r.id;
  await db.insert(organizations).values({ id: orgId, name: orgId });
  await db.insert(uiExperiments).values({ key: experimentKey, label: "Test" });
  await db.insert(chatSessions).values({ userId: ids.member!, type: "workspace" });

  const app = await createApp();
  type Layer = { name: string; route?: { path: string | string[]; methods: Record<string, boolean> } };
  for (const { name, route } of app._router.stack as Layer[]) {
    if (name === "router") nestedRouters++;
    for (const path of route ? [route.path].flat() : []) {
      for (const method of Object.keys(route!.methods)) routes.push({ method: method.toUpperCase(), path });
    }
  }
  server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  for (const name of Object.keys(roles)) {
    const r = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: address(name), password }),
    });
    assert.equal(r.status, 200, name);
    cookies[name] = r.headers.get("set-cookie")!.split(";")[0]!;
  }
});

after(async () => {
  Object.assign(console, realConsole);
  globalThis.fetch = realFetch;
  server?.close();
  server?.closeAllConnections();
  const everyone = Object.values(ids);
  await db.delete(adminEvents).where(inArray(adminEvents.actorUserId, everyone));
  await db.delete(organizations).where(eq(organizations.id, orgId));
  await db.delete(uiExperiments).where(eq(uiExperiments.key, experimentKey));
  await db.delete(users).where(inArray(users.id, everyone));
  await (db.$client as unknown as { end(): Promise<void> }).end();
});

test("every admin route turns away visitors, members and reviewers", async () => {
  // Routes behind an express.Router() wouldn't be in our list. Extend the list if you add one.
  assert.equal(nestedRouters, 0);
  const guarded = routes.filter(forAdmins);
  for (const known of ["/api/admin/summary", "/api/admin/network/agents", "/api/admin/matchmaking/demo",
    "/api/ui-experiments/:key", "/api/users", "/api/profiles"]) {
    assert.ok(guarded.some((r) => r.path === known), `found ${known}`);
  }
  for (const { method, path } of guarded) {
    const where = path.replace(/:\w+/g, `nobody-${run}`);
    for (const [name, status, message] of [
      ["visitor", 401, "Sign in required"],
      ["member", 403, "Admin role required"],
      ["reviewer", 403, "Admin role required"],
      ["listed", 403, "Admin role required"],
    ] as const) {
      const r = await call(method, where, name, method === "GET" ? undefined : {});
      assert.equal(r.status, status, `${name} ${method} ${path}`);
      assert.deepEqual(JSON.parse(r.body), { message }, `${name} ${method} ${path}`);
    }
    if (method === "GET") assert.equal((await call(method, where, "admin")).status, 200, path);
  }
});

test("being a reviewer opens the fellowship list and nothing else", async () => {
  for (const name of ["reviewer", "listed"]) {
    const opened: string[] = [];
    for (const { path } of routes.filter((r) => r.method === "GET")) {
      const where = path.replace(/:\w+/g, orgId);
      const [theirs, members] = [await call("GET", where, name), await call("GET", where, "member")];
      if (theirs.status !== members.status) opened.push(path);
      else assert.ok(!theirs.body.includes(address("admin")), `${name} ${path}`);
    }
    assert.deepEqual(opened, ["/api/fellowship/people"], name);
    assert.equal(JSON.parse((await call("GET", "/api/fellowship/pilot", name)).body).canReview, true);
  }
});

test("nobody can give themselves a role", async () => {
  for (const role of ["reviewer", "admin"]) {
    const saved = await call("PUT", "/api/profile/me", "member", { firstName: "member", role });
    assert.equal(saved.status, 200);
    const joined = await call("POST", "/api/auth/register", "visitor", {
      email: address(`new-${role}`), password, firstName: "New", lastName: "Person", role,
    });
    assert.equal(joined.status, 201, joined.body);
    ids[`new-${role}`] = JSON.parse(joined.body).user.id;
  }
  const rows = await db.select({ role: users.role }).from(users)
    .where(inArray(users.id, [ids.member!, ids["new-reviewer"]!, ids["new-admin"]!]));
  assert.deepEqual(rows.map((r) => r.role), ["member", "member", "member"]);
});

test("every change made through an admin route is recorded, without anything private", async () => {
  const [approval] = await db.insert(networkSensitiveApprovals)
    .values({ organizationId: orgId, traceId: run, requestKind: "test" }).returning();
  const agent = async () =>
    (await db.select().from(organizationAgents).where(eq(organizationAgents.organizationId, orgId)))[0]!;
  const user = { targetType: "user", targetId: ids.member };
  const organization = { targetType: "organization", targetId: orgId };

  /** One example for every admin route that changes something, in an order that works. */
  const changes: { route: string; values?: () => Promise<string>; body: unknown; status?: number; event: object }[] = [
    {
      route: "PATCH /api/admin/members/:userId/contact", values: async () => ids.member!,
      body: { phoneNumber: phone },
      event: { eventType: "member_phone_change", ...user, payload: { cleared: false } },
    },
    {
      route: "POST /api/admin/members/:userId/notify-test", values: async () => ids.member!,
      body: { channel: "email", subject: words, body: words },
      event: { eventType: "admin_test_email", ...user, payload: null },
    },
    {
      route: "PUT /api/ui-experiments/:key", values: async () => experimentKey,
      body: { enabled: true, variant: "variant_b" },
      event: {
        eventType: "experiment_change", targetType: "experiment", targetId: experimentKey,
        payload: { enabled: true, variant: "variant_b" },
      },
    },
    {
      route: "POST /api/admin/network/agents", status: 201,
      body: { organizationId: orgId, runtimeKind: "test", baseUrl: `https://key:${run}@example.org`, activate: true },
      event: { eventType: "agent_create", ...organization, payload: { runtimeKind: "test", status: "active" } },
    },
    {
      route: "POST /api/admin/network/agents/:organizationId/rotate-secret", values: async () => orgId, body: {},
      event: { eventType: "agent_secret_rotate", ...organization, payload: null },
    },
    {
      route: "POST /api/admin/network/agents/:organizationId/ping", values: async () => orgId, body: {},
      event: { eventType: "agent_ping", ...organization, payload: null },
    },
    {
      route: "PATCH /api/admin/network/agents/:id/status", values: async () => (await agent()).id,
      body: { status: "disabled" },
      event: { eventType: "agent_status_change", targetType: "agent", payload: { status: "disabled" } },
    },
    {
      route: "POST /api/admin/network/approvals/:id/resolve", values: async () => approval!.id,
      body: { status: "rejected", resolutionNote: words },
      event: {
        eventType: "approval_resolve", targetType: "approval", targetId: approval!.id, payload: { status: "rejected" },
      },
    },
    {
      route: "POST /api/admin/network/test-append-event", status: 201,
      body: {
        organizationId: orgId, traceId: run, dedupeKey: run, channel: "telegram",
        threadKey: phone, actorExternalHandle: phone, body: words,
      },
      event: {
        eventType: "network_test_event", ...organization, payload: { channel: "telegram", direction: "inbound" },
      },
    },
    {
      // A task that isn't there, so the demo's own task stays as it is. The record says it didn't happen.
      route: "POST /api/admin/matchmaking/demo", body: { taskId: `T-${run}` }, status: 400,
      event: {
        eventType: "matchmaking_demo_run", targetType: "task", targetId: `T-${run}`,
        payload: { reset: true, failed: true },
      },
    },
  ];
  assert.deepEqual(
    changes.map((c) => c.route).sort(),
    routes.filter((r) => forAdmins(r) && r.method !== "GET").map((r) => `${r.method} ${r.path}`).sort(),
    "every admin route that changes something has an example above",
  );

  changes.push({
    route: "POST /api/admin/members/:userId/notify-test", values: async () => ids.member!,
    body: { channel: "workspace_message", body: words },
    event: { eventType: "admin_test_workspace_message", ...user },
  }, {
    route: "PATCH /api/admin/members/:userId/contact", values: async () => `nobody-${run}`,
    body: { phoneNumber: null }, status: 404,
    event: { eventType: "member_phone_change", targetId: `nobody-${run}`, payload: { cleared: true, failed: true } },
  });

  const already = (await recordOf("admin")).length;
  outside = [];
  for (const [i, { route, values, body, status = 200, event }] of changes.entries()) {
    const [method, path] = route.split(" ") as [string, string];
    const r = await call(method, path.replace(/:\w+/, (await values?.()) ?? ""), "admin", body);
    assert.equal(r.status, status, `${route} ${r.body}`);
    const record = (await recordOf("admin")).slice(already);
    assert.equal(record.length, i + 1, route);
    assert.partialDeepStrictEqual(record[i], event, route);
  }
  assert.deepEqual(outside, ["api.resend.com", "example.org"]);
  const [member] = await db.select().from(users).where(eq(users.id, ids.member!));
  assert.equal(member!.phoneNumber, phone);

  const everything = JSON.stringify(await recordOf("admin"));
  const secret = (await agent()).signingSecret;
  for (const text of [phone, words, secret, "key:", address("member")]) {
    assert.ok(!everything.includes(text), text);
  }
});

test("reading people's details is recorded, once each time", async () => {
  for (const name of ["reviewer", "listed", "reader"]) {
    await db.delete(adminEvents).where(eq(adminEvents.actorUserId, ids[name]!));
    for (const _ of [1, 2]) assert.equal((await call("GET", "/api/fellowship/people", name)).status, 200);
    const read = { eventType: "fellowship_list_read", targetType: null, targetId: null, payload: null };
    assert.deepEqual(await recordOf(name), [read, read], name);
  }
  assert.equal((await call("GET", "/api/admin/summary", "reader")).status, 200);
  assert.deepEqual((await recordOf("reader")).at(-1), {
    eventType: "member_summary_read", targetType: null, targetId: null, payload: null,
  });
  // Being turned away isn't a read.
  assert.equal((await call("GET", "/api/fellowship/people", "member")).status, 403);
  assert.deepEqual(await recordOf("member"), []);
});

test("previews share the live database, so a read there isn't written to it", async () => {
  const before = await recordOf("reader");
  Object.assign(process.env, { VERCEL: "1", VERCEL_ENV: "preview" });
  try {
    assert.equal((await call("GET", "/api/fellowship/people", "reader")).status, 200);
  } finally {
    delete process.env.VERCEL;
    delete process.env.VERCEL_ENV;
  }
  assert.deepEqual(await recordOf("reader"), before);
  assert.ok(logged.some((l) => l.includes("fellowship_list_read") && l.includes(ids.reader!)));
});

test("if it can't be recorded, a change isn't made and a read goes on", async () => {
  // Refuses records about this one person, so tests running beside this one aren't disturbed.
  const name = sql.raw(`refuse_${run}`);
  await db.execute(sql`create function ${name}() returns trigger language plpgsql as $$ begin raise exception 'no'; end $$`);
  await db.execute(sql`create trigger ${name} before insert on admin_events for each row
    when (new.actor_user_id = ${sql.raw(`'${ids.unrecorded!}'`)}) execute function ${name}()`);
  try {
    await db.update(users).set({ phoneNumber: null }).where(eq(users.id, ids.listed!));
    outside = [];
    const refused = [
      await call("PATCH", `/api/admin/members/${ids.listed}/contact`, "unrecorded", { phoneNumber: phone }),
      await call("PUT", `/api/ui-experiments/${experimentKey}`, "unrecorded", { variant: "control" }),
      await call("POST", "/api/admin/network/test-append-event", "unrecorded", {
        organizationId: orgId, traceId: run, dedupeKey: `${run}-2`, channel: "email", threadKey: run,
      }),
      await call("POST", `/api/admin/members/${ids.member}/notify-test`, "unrecorded", { channel: "workspace_message" }),
      await call("POST", `/api/admin/members/${ids.member}/notify-test`, "unrecorded", { channel: "email" }),
    ];
    assert.deepEqual(refused.map((r) => r.status), [503, 503, 503, 503, 502]);
    for (const r of refused) assert.match(JSON.parse(r.body).message, /didn't make it/);
    assert.deepEqual(outside, [], "no mail went out");
    const [listed] = await db.select().from(users).where(eq(users.id, ids.listed!));
    assert.equal(listed!.phoneNumber, null);
    const [experiment] = await db.select().from(uiExperiments).where(eq(uiExperiments.key, experimentKey));
    assert.equal(experiment!.variant, "variant_b");

    for (const path of ["/api/admin/summary", "/api/fellowship/people"]) {
      assert.equal((await call("GET", path, "unrecorded")).status, 200, path);
    }
    assert.equal(logged.filter((l) => l.includes(`by ${ids.unrecorded} not recorded`)).length, 2);
    assert.ok(!logged.join("\n").includes(phone));
  } finally {
    await db.execute(sql`drop trigger ${name} on admin_events`);
    await db.execute(sql`drop function ${name}()`);
  }
});

test("the summary shows the newest 200 events, newest first", async () => {
  await db.insert(adminEvents).values(Array.from({ length: 205 }, (_, i) => ({
    actorUserId: ids.reader!, eventType: "test", createdAt: new Date(Date.now() + 60_000 + i),
    payload: { i },
  })));
  const { adminEvents: shown } = JSON.parse((await call("GET", "/api/admin/summary", "reader")).body);
  assert.equal(shown.length, 200);
  const ours = shown.filter((e: { actorUserId: string }) => e.actorUserId === ids.reader);
  assert.deepEqual(ours.slice(0, 2).map((e: { payload: { i: number } }) => e.payload.i), [204, 203]);
  await db.delete(adminEvents).where(and(eq(adminEvents.actorUserId, ids.reader!), eq(adminEvents.eventType, "test")));
});
