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
const otherOrgId = `other-${run}`;
const experimentKey = `test.${run}`;
const sharedInvite = `sh-${run}-roles`;
const chatId = "5550142000";

Object.assign(process.env, {
  HUMAN_CHECK: "off",
  SESSION_SECRET: randomBytes(32).toString("hex"),
  FELLOWSHIP_REVIEWER_EMAILS: address("listed"),
  EMAIL_PROVIDER: "resend",
  RESEND_API_KEY: "re_test",
  TELEGRAM_BOT_TOKEN: "test",
  SLACK_BOT_TOKEN: "test",
});

// Only this machine gets a real request. Mail, Slack, Telegram and organizations' agents get a made-up answer.
const realFetch = globalThis.fetch;
let outside: string[] = [];
globalThis.fetch = async (input, init) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.startsWith("http://127.0.0.1:")) return realFetch(input, init);
  outside.push(new URL(url).hostname);
  if (url === "https://slack.com/api/chat.postMessage") {
    assert.equal(init?.method, "POST");
    assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer test");
    assert.equal(JSON.parse(String(init?.body)).channel, "D12345");
    return Response.json({ ok: true, ts: "1760000000.000001" });
  }
  return Response.json({ id: "made-up", ok: true, result: { message_id: 1 } });
};

const { createApp } = await import("./app");
const { getDb } = await import("./db");
const { hashPassword } = await import("./auth");
const { listedAccess, requireRole } = await import("./admin-access");
const {
  adminEvents, channelCredentials, chatSessions, networkSensitiveApprovals, onboardingInvites, organizationAgents,
  organizationMembers, organizations, uiExperiments, users,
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
    helper: "admin", lead: "admin", ann: "admin", ben: "admin", cleo: "admin", newcomer: "member", odd: "something else",
  };
  const rows = await db.insert(users).values(
    Object.entries(roles).map(([name, role]) => ({
      email: address(name), passwordHash, firstName: name, lastName: run, bio: words, role,
    })),
  ).returning({ id: users.id, firstName: users.firstName });
  for (const r of rows) ids[r.firstName] = r.id;
  await db.insert(organizations).values([orgId, otherOrgId].map((id) => ({ id, name: id })));
  // Admins too, and in the organization the way an invite brings someone in, or as its coordinator.
  await db.insert(organizationMembers).values([
    { organizationId: orgId, userId: ids.helper!, role: "member" },
    { organizationId: orgId, userId: ids.unrecorded!, role: "member" },
    { organizationId: orgId, userId: ids.lead!, role: "coordinator" },
  ]);
  await db.insert(uiExperiments).values({ key: experimentKey, label: "Test" });
  await db.insert(chatSessions).values({ userId: ids.member!, type: "workspace" });
  await db.insert(channelCredentials).values({
    userId: ids.member!, provider: "telegram", accountLabel: "Test", credentialRef: JSON.stringify({ chatId }),
  });
  await db.insert(channelCredentials).values({
    userId: ids.member!, provider: "slack", accountLabel: "Test", credentialRef: JSON.stringify({ channelId: "D12345" }),
  });
  await db.insert(onboardingInvites).values({ token: sharedInvite, organizationId: orgId });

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
  await db.delete(onboardingInvites).where(eq(onboardingInvites.token, sharedInvite));
  await db.delete(onboardingInvites).where(inArray(onboardingInvites.creatorUserId, everyone));
  await db.delete(organizations).where(inArray(organizations.id, [orgId, otherOrgId]));
  await db.delete(uiExperiments).where(eq(uiExperiments.key, experimentKey));
  await db.delete(users).where(inArray(users.id, everyone));
  await (db.$client as unknown as { end(): Promise<void> }).end();
});

