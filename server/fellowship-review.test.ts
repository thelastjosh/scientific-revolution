/** Who can read the fellowship list. Needs a migrated, throwaway Postgres on this machine. */
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { eq, inArray, like } from "drizzle-orm";

const host = new URL(process.env.POSTGRES_URL ?? "postgres://unset").hostname;
assert.ok(["localhost", "127.0.0.1"].includes(host), "Run this against a local database only.");

const run = randomBytes(4).toString("hex");
const address = (name: string) => `${name}-fellowship-${run}@example.org`;
const password = randomBytes(12).toString("hex");
const lastName = `Example${run}`;
const bio = (name: string) => `Made-up bio of ${name} ${run}`;
const story = (name: string) => `Made-up story of ${name} ${run}`;
const otherInvite = `other-invite-${run}`;

const reviewers = ` ${address("Reviewer")}, ${address("promised")} `;
Object.assign(process.env, {
  HUMAN_CHECK: "off",
  SESSION_SECRET: randomBytes(32).toString("hex"),
  FELLOWSHIP_REVIEWER_EMAILS: reviewers,
});

const { createApp } = await import("./app");
const { getDb } = await import("./db");
const { hashPassword } = await import("./auth");
const { FELLOWSHIP_INVITE } = await import("@shared/fellowship-pilot");
const { inviteRedemptions, onboardingInvites, users } = await import("@shared/schema");

const db = getDb()!;
const theInvite = eq(onboardingInvites.token, FELLOWSHIP_INVITE.token);
let inviteBefore: typeof onboardingInvites.$inferSelect | undefined;
let server: Server;
let base: string;
/** Every GET route the app answers, e.g. "/api/tasks/:id/matchmaking". */
let getRoutes: string[] = [];
const ids: Record<string, string> = {};
const cookies: Record<string, string> = { "signed out": "" };
const logged: string[] = [];
const realConsole = { log: console.log, warn: console.warn, error: console.error };

async function call(path: string, cookie = "", body?: unknown, method = body ? "POST" : "GET") {
  const r = await fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", cookie },
    body: body ? JSON.stringify(body) : undefined,
  });
  return {
    status: r.status,
    body: await r.text(),
    cookie: (r.headers.get("set-cookie") ?? "").split(";")[0]!,
  };
}

function register(name: string, extra: Record<string, unknown> = {}) {
  return call("/api/auth/register", "", {
    email: address(name), password, firstName: name, lastName, ...extra,
  });
}

/** Signs someone up the way the site does, through an invite link if there is one. */
async function join(name: string, inviteToken?: string) {
  const r = await register(name, { inviteToken });
  assert.equal(r.status, 201, name);
  ids[name] = JSON.parse(r.body).user.id;
  cookies[name] = r.cookie;
  await db.update(users).set({ bio: bio(name), profileMarkdown: story(name) }).where(eq(users.id, ids[name]!));
}

type Listed = { userId: string; name: string; email: string; bio: string; profileExcerpt: string; introducedByAgent: boolean };

async function readList(name: string): Promise<Listed[]> {
  const r = await call("/api/fellowship/people", cookies[name]);
  assert.equal(r.status, 200, name);
  return JSON.parse(r.body).people;
}

/** What only the applicant, reviewers and admins may see. Members can see names. */
const details = [address("applicant"), bio("applicant"), story("applicant")];

/** For answers and logs that should say nothing at all about who applied. */
function assertNoApplicant(text: string, where: string) {
  for (const secret of [...details, ids.applicant!, lastName]) {
    assert.ok(!text.includes(secret), `${where} holds ${secret}`);
  }
}

before(async () => {
  for (const level of ["log", "warn", "error"] as const) {
    console[level] = (...args: unknown[]) => void logged.push(args.join(" "));
  }
  [inviteBefore] = await db.select().from(onboardingInvites).where(theInvite);

  const passwordHash = await hashPassword(password);
  const rows = await db.insert(users).values(
    ["reviewer", "admin"].map((name) => ({
      email: address(name), passwordHash, firstName: name, lastName: "Team",
      role: name === "admin" ? "admin" : "member",
    })),
  ).returning({ id: users.id, firstName: users.firstName });
  for (const r of rows) ids[r.firstName] = r.id;
  await db.insert(onboardingInvites).values({ token: otherInvite });

  const app = await createApp();
  const layers = app._router.stack as {
    route?: { path: string | string[]; methods: Record<string, boolean> };
  }[];
  getRoutes = layers.flatMap(({ route }) => (route?.methods.get ? route.path : []));
  server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  // Opening the fellowship page is what creates the shared invite.
  assert.equal(JSON.parse((await call("/api/fellowship/pilot")).body).inviteToken, FELLOWSHIP_INVITE.token);
  await join("applicant", FELLOWSHIP_INVITE.token);
  await join("neighbor", FELLOWSHIP_INVITE.token); // Someone else who applied.
  await join("member");
  await join("invited-elsewhere", otherInvite);
  for (const name of ["reviewer", "admin"]) {
    const r = await call("/api/auth/login", "", { email: address(name), password });
    assert.equal(r.status, 200, name);
    cookies[name] = r.cookie;
  }
});

after(async () => {
  Object.assign(console, realConsole);
  server?.close();
  server?.closeAllConnections();
  // Everything these people did here goes with them. The shared invite stays, because other tests use it at the same time.
  await db.delete(users).where(like(users.email, `%-fellowship-${run}@example.org`));
  await db.delete(onboardingInvites).where(eq(onboardingInvites.token, otherInvite));
  if (inviteBefore) {
    const { useCount, lastUsedAt } = inviteBefore;
    await db.update(onboardingInvites).set({ useCount, lastUsedAt }).where(theInvite);
  }
  await (db.$client as unknown as { end(): Promise<void> }).end();
});

