/** Who can see what. Needs a migrated, throwaway Postgres on this machine. */
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { eq, inArray } from "drizzle-orm";

const host = new URL(process.env.POSTGRES_URL ?? "postgres://unset").hostname;
assert.ok(["localhost", "127.0.0.1"].includes(host), "Run this against a local database only.");

const run = randomBytes(4).toString("hex");
const address = (name: string) => `${name}-${run}@example.org`;
const password = randomBytes(12).toString("hex");
const phone = "+1 555 0100";
const story = `Private story ${run}`;
const orgId = `org-${run}`;
const taskId = `T-${run}`;
const invites = { shared: `shared-${run}`, own: `own-${run}`, others: `others-${run}` };

Object.assign(process.env, {
  HUMAN_CHECK: "off",
  SESSION_SECRET: randomBytes(32).toString("hex"),
  FELLOWSHIP_REVIEWER_EMAILS: ` ${address("Reviewer")}, ${address("newcomer")} `,
});

const { createApp } = await import("./app");
const { getDb } = await import("./db");
const { hashPassword } = await import("./auth");
const { networkTasks, onboardingInvites, organizationMembers, organizations, users } = await import("@shared/schema");

const db = getDb()!;
let server: Server;
let base: string;
const ids: Record<string, string> = {};
const logged: string[] = [];
const realLog = console.log;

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

function register(email: string) {
  return call("POST", "/api/auth/register", "", {
    email, password, firstName: "New", lastName: "Person",
  });
}

before(async () => {
  console.log = (...args: unknown[]) => void logged.push(args.join(" "));
  const passwordHash = await hashPassword(password);
  const rows = await db.insert(users).values(
    ["member", "other", "admin", "reviewer", "coordinator"].map((name) => ({
      email: address(name),
      passwordHash,
      firstName: name,
      lastName: run,
      bio: story,
      profileMarkdown: story,
      relationshipMarkdown: story,
      skillMarkdown: story,
      phoneNumber: phone,
      role: name === "admin" ? "admin" : "member",
    })),
  ).returning({ id: users.id, firstName: users.firstName });
  for (const r of rows) ids[r.firstName] = r.id;
  await db.insert(organizations).values({ id: orgId, name: orgId });
  await db.insert(organizationMembers).values([
    { organizationId: orgId, userId: ids.member!, role: "member" },
    { organizationId: orgId, userId: ids.admin!, role: "member" },
    { organizationId: orgId, userId: ids.coordinator!, role: "coordinator" },
  ]);
  await db.insert(networkTasks).values({
    id: taskId, ownerUserId: ids.member!, title: "Task", description: "Task",
    history: [
      { kind: "handoff_email_sent", to: address("other") },
      { kind: "email_reply_received", from: address("other"), subject: "Re: Task" },
    ],
  });
  await db.insert(onboardingInvites).values([
    { token: invites.shared },
    { token: invites.own, creatorUserId: ids.member! },
    { token: invites.others, creatorUserId: ids.other! },
  ]);
  const app = await createApp();
  server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  console.log = realLog;
  server?.close();
  server?.closeAllConnections();
  await db.delete(onboardingInvites).where(inArray(onboardingInvites.token, Object.values(invites)));
  await db.delete(organizations).where(eq(organizations.id, orgId));
  await db.delete(users).where(inArray(users.id, Object.values(ids)));
  await (db.$client as unknown as { end(): Promise<void> }).end();
});

test("the member lists are for admins", async () => {
  const member = await signIn("member");
  const admin = await signIn("admin");
  for (const path of ["/api/users", "/api/profiles", `/api/profiles?q=${run}`]) {
    assert.equal((await call("GET", path)).status, 401, path);
    const denied = await call("GET", path, member);
    assert.equal(denied.status, 403, path);
    assert.ok(!denied.body.includes(address("other")), path);
    const allowed = await call("GET", path, admin);
    assert.equal(allowed.status, 200, path);
    assert.ok(allowed.body.includes(address("other")), path);
  }
});

test("the dashboard gives members names, and admins contact details", async () => {
  const forMember = JSON.parse((await call("GET", "/api/dashboard", await signIn("member"))).body);
  const seen = forMember.people.find((p: { id: string }) => p.id === ids.other);
  assert.deepEqual(seen, { id: ids.other, firstName: "other", lastName: run });
  assert.equal(forMember.profile.email, address("member"));
  assert.equal(forMember.profile.profileMarkdown, story);

  const forAdmin = JSON.parse((await call("GET", "/api/dashboard", await signIn("admin"))).body);
  const full = forAdmin.people.find((p: { id: string }) => p.id === ids.other);
  assert.deepEqual(full, {
    id: ids.other, firstName: "other", lastName: run, email: address("other"), bio: story,
  });
});