test("every admin route turns away visitors, members and reviewers", async () => {
  // Routes behind an express.Router() wouldn't be in our list. Extend the list if you add one.
  assert.equal(nestedRouters, 0);
  const guarded = routes.filter(forAdmins);
  for (const known of ["/api/admin/summary", "/api/admin/roles", "/api/admin/record", "/api/admin/members/:userId/role", "/api/admin/network/agents", "/api/admin/matchmaking/demo",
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

test("an address on the admin list gets in, whatever role the account has", () => {
  const gate = (email: string) => {
    let answer: number | "in" = "in";
    const res = { status: (code: number) => ((answer = code), { json: () => {} }) };
    requireRole("admin")({ user: { role: "member", email } } as never, res as never, () => {});
    return answer;
  };
  assert.equal(gate("joshua.z.tan@gmail.com"), "in");
  assert.equal(gate(address("member")), 403);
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

/** Everyone back to the role they need for a test. */
async function setRoles(roles: Record<string, string>) {
  for (const [name, role] of Object.entries(roles)) {
    await db.update(users).set({ role }).where(eq(users.id, ids[name]!));
  }
}
async function rolesOf(...names: string[]) {
  const rows = await db.select({ id: users.id, role: users.role }).from(users)
    .where(inArray(users.id, names.map((n) => ids[n]!)));
  return names.map((n) => rows.find((r) => r.id === ids[n])!.role);
}
const giveRole = (actor: string, target: string, from: string, role: string) =>
  call("PUT", `/api/admin/members/${ids[target]}/role`, actor, { from, role });

test("an admin can make someone a reviewer, an admin and a member again, and it counts right away", async () => {
  const already = (await recordOf("ann")).length;
  const opens = async () => [
    (await call("GET", "/api/fellowship/people", "newcomer")).status,
    (await call("GET", "/api/admin/roles", "newcomer")).status,
  ];
  assert.deepEqual(await opens(), [403, 403]);
  for (const [from, role, expected] of [
    ["member", "reviewer", [200, 403]], ["reviewer", "admin", [200, 200]], ["admin", "member", [403, 403]],
  ] as const) {
    const r = await giveRole("ann", "newcomer", from, role);
    assert.equal(r.status, 200, r.body);
    assert.deepEqual(JSON.parse(r.body), { role });
    assert.deepEqual(await opens(), expected, role);
  }
  assert.deepEqual((await recordOf("ann")).slice(already), [["member", "reviewer"], ["reviewer", "admin"], ["admin", "member"]]
    .map(([from, to]) => ({
      eventType: "member_role_change", targetType: "user", targetId: ids.newcomer, payload: { from, to },
    })));
});

test("only admins can change a role, and not their own", async () => {
  const everyone = Object.keys(ids).filter((n) => cookies[n]);
  const before = await rolesOf(...everyone);
  const already = (await recordOf("ann")).length;
  for (const [actor, target, status] of [
    ["visitor", "member", 401], ["member", "member", 403], ["member", "ben", 403],
    ["reviewer", "reviewer", 403], ["reviewer", "member", 403], ["listed", "listed", 403],
  ] as const) {
    for (const role of ["member", "reviewer", "admin"]) {
      assert.equal((await giveRole(actor, target, "member", role)).status, status, `${actor} ${target} ${role}`);
    }
  }
  for (const role of ["member", "reviewer", "admin"]) {
    const own = await giveRole("ann", "ann", "admin", role);
    assert.equal(own.status, 403);
    assert.match(JSON.parse(own.body).message, /your own role/);
  }
  assert.deepEqual(await rolesOf(...everyone), before);
  assert.equal((await recordOf("ann")).length, already);
});

test("a role change that makes no sense, or comes too late, changes and records nothing", async () => {
  await setRoles({ newcomer: "admin" });
  const already = (await recordOf("ann")).length;
  const late = await giveRole("ann", "newcomer", "member", "reviewer");
  assert.equal(late.status, 409);
  assert.match(JSON.parse(late.body).message, /to admin/);
  assert.equal((await giveRole("ann", "newcomer", "member", "admin")).status, 200, "it already is");
  for (const body of [{}, { role: "member" }, { from: "admin", role: "owner" }, { from: "admin", role: ["member"] }]) {
    assert.equal((await call("PUT", `/api/admin/members/${ids.newcomer}/role`, "ann", body)).status, 400);
  }
  const nobody = await call("PUT", `/api/admin/members/nobody-${run}/role`, "ann", { from: "member", role: "admin" });
  assert.equal(nobody.status, 404);
  assert.deepEqual(await rolesOf("newcomer"), ["admin"]);
  assert.equal((await recordOf("ann")).length, already);
  await setRoles({ newcomer: "member" });
});

test("when admins take away each other's role at the same time, one is left", async () => {
  for (const pairs of [[["ann", "ben"], ["ben", "ann"]], [["ann", "ben"], ["ben", "cleo"], ["cleo", "ann"]]]) {
    await setRoles({ ann: "admin", ben: "admin", cleo: "admin" });
    const names = pairs.map(([actor]) => actor!);
    const already = await Promise.all(names.map(async (n) => (await recordOf(n)).length));
    let answers: Promise<{ status: number; body: string }[]>;
    // Hold everyone's row until all the requests are past the first check and waiting, so they really do meet.
    await db.transaction(async (tx) => {
      await tx.select().from(users).where(inArray(users.id, names.map((n) => ids[n]!))).for("update");
      answers = Promise.all(pairs.map(([actor, target]) => giveRole(actor!, target!, "admin", "member")));
      for (let i = 0; ; i++) {
        const { rows } = await db.execute(sql`select count(*)::int as n from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock' and query like '%for no key update%'`);
        if ((rows[0] as { n: number }).n >= pairs.length) break;
        assert.ok(i < 200, "the requests are waiting");
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
    });
    const statuses = (await answers!).map((r) => r.status);
    const left = (await rolesOf(...names)).filter((r) => r === "admin").length;
    assert.ok(left >= 1, `${statuses}`);
    const done = statuses.filter((s) => s === 200).length;
    assert.equal(left, names.length - done);
    assert.ok(statuses.every((s) => s === 200 || s === 403), `${statuses}`);
    if (pairs.length === 2) assert.equal(done, 1);
    // One line in the record for each change that was made, and none for the others.
    for (const [i, n] of names.entries()) {
      assert.equal((await recordOf(n)).length - already[i]!, statuses[i] === 200 ? 1 : 0, n);
    }
  }
  await setRoles({ ann: "admin", ben: "admin", cleo: "admin" });
});

test("the role list says who has access through the address lists, and a role change leaves that", async () => {
  const joshua = "joshua.z.tan@gmail.com";
  assert.deepEqual([joshua, ` ${address("listed").toUpperCase()}`, address("ann")].map((email) => listedAccess({ email })),
    ["admin", "reviewer", null]);
  const list = async () => {
    const r = await call("GET", "/api/admin/roles", "ann");
    assert.ok(!/passwordHash|password_hash|\$2[aby]\$/.test(r.body) && !r.body.includes(words));
    return JSON.parse(r.body).people as { id: string; role: string; listedAs: string | null; isYou: boolean }[];
  };
  const of = async (name: string) => {
    const { role, listedAs, isYou } = (await list()).find((p) => p.id === ids[name])!;
    return { role, listedAs, isYou };
  };
  assert.deepEqual(await of("listed"), { role: "member", listedAs: "reviewer", isYou: false });
  assert.deepEqual(await of("ann"), { role: "admin", listedAs: null, isYou: true });
  assert.deepEqual(await of("odd"), { role: "member", listedAs: null, isYou: false });
  assert.equal((await giveRole("ann", "listed", "member", "reviewer")).status, 200);
  assert.equal((await giveRole("ann", "listed", "reviewer", "member")).status, 200);
  assert.deepEqual(await of("listed"), { role: "member", listedAs: "reviewer", isYou: false });
  assert.equal((await call("GET", "/api/fellowship/people", "listed")).status, 200);
});

test("previews share the live database, so roles stay as they are there", async () => {
  Object.assign(process.env, { VERCEL: "1", VERCEL_ENV: "preview" });
  try {
    const r = await giveRole("ann", "newcomer", "member", "admin");
    assert.equal(r.status, 403);
    assert.match(JSON.parse(r.body).message, /preview/);
  } finally {
    delete process.env.VERCEL;
    delete process.env.VERCEL_ENV;
  }
  assert.deepEqual(await rolesOf("newcomer"), ["member"]);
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
      route: "PUT /api/admin/members/:userId/role", values: async () => ids.newcomer!,
      body: { from: "member", role: "reviewer" },
      event: {
        eventType: "member_role_change", targetType: "user", targetId: ids.newcomer,
        payload: { from: "member", to: "reviewer" },
      },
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
  }, {
    route: "POST /api/admin/members/:userId/notify-test", values: async () => ids.member!,
    body: { channel: "telegram", body: words },
    event: { eventType: "admin_test_telegram", ...user, payload: null },
  }, {
    route: "POST /api/admin/members/:userId/notify-test", values: async () => ids.member!,
    body: { channel: "slack", body: words },
    event: { eventType: "admin_test_slack", ...user, payload: null },
  }, {
    // This one throws, where the phone change above comes back empty.
    route: "POST /api/admin/network/agents/:organizationId/rotate-secret", values: async () => `nobody-${run}`,
    body: {}, status: 404,
    event: { eventType: "agent_secret_rotate", targetId: `nobody-${run}`, payload: { failed: true } },
  }, {
    route: "POST /api/invites/:token/revoke", values: async () => sharedInvite, body: {},
    event: {
      eventType: "shared_invite_close", targetType: "invite", targetId: `${sharedInvite.slice(0, 8)}…`,
      payload: { organizationId: orgId },
    },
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
  assert.deepEqual(outside, ["api.resend.com", "example.org", "api.telegram.org", "slack.com"]);
  // Longer than any task's ID, so there's nothing to do or to keep.
  assert.equal((await call("POST", "/api/admin/matchmaking/demo", "admin", { taskId: "T".repeat(33) })).status, 400);
  assert.equal((await recordOf("admin")).length, already + changes.length);
  const [member] = await db.select().from(users).where(eq(users.id, ids.member!));
  assert.equal(member!.phoneNumber, phone);

  const everything = JSON.stringify(await recordOf("admin"));
  const secret = (await agent()).signingSecret;
  for (const text of [phone, words, secret, "key:", address("member"), chatId, "D12345", sharedInvite]) {
    assert.ok(!everything.includes(text), text);
  }
});

test("outside the admin pages, what someone does only because they're an admin is recorded", async () => {
  const agentPath = `/api/org/${orgId}/network-agent`;
  const settings = (name: string) => ({ runtimeKind: "test", baseUrl: `https://key:${run}@example.org/${name}` });
  const steps = (name: string): [string, string, object?][] => [
    ["PUT", agentPath, settings(name)],
    ["GET", `/api/org/${orgId}/network-events`],
    ["POST", "/api/invites", { organizationId: otherOrgId, firstName: words }],
    ["POST", "/api/invites", { organizationId: orgId }],
    ["POST", "/api/invites", {}],
  ];
  const nothing = { targetType: null, targetId: null, payload: null };
  const invited = { eventType: "invite_create", targetType: "organization", targetId: otherOrgId, payload: null };
  const expected: Record<string, object[]> = {
    // In the organization as a plain member, which opens neither its agent nor its messages.
    helper: [
      {
        eventType: "agent_settings_change", targetType: "organization", targetId: orgId,
        payload: { runtimeKind: "test" },
      },
      { eventType: "network_events_read", ...nothing },
      invited,
    ],
    // Its coordinator, who could do the first two without being an admin.
    lead: [invited],
  };
  for (const [name, record] of Object.entries(expected)) {
    for (const [method, path, body] of steps(name)) {
      const r = await call(method, path, name, body);
      assert.equal(r.status, method === "POST" ? 201 : 200, `${name} ${path} ${r.body}`);
      if (method === "GET") assert.ok(JSON.parse(r.body).events.length > 0, "there were messages to read");
    }
    assert.deepEqual(await recordOf(name), record, name);
    const [agent] = await db.select().from(organizationAgents).where(eq(organizationAgents.organizationId, orgId));
    assert.equal(agent!.baseUrl, settings(name).baseUrl);
  }
});

test("an admin closing their own invite isn't recorded as closing a shared one", async () => {
  const { invite } = JSON.parse((await call("POST", "/api/invites", "helper", {})).body);
  const already = await recordOf("helper");
  assert.equal((await call("POST", `/api/invites/${invite.token}/revoke`, "helper", {})).status, 200);
  const [closed] = await db.select().from(onboardingInvites).where(eq(onboardingInvites.token, invite.token));
  assert.ok(closed!.revokedAt);
  assert.deepEqual(await recordOf("helper"), already);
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
  // Every address that gives an admin someone else's details says so, once, and no other does.
  await db.insert(networkSensitiveApprovals)
    .values({ organizationId: orgId, traceId: `${run}-2`, requestKind: "test", payload: { to: address("member") } });
  const recorded: Record<string, string> = {};
  for (const { path } of routes.filter((r) => r.method === "GET" && r.path !== "/api/fellowship/people")) {
    const already = (await recordOf("reader")).length;
    const { body } = await call("GET", path.replace(/:\w+/g, orgId), "reader");
    const events = (await recordOf("reader")).slice(already);
    assert.equal(events.length, body.includes(address("member")) ? 1 : 0, path);
    if (events[0]) recorded[path] = events[0].eventType;
  }
  assert.deepEqual(recorded, {
    "/api/dashboard": "dashboard_people_read",
    "/api/users": "user_list_read",
    "/api/profiles": "profile_list_read",
    "/api/admin/summary": "member_summary_read",
    "/api/admin/roles": "role_list_read",
    "/api/admin/network/approvals": "approval_list_read",
  });
  // Being turned away isn't a read, and neither is a member's own dashboard.
  assert.equal((await call("GET", "/api/dashboard", "member")).status, 200);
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
    await db.update(onboardingInvites).set({ revokedAt: null }).where(eq(onboardingInvites.token, sharedInvite));
    const agent = async () =>
      (await db.select().from(organizationAgents).where(eq(organizationAgents.organizationId, orgId)))[0]!;
    const agentBefore = await agent();
    outside = [];
    const refused = [
      await call("PATCH", `/api/admin/members/${ids.listed}/contact`, "unrecorded", { phoneNumber: phone }),
      await call("PUT", `/api/admin/members/${ids.listed}/role`, "unrecorded", { from: "member", role: "admin" }),
      await call("PUT", `/api/ui-experiments/${experimentKey}`, "unrecorded", { variant: "control" }),
      await call("POST", "/api/admin/network/test-append-event", "unrecorded", {
        organizationId: orgId, traceId: run, dedupeKey: `${run}-2`, channel: "email", threadKey: run,
      }),
      await call("POST", `/api/admin/members/${ids.member}/notify-test`, "unrecorded", { channel: "workspace_message" }),
      await call("POST", `/api/admin/members/${ids.member}/notify-test`, "unrecorded", { channel: "email" }),
      await call("POST", `/api/admin/members/${ids.member}/notify-test`, "unrecorded", { channel: "telegram" }),
      await call("POST", `/api/admin/members/${ids.member}/notify-test`, "unrecorded", { channel: "slack" }),
      await call("POST", `/api/admin/network/agents/${orgId}/ping`, "unrecorded", {}),
      await call("POST", `/api/invites/${sharedInvite}/revoke`, "unrecorded", {}),
      await call("PUT", `/api/org/${orgId}/network-agent`, "unrecorded", {
        runtimeKind: "changed", baseUrl: "https://example.org/changed",
      }),
      await call("POST", "/api/invites", "unrecorded", { organizationId: otherOrgId, email: address("guest") }),
    ];
    assert.deepEqual(refused.map((r) => r.status), refused.map(() => 503));
    for (const r of refused) assert.match(JSON.parse(r.body).message, /didn't make it/);
    assert.deepEqual(outside, [], "nothing went out");
    const [invite] = await db.select().from(onboardingInvites).where(eq(onboardingInvites.token, sharedInvite));
    assert.equal(invite!.revokedAt, null);
    assert.deepEqual(await agent(), agentBefore);
    const made = await db.select().from(onboardingInvites).where(eq(onboardingInvites.creatorUserId, ids.unrecorded!));
    assert.deepEqual(made, []);
    const [listed] = await db.select().from(users).where(eq(users.id, ids.listed!));
    assert.equal(listed!.phoneNumber, null);
    assert.equal(listed!.role, "member");
    const [experiment] = await db.select().from(uiExperiments).where(eq(uiExperiments.key, experimentKey));
    assert.equal(experiment!.variant, "variant_b");

    const reads = ["/api/admin/summary", "/api/fellowship/people", "/api/users", "/api/profiles", "/api/dashboard",
      `/api/org/${orgId}/network-events`];
    for (const path of reads) {
      assert.equal((await call("GET", path, "unrecorded")).status, 200, path);
    }
    assert.equal(logged.filter((l) => l.includes(`by ${ids.unrecorded} not recorded`)).length, reads.length);
    assert.ok(!logged.join("\n").includes(phone));
  } finally {
    await db.execute(sql`drop trigger ${name} on admin_events`);
    await db.execute(sql`drop function ${name}()`);
  }
});

type Entry = { id: string; at: string; who: string | null; what: string; failed: boolean };

const unmarked = (text: string) => text.replace(/[\u2068\u2069]/g, "");

/** How the record names someone: their account's ID comes along, because anyone can pick any name. */
const named = (name: string) => `${name} ${run} (${ids[name]!.slice(0, 8)})`;

/** The whole record as an admin reads it, one page after the other. */
async function readRecord(): Promise<{ pages: Entry[][]; entries: Entry[] }> {
  const pages: Entry[][] = [];
  for (let before = ""; ; ) {
    const r = await call("GET", `/api/admin/record${before && `?before=${before}`}`, "ann");
    assert.equal(r.status, 200, r.body);
    const { entries, older } = JSON.parse(r.body);
    // The marks that keep a name apart from its sentence have their own test.
    pages.push(entries.map((e: Entry) => ({ ...e, who: e.who && unmarked(e.who), what: unmarked(e.what) })));
    if (!older) return { pages, entries: pages.flat() };
    before = older;
  }
}

test("the record tells an admin who did what, in words, for everything the tests above did", async () => {
  const { entries } = await readRecord();
  const said = (name: string) => entries.filter((e) => e.who === named(name)).map((e) => e.what);
  const all = Object.keys(ids).flatMap(said);
  const rows = await db.select().from(adminEvents).where(inArray(adminEvents.actorUserId, Object.values(ids)));
  assert.equal(all.length, rows.length);
  assert.deepEqual(all.filter((what) => /no words|can't find \(\)|undefined|null|\(, |, \)|: $/.test(what)), []);
  for (const what of [
    `changed the role of ${named("newcomer")} from member to reviewer`,
    `saved the phone number of ${named("member")}`,
    `sent a test email to ${named("member")}`,
    `changed the experiment ${experimentKey}: turned on, set to variant_b`,
    `registered an agent for ${orgId} (test, active)`,
    `set the agent of ${orgId} to disabled`,
    `marked a message from ${orgId} as rejected`,
    `closed the shared invite that starts with ${sharedInvite.slice(0, 8)}… (${orgId})`,
    `removed the phone number of an account we can't find (nobody-${run.slice(0, 1)})`,
  ]) assert.ok(said("admin").includes(what), what);
  assert.ok(said("reviewer").includes("read the fellowship list"));
  assert.ok(said("helper").includes(`made an invite to ${otherOrgId}`));

  const missed = entries.filter((e) => e.who === named("admin") && e.what.includes("can't find"));
  assert.ok(missed.length > 0 && missed.every((e) => e.failed));
  assert.ok(entries.some((e) => e.what === `sent a test email to ${named("member")}` && !e.failed));
});

test("the record leaves out what a row shouldn't have held, and gives names only", async () => {
  const old = await db.insert(adminEvents).values([
    { actorUserId: ids.reader!, eventType: "admin_test_email", targetType: "user", targetId: ids.member!, payload: { to: phone, body: words } },
    { actorUserId: ids.reader!, eventType: "constructor", targetType: "user", targetId: phone, payload: { secret: words } },
  ]).returning({ id: adminEvents.id });
  const { entries } = await readRecord();
  assert.deepEqual(old.map(({ id }) => entries.find((e) => e.id === id)!.what), [
    `sent a test email to ${named("member")}`,
    "did something this page has no words for yet (constructor)",
  ]);
  assert.deepEqual(Object.keys(entries[0]!).sort(), ["at", "failed", "id", "what", "who"]);
  const [agent] = await db.select().from(organizationAgents).where(eq(organizationAgents.organizationId, orgId));
  const everything = JSON.stringify(entries);
  for (const text of [phone, words, "@example.org", chatId, sharedInvite, agent!.signingSecret, "key:"]) {
    assert.ok(!everything.includes(text), text);
  }
});

test("the record tells people with the same name apart, however it's typed, and copes when an account is gone", async () => {
  const names = [" Lead", "le\u200bad\u00a0", "\u202elead", "\u2067lead\n \u3164", "\u0644\u064a\u0644\u0649", "\u2800", "gone"];
  const accounts = await db.insert(users).values(names.map((firstName, i) => ({
    email: address(`same${i}`), passwordHash: "none", firstName, lastName: i === 5 ? "\u200b" : run,
  }))).returning({ id: users.id });
  const gone = accounts.at(-1)!.id;
  const made = await db.insert(adminEvents).values(accounts.map(({ id }) => ({
    actorUserId: id === gone ? gone : ids.lead!, eventType: "admin_test_email", targetType: "user", targetId: id,
  }))).returning({ id: adminEvents.id });
  try {
    await db.delete(users).where(eq(users.id, gone));
    const { entries } = JSON.parse((await call("GET", "/api/admin/record", "ann")).body) as { entries: Entry[] };
    const told = made.map(({ id }) => entries.find((e) => e.id === id)!);
    const shown = ["Lead", "lead", "lead", "lead", "\u0644\u064a\u0644\u0649"].map((n) => `\u2068${n} ${run}\u2069`);
    assert.deepEqual(told.map((e) => e.what), [
      ...[...shown, "Someone"].map((name, i) => `sent a test email to ${name} (${accounts[i]!.id.slice(0, 8)})`),
      `sent a test email to an account we can't find (${gone.slice(0, 8)})`,
    ]);
    assert.equal(told[0]!.who, `\u2068lead ${run}\u2069 (${ids.lead!.slice(0, 8)})`);
    assert.equal(told.at(-1)!.who, null);
  } finally {
    await db.delete(adminEvents).where(inArray(adminEvents.id, made.map((e) => e.id)));
    await db.delete(users).where(inArray(users.id, accounts.map((u) => u.id)));
  }
});

test("the record comes a page at a time, newest first, with nothing twice or left out", async () => {
  // Many in the same instant, and many within one millisecond, which is as fine as a Date gets.
  await db.execute(sql`insert into admin_events (actor_user_id, event_type, payload, created_at)
    select ${ids.reader!}, 'test', jsonb_build_object('i', i),
      date_trunc('second', now()) + interval '1 hour' + (greatest(i - 60, 0) * interval '1 microsecond')
    from generate_series(1, 125) i`);
  try {
    const { pages, entries } = await readRecord();
    assert.ok(pages.length >= 3);
    assert.ok(pages.slice(0, -1).every((p) => p.length === 50));
    assert.equal(new Set(entries.map((e) => e.id)).size, entries.length);
    const rows = await db.select().from(adminEvents)
      .where(and(eq(adminEvents.actorUserId, ids.reader!), eq(adminEvents.eventType, "test")));
    const numbers = new Map(rows.map((r) => [r.id, r.payload!.i as number]));
    const shown = entries.slice(0, 125).map((e) => numbers.get(e.id)!);
    assert.deepEqual(shown.slice(0, 65), Array.from({ length: 65 }, (_, n) => 125 - n));
    assert.deepEqual(shown.slice(65).sort((a, b) => a - b), Array.from({ length: 60 }, (_, n) => n + 1));
    const times = entries.map((e) => e.at);
    assert.deepEqual(times, [...times].sort().reverse());
  } finally {
    await db.delete(adminEvents)
      .where(and(eq(adminEvents.actorUserId, ids.reader!), eq(adminEvents.eventType, "test")));
  }
});

test("the record is for admins to read, and nobody can change it", async () => {
  const [entry] = (await readRecord()).entries;
  for (const [name, status] of [["visitor", 401], ["member", 403], ["reviewer", 403], ["listed", 403]] as const) {
    for (const path of ["/api/admin/record", `/api/admin/record?before=${entry!.id}`]) {
      const r = await call("GET", path, name);
      assert.equal(r.status, status, `${name} ${path}`);
      assert.deepEqual(Object.keys(JSON.parse(r.body)), ["message"], `${name} ${path}`);
    }
  }
  assert.deepEqual(routes.filter((r) => /record|event/i.test(r.path) && forAdmins(r)).map((r) => `${r.method} ${r.path}`).sort(), [
    "GET /api/admin/record", "POST /api/admin/network/test-append-event",
  ]);
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    for (const path of ["/api/admin/record", `/api/admin/record/${entry!.id}`]) {
      assert.equal((await call(method, path, "ann", {})).status, 404, `${method} ${path}`);
    }
  }
  for (const before of ["nonsense", "%00", ids.ann!, `${entry!.id}&before=${entry!.id}`]) {
    assert.equal((await call("GET", `/api/admin/record?before=${before}`, "ann")).status, 400, before);
  }
  // It no longer comes along with the summary, all at once.
  assert.equal(JSON.parse((await call("GET", "/api/admin/summary", "ann")).body).adminEvents, undefined);
});