test("reviewers and admins see who came through the fellowship link, and nobody else", async () => {
  for (const name of ["reviewer", "admin"]) {
    const people = await readList(name);
    const { joinedAt, ...seen } = people.find((p) => p.userId === ids.applicant) as Listed & { joinedAt: string };
    assert.deepEqual(seen, {
      userId: ids.applicant, name: `applicant ${lastName}`, email: address("applicant"),
      bio: bio("applicant"), profileExcerpt: story("applicant"), introducedByAgent: false,
    });
    assert.ok(Date.parse(joinedAt));
    const ours = people.filter((p) => Object.values(ids).includes(p.userId)).map((p) => p.userId);
    assert.deepEqual(ours.sort(), [ids.applicant, ids.neighbor].sort(), name);
  }
});

test("everyone else is refused, and the refusal says nothing about applicants", async () => {
  const expected = { "signed out": 401, member: 403, "invited-elsewhere": 403, neighbor: 403 };
  for (const [name, status] of Object.entries(expected)) {
    for (const path of ["", "/", "?format=csv", `?userId=${ids.applicant}`]) {
      const r = await call(`/api/fellowship/people${path}`, cookies[name]);
      assert.equal(r.status, status, `${name} ${path}`);
      assert.deepEqual(Object.keys(JSON.parse(r.body)), ["message"], `${name} ${path}`);
      assertNoApplicant(r.body, `${name} ${path}`);
    }
  }
});

// The CSV is made in the browser from the same list, so no other address should give it out.
test("no other address gives out an applicant's details", async () => {
  assert.ok(getRoutes.includes("/api/fellowship/people") && getRoutes.length > 10, "found the routes");
  const fillings = [ids.applicant!, FELLOWSHIP_INVITE.token, FELLOWSHIP_INVITE.organizationId];
  const paths = new Set(getRoutes.flatMap((route) =>
    fillings.map((value) => route.replace(/:\w+/g, value) + `?invite=${FELLOWSHIP_INVITE.token}&q=${run}`),
  ));
  const givesOut = async (name: string) => {
    const found: string[] = [];
    for (const path of paths) {
      const { body } = await call(path, cookies[name]);
      if (details.some((s) => body.includes(s))) found.push(path.split("?")[0]!);
    }
    return found;
  };
  assert.deepEqual(await givesOut("reviewer"), ["/api/fellowship/people"]);
  for (const name of ["signed out", "member", "neighbor"]) assert.deepEqual(await givesOut(name), [], name);
});

test("canReview matches who really gets in", async () => {
  const getsIn = async (name: string) => {
    const { canReview } = JSON.parse((await call("/api/fellowship/pilot", cookies[name])).body);
    const { status } = await call("/api/fellowship/people", cookies[name]);
    assert.equal(canReview, status === 200, name);
    return canReview;
  };
  for (const name of ["reviewer", "admin"]) assert.equal(await getsIn(name), true, name);
  for (const name of ["signed out", "member", "neighbor"]) {
    assert.equal(await getsIn(name), false, name);
  }
  // Taking someone off the list works at once, even while they're signed in.
  process.env.FELLOWSHIP_REVIEWER_EMAILS = "";
  try {
    assert.equal(await getsIn("reviewer"), false);
    assert.equal(await getsIn("admin"), true);
  } finally {
    process.env.FELLOWSHIP_REVIEWER_EMAILS = reviewers;
  }
});

// access.test.ts checks that the sign-up is refused. This checks that nothing is left behind.
test("signing up with a reviewer's address, without proving it, gets nothing", async () => {
  for (const name of ["promised", "reviewer"]) {
    const attempt = await register(name, {
      password: `not-${password}`, inviteToken: FELLOWSHIP_INVITE.token, role: "admin",
    });
    assert.equal(attempt.status, 409, name);
    assert.equal(attempt.cookie, "", name);
    assertNoApplicant(attempt.body, name);
    const signIn = await call("/api/auth/login", "", { email: address(name), password: `not-${password}` });
    assert.equal(signIn.status, 401, name);
    assert.equal(signIn.cookie, "", name);
  }
  assert.deepEqual(await db.select().from(users).where(eq(users.email, address("promised"))), []);
  assert.deepEqual(
    await db.select().from(inviteRedemptions)
      .where(inArray(inviteRedemptions.redeemerEmail, [address("promised"), address("reviewer")])),
    [],
  );
  // Nor does asking for a role, or naming a listed address, from an account of your own.
  await register("pretender", { role: "admin" });
  const pretender = await call("/api/auth/login", "", { email: address("pretender"), password });
  assert.equal(pretender.status, 200);
  const renamed = await call("/api/profile/me", pretender.cookie, {
    firstName: "Pretender", email: address("promised"), role: "admin",
  }, "PUT");
  assert.equal(renamed.status, 200);
  const refused = await call("/api/fellowship/people", pretender.cookie);
  assert.equal(refused.status, 403);
  assertNoApplicant(refused.body, "pretender");
});

test("request logs hold nothing about applicants after a reviewer reads the list", async () => {
  logged.length = 0;
  for (const name of ["reviewer", "admin"]) assert.ok((await readList(name)).length >= 2);
  await new Promise((resolve) => setTimeout(resolve, 50));
  const text = logged.join("\n");
  assert.equal(text.match(/GET \/api\/fellowship\/people 200/g)?.length, 2);
  assertNoApplicant(text, "the log");
});