test("a task's history doesn't show anyone's address", async () => {
  const member = await signIn("member");
  const replies = [
    await call("GET", "/api/dashboard", member),
    await call("GET", "/api/tasks", member),
    await call("PUT", `/api/tasks/${taskId}`, member, { title: "New title" }),
  ];
  for (const r of replies) {
    assert.equal(r.status, 200);
    assert.ok(r.body.includes("email_reply_received"));
    assert.ok(!r.body.includes(address("other")));
  }
});

test("an address with extra access can't be claimed at sign-up", async () => {
  const taken = await register(address("other"));
  assert.equal(taken.status, 409);
  for (const email of [address("newcomer"), address("NEWCOMER"), "joshua.z.tan@gmail.com"]) {
    const r = await register(email);
    assert.equal(r.status, 409, email);
    assert.equal(r.body, taken.body, "the answer doesn't give the reserved address away");
    assert.equal(r.cookie, "", email);
  }
  const fine = await register(address("visitor"));
  assert.equal(fine.status, 201);
  ids.visitor = JSON.parse(fine.body).user.id;
  assert.equal((await call("GET", "/api/fellowship/people", fine.cookie)).status, 403);
});

test("reviewers and admins who already have an account keep their access", async () => {
  for (const name of ["reviewer", "admin"]) {
    const r = await call("GET", "/api/fellowship/people", await signIn(name));
    assert.equal(r.status, 200, name);
  }
  assert.equal((await call("GET", "/api/fellowship/people", await signIn("member"))).status, 403);
});

test("an organization's messages and agent settings need more than an invite", async () => {
  const expected = { member: 403, other: 403, coordinator: 200, admin: 200 };
  for (const [name, status] of Object.entries(expected)) {
    const cookie = await signIn(name);
    for (const path of ["network-events", "network-agent"]) {
      const r = await call("GET", `/api/org/${orgId}/${path}`, cookie);
      assert.equal(r.status, status, `${name} ${path}`);
    }
  }
  const put = await call("PUT", `/api/org/${orgId}/network-agent`, await signIn("member"), {
    runtimeKind: "x", baseUrl: "https://example.org",
  });
  assert.equal(put.status, 403);
});

test("the seeded accounts work locally and nowhere else", async () => {
  const email = "demo@scientific-revolution.test";
  const demoPassword = "Demo2026!SR";
  const local = await call("POST", "/api/auth/login", "", { email, password: demoPassword });
  assert.equal(local.status, 200, "run npm run db:seed first");
  const env = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  try {
    const live = await call("POST", "/api/auth/login", "", { email, password: demoPassword });
    assert.equal(live.status, 401);
    assert.equal((await call("GET", "/api/auth/me", local.cookie)).status, 401);
    assert.equal((await call("GET", "/api/admin/summary", local.cookie)).status, 401);
  } finally {
    if (env === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = env;
  }
});

test("request logs hold no personal details", async () => {
  const admin = await signIn("admin");
  for (const path of ["/api/users", "/api/profiles", "/api/dashboard", "/api/admin/summary"]) {
    assert.equal((await call("GET", path, admin)).status, 200, path);
  }
  await new Promise((resolve) => setTimeout(resolve, 50));
  const text = logged.join("\n");
  assert.ok(text.includes("GET /api/admin/summary 200"));
  for (const secret of [address("other"), story, phone]) assert.ok(!text.includes(secret));
});

test("shared invites are for admins to revoke, and your own are yours", async () => {
  const validity = async (token: string) =>
    JSON.parse((await call("GET", `/api/invites/${token}/validate`)).body).validity;
  const revoke = (token: string, cookie = "") => call("POST", `/api/invites/${token}/revoke`, cookie);
  const member = await signIn("member");
  const admin = await signIn("admin");

  assert.equal((await revoke(invites.shared)).status, 401);
  assert.equal((await revoke(invites.shared, member)).status, 404);
  assert.equal((await revoke(invites.others, member)).status, 404);
  assert.equal((await revoke(invites.others, admin)).status, 404);
  assert.equal(await validity(invites.shared), "valid");
  assert.equal(await validity(invites.others), "valid");

  assert.equal((await revoke(invites.own, member)).status, 200);
  assert.equal(await validity(invites.own), "revoked");
  assert.equal((await revoke(invites.shared, admin)).status, 200);
  assert.equal(await validity(invites.shared), "revoked");
});
