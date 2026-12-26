/** Invites and sign-up. Needs a migrated, seeded, throwaway Postgres on this machine. */
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { format } from "node:util";
import { eq, like, or, sql } from "drizzle-orm";
import type { InsertOnboardingInvite } from "@shared/schema";

const host = new URL(process.env.POSTGRES_URL ?? "postgres://unset").hostname;
assert.ok(["localhost", "127.0.0.1"].includes(host), "Run this against a local database only.");

const run = randomBytes(4).toString("hex");
const address = (name: string) => `${name}-${run}@example.org`;
const password = randomBytes(12).toString("hex");
const orgId = `org-${run}`;
const DAY = 24 * 60 * 60 * 1000;

Object.assign(process.env, {
  HUMAN_CHECK: "off",
  SESSION_SECRET: randomBytes(32).toString("hex"),
  ANTHROPIC_API_KEY: "stand-in-key",
});
// No mail leaves a test, whatever is set on this machine.
for (const key of ["EMAIL_PROVIDER", "RESEND_API_KEY", "AGENTMAIL_API_KEY"]) delete process.env[key];

const { createApp } = await import("./app");
const { getDb } = await import("./db");
const { hashPassword } = await import("./auth");
const {
  emailEvents, inviteRedemptions, onboardingContexts, onboardingInvites, organizationMembers,
  organizations, userEdges, users,
} = await import("@shared/schema");

const db = getDb()!;
let server: Server;
let base: string;
const ids: Record<string, string> = {};
const realLog = console.log;
const realFetch = globalThis.fetch;
/** What the interviewer was told before its last reply. */
let briefing = "";

type Reply = { status: number; body: any; cookie: string };

async function call(method: string, path: string, cookie = "", body?: unknown): Promise<Reply> {
  const r = await fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  return {
    status: r.status,
    body: await r.json(),
    cookie: (r.headers.get("set-cookie") ?? "").split(";")[0]!,
  };
}

function register(name: string, inviteToken?: string) {
  return call("POST", "/api/auth/register", "", {
    email: address(name), password, firstName: name, lastName: "Person", inviteToken,
  });
}

function signIn(name: string, inviteToken?: string, pass = password) {
  return call("POST", "/api/auth/login", "", { email: address(name), password: pass, inviteToken });
}

/** Adds an invite to the test organization and returns its token. */
async function invite(name: string, values: Partial<InsertOnboardingInvite> = {}): Promise<string> {
  const token = `${name}-${run}`;
  await db.insert(onboardingInvites).values({
    token, creatorUserId: ids.inviter, organizationId: orgId, ...values,
  });
  return token;
}

async function useCount(token: string): Promise<number | undefined> {
  const [row] = await db.select().from(onboardingInvites).where(eq(onboardingInvites.token, token));
  return row?.useCount;
}

/** Everything an invite leaves behind for a person. */
async function traces(userId: string) {
  const [redemptions, memberships, edges, contexts] = await Promise.all([
    db.select().from(inviteRedemptions).where(eq(inviteRedemptions.redeemerUserId, userId)),
    db.select().from(organizationMembers).where(eq(organizationMembers.userId, userId)),
    db.select().from(userEdges).where(eq(userEdges.targetUserId, userId)),
    db.select().from(onboardingContexts).where(eq(onboardingContexts.userId, userId)),
  ]);
  return {
    redemptions: redemptions.map((r) => r.inviteToken),
    memberships: memberships.map((m) => `${m.organizationId} ${m.role}`),
    edges: edges.map((e) => `${e.sourceUserId} ${e.kind} ${e.label}`),
    context: contexts[0] ?? null,
  };
}

const noTraces = { redemptions: [], memberships: [], edges: [], context: null };

/** The person has a plain account, and can sign in to it. */
async function assertAccount(name: string, reply: Reply) {
  assert.equal(reply.status, 201, name);
  assert.equal(reply.body.user.email, address(name));
  assert.equal(reply.body.user.role, "member");
  assert.ok(!("passwordHash" in reply.body.user));
  for (const cookie of [reply.cookie, (await signIn(name)).cookie]) {
    const me = await call("GET", "/api/auth/me", cookie);
    assert.equal(me.status, 200, name);
    assert.equal(me.body.user.id, reply.body.user.id);
  }
}

/** One invite for each way it can stop working. */
async function unusableInvites(prefix: string) {
  return [
    {
      validity: "expired_time", count: 0,
      token: await invite(`${prefix}-expired`, { expiresAt: new Date(Date.now() - DAY) }),
    },
    {
      validity: "exhausted_uses", count: 2,
      token: await invite(`${prefix}-used-up`, { maxUses: 2, useCount: 2 }),
    },
    {
      validity: "revoked", count: 0,
      token: await invite(`${prefix}-revoked`, { revokedAt: new Date() }),
    },
    { validity: "not_found", count: undefined, token: `${prefix}-unknown-${run}` },
  ];
}

function applyInvite(cookie: string, inviteToken: string) {
  return call("POST", "/api/onboarding/invite/apply", cookie, { inviteToken });
}

/** Holds the invite until every request has read it and is waiting to use it. */
async function atOnce(token: string, requests: Array<() => Promise<Reply>>): Promise<Reply[]> {
  let replies: Array<Promise<Reply>> = [];
  await db.transaction(async (tx) => {
    await tx.select().from(onboardingInvites).where(eq(onboardingInvites.token, token)).for("update");
    replies = requests.map((send) => send());
    for (let tries = 0; ; tries++) {
      const { rows } = await db.execute<{ waiting: number }>(sql`
        select count(*)::int as waiting from pg_stat_activity
        where datname = current_database() and wait_event_type = 'Lock'`);
      if (rows[0]!.waiting >= requests.length) return;
      assert.ok(tries < 500, "the requests never met");
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  });
  return Promise.all(replies);
}

/** Makes the last step of applying this invite fail while `run` runs, and returns what was logged. */
async function whileFailing(token: string, run: () => Promise<void>): Promise<string> {
  const name = sql.identifier(`fails-${token}`);
  const lines: string[] = [];
  const realError = console.error;
  console.error = (...args) => void lines.push(format(...args));
  // The token is ours, and this statement takes no parameters.
  await db.execute(sql`alter table onboarding_contexts add constraint ${name}
    check (invite_token <> ${sql.raw(`'${token}'`)}) not valid`);
  try {
    await run();
  } finally {
    await db.execute(sql`alter table onboarding_contexts drop constraint ${name}`);
    console.error = realError;
  }
  return lines.join("\n");
}

before(async () => {
  console.log = () => {};
  globalThis.fetch = async (input, init) => {
    if (String(input).startsWith("https://api.anthropic.com/")) {
      briefing = JSON.parse(String(init?.body)).system;
      return Response.json({
        id: "msg", type: "message", role: "assistant", model: "stand-in", stop_reason: "end_turn", stop_sequence: null,
        content: [{ type: "text", text: "Tell me more." }], usage: { input_tokens: 1, output_tokens: 1 },
      });
    }
    assert.ok(String(input).startsWith(`${base}/`), "Tests only talk to this machine.");
    return realFetch(input, init);
  };
  const passwordHash = await hashPassword(password);
  const rows = await db.insert(users).values(
    ["inviter", "admin", "regular", "coordinator", "returning"].map((name) => ({
      email: address(name),
      passwordHash,
      firstName: name,
      lastName: "Person",
      role: name === "admin" ? "admin" : "member",
    })),
  ).returning({ id: users.id, firstName: users.firstName });
  for (const r of rows) ids[r.firstName] = r.id;
  await db.insert(organizations).values({ id: orgId, name: orgId });
  await db.insert(organizationMembers).values([
    { organizationId: orgId, userId: ids.inviter!, role: "coordinator" },
    { organizationId: orgId, userId: ids.coordinator!, role: "coordinator" },
  ]);
  const app = await createApp();
  server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  console.log = realLog;
  globalThis.fetch = realFetch;
  server?.close();
  server?.closeAllConnections();
  const ours = `%-${run}@example.org`;
  await db.delete(emailEvents).where(like(emailEvents.recipient, ours));
  await db.delete(onboardingInvites).where(
    or(eq(onboardingInvites.organizationId, orgId), like(onboardingInvites.token, `%-${run}`)),
  );
  await db.delete(organizations).where(eq(organizations.id, orgId));
  await db.delete(users).where(like(users.email, ours));
  await (db.$client as unknown as { end(): Promise<void> }).end();
});

test("an invite link says whether it still works", async () => {
  const links = [
    ...(await unusableInvites("link")),
    { validity: "valid", token: await invite("link-shared", { useCount: 500 }) },
    {
      validity: "valid",
      token: await invite("link-last-use", {
        maxUses: 2, useCount: 1, expiresAt: new Date(Date.now() + DAY), firstName: "Newcomer",
      }),
    },
  ];
  for (const { token, validity } of links) {
    const check = await call("GET", `/api/invites/${token}/validate`);
    assert.deepEqual(check.body, { validity }, token);
    // The conversation opens whatever state the invite is in.
    const page = await call("GET", `/api/onboarding/bootstrap?invite=${token}`);
    assert.equal(page.status, 200, token);
    assert.equal(page.body.inviteValidity, validity, token);
    assert.ok(page.body.openingMessage, token);
    assert.equal(page.body.inviteProfile?.token, validity === "valid" ? token : undefined, token);
  }
  const named = await call("GET", `/api/onboarding/bootstrap?invite=link-last-use-${run}`);
  assert.equal(named.body.inviteFirstName, "Newcomer");
  assert.equal((await call("GET", "/api/onboarding/bootstrap")).body.inviteValidity, "not_found");
});

test("signing up without an invite makes an account and nothing else", async () => {
  const r = await register("uninvited");
  await assertAccount("uninvited", r);
  assert.deepEqual(await traces(r.body.user.id), noTraces);
});

test("signing up with an invite brings its context along", async () => {
  const token = await invite("welcome", {
    maxUses: 1,
    expiresAt: new Date(Date.now() + DAY),
    email: address("invited"),
    inviterRelationshipLabel: "Colleague",
    inviterContextSummary: "Knows the local archives.",
  });
  const r = await register("invited", token);
  await assertAccount("invited", r);

  const { context, ...rest } = await traces(r.body.user.id);
  assert.deepEqual(rest, {
    redemptions: [token],
    memberships: [`${orgId} member`],
    edges: [`${ids.inviter} invite Colleague`],
  });
  assert.equal(context?.persona, "invite_link");
  assert.equal(context?.inviteToken, token);
  assert.equal(context?.inviteEmail, address("invited"));
  assert.equal(context?.onboardingStep, "authenticated_register");
  assert.equal(context?.summary, "Knows the local archives.");

  const [redemption] = await db.select().from(inviteRedemptions)
    .where(eq(inviteRedemptions.inviteToken, token));
  assert.equal(redemption?.redeemerEmail, address("invited"));
  const [used] = await db.select().from(onboardingInvites)
    .where(eq(onboardingInvites.token, token));
  assert.equal(used?.useCount, 1);
  assert.ok(used?.lastUsedAt);

  // It was for one person. The next one still gets an account.
  assert.deepEqual((await call("GET", `/api/invites/${token}/validate`)).body, {
    validity: "exhausted_uses",
  });
  const late = await register("late", token);
  await assertAccount("late", late);
  assert.deepEqual(await traces(late.body.user.id), noTraces);
  assert.equal(await useCount(token), 1);
});

test("an invite that no longer works still leaves the person with an account", async () => {
  for (const { token, validity, count } of await unusableInvites("signup")) {
    const name = `new-${validity}`;
    const r = await register(name, token);
    await assertAccount(name, r);
    assert.deepEqual(await traces(r.body.user.id), noTraces, validity);
    assert.equal(await useCount(token), count, validity);
  }
});

test("an invite remembers who came in through it, and tells only them", async () => {
  const token = await invite("remembered", { maxUses: 1 });
  const used = async (cookie: string, of = token) => {
    const r = await call("GET", `/api/invites/${of}/used`, cookie);
    assert.equal(r.status, 200);
    return r.body;
  };
  const { cookie } = await register("remembered", token);
  const other = await register("other", token);
  // It says so however the invite stopped working.
  for (const change of [{}, { expiresAt: new Date(Date.now() - DAY) }, { revokedAt: new Date() }]) {
    if (Object.keys(change).length) {
      await db.update(onboardingInvites).set(change).where(eq(onboardingInvites.token, token));
    }
    assert.deepEqual(await used(cookie), { used: true });
    assert.deepEqual(await used(other.cookie), { used: false });
  }
  assert.deepEqual(await used(cookie, `no-such-invite-${run}`), { used: false });
  assert.deepEqual(await used(cookie, "x".repeat(200)), { used: false });
  const signedOut = await call("GET", `/api/invites/${token}/used`);
  assert.equal(signedOut.status, 401);
  assert.deepEqual(signedOut.body, { message: "Sign in required" });
});

test("the page and the interviewer get what they need of an invite", async () => {
  const shown = {
    firstName: "Robin", email: address("robin"), description: "Met at the archive.", researchSummary: "Reads old maps.",
  };
  const token = await invite("page", {
    ...shown, maxUses: 1, inviterRelationshipLabel: "Colleague", inviterContextSummary: "Knows the local archives.",
  });
  const whole = { inviteFirstName: "Robin", inviteProfile: { token, ...shown, whoWillRead: null } };
  const nothing = { inviteFirstName: null, inviteProfile: null };
  const page = async (cookie?: string) => {
    const { status, body } = await call("GET", `/api/onboarding/bootstrap?invite=${token}`, cookie);
    assert.equal(status, 200);
    const { openingMessage, inviteValidity, ...rest } = body;
    assert.ok(openingMessage && inviteValidity);
    return rest;
  };
  const interviewer = async (cookie?: string) => {
    briefing = "";
    const r = await call("POST", "/api/onboarding/chat", cookie, {
      inviteToken: token, messages: [{ role: "user", content: "Hello, I like maps." }],
    });
    assert.deepEqual([r.status, r.body], [200, { message: "Tell me more." }]);
    assert.ok(briefing);
    assert.ok(!briefing.includes(shown.email), "the address is for the sign-up form only");
    return [shown.firstName, shown.description, shown.researchSummary].filter((words) => briefing.includes(words)).length;
  };

  assert.deepEqual(await page(), whole);
  assert.equal(await interviewer(), 3);

  const { cookie } = await register("robin", token);
  const other = await register("not-robin", token);
  for (const change of [
    {}, // Used up.
    { maxUses: null, expiresAt: new Date(Date.now() - DAY) },
    { expiresAt: null, revokedAt: new Date() },
  ]) {
    if (Object.keys(change).length) {
      await db.update(onboardingInvites).set(change).where(eq(onboardingInvites.token, token));
    }
    assert.deepEqual(await page(cookie), whole);
    assert.equal(await interviewer(cookie), 3);
    for (const someone of ["", other.cookie]) {
      assert.deepEqual(await page(someone), nothing);
      assert.equal(await interviewer(someone), 0);
    }
  }
});

test("a shared invite works for everyone who has the link", async () => {
  const token = await invite("shared", { maxUses: null });
  for (let i = 1; i <= 5; i++) {
    const r = await register(`guest${i}`, token);
    await assertAccount(`guest${i}`, r);
    const got = await traces(r.body.user.id);
    assert.deepEqual(got.redemptions, [token]);
    assert.deepEqual(got.memberships, [`${orgId} member`]);
    assert.equal(got.context?.inviteToken, token);
    assert.equal(await useCount(token), i);
  }
  assert.deepEqual((await call("GET", `/api/invites/${token}/validate`)).body, { validity: "valid" });
});

test("signing in with an invite adds it to the account you have", async () => {
  const token = await invite("sign-in", { description: "Met at the workshop." });
  const r = await signIn("regular", token);
  assert.equal(r.status, 200);
  const got = await traces(ids.regular!);
  assert.deepEqual(got.redemptions, [token]);
  assert.deepEqual(got.memberships, [`${orgId} member`]);
  assert.deepEqual(got.edges, [`${ids.inviter} invite null`]);
  assert.equal(got.context?.onboardingStep, "authenticated_login");
  assert.equal(got.context?.summary, "Met at the workshop.");
  assert.equal(await useCount(token), 1);

  // Using the link again is fine, and counts once.
  assert.equal((await signIn("regular", token)).status, 200);
  assert.deepEqual((await traces(ids.regular!)).redemptions, [token]);
  assert.equal(await useCount(token), 1);

  // A role someone already has stays as it is.
  assert.equal((await signIn("coordinator", token)).status, 200);
  assert.deepEqual((await traces(ids.coordinator!)).memberships, [`${orgId} coordinator`]);
  assert.equal(await useCount(token), 2);
});

test("an invite that no longer works doesn't get in the way of signing in", async () => {
  for (const { token, validity, count } of await unusableInvites("signin")) {
    const r = await signIn("returning", token);
    assert.equal(r.status, 200, validity);
    assert.equal((await call("GET", "/api/auth/me", r.cookie)).status, 200, validity);
    assert.deepEqual(await traces(ids.returning!), noTraces, validity);
    assert.equal(await useCount(token), count, validity);
  }
});

test("a sign-up or sign-in that fails doesn't use up the invite", async () => {
  const token = await invite("kept", { maxUses: 1 });
  assert.equal((await register("returning", token)).status, 409);
  assert.equal((await signIn("returning", token, "not the password")).status, 401);
  assert.deepEqual(await traces(ids.returning!), noTraces);
  assert.equal(await useCount(token), 0);
});

test("someone who is signed in can add an invite", async () => {
  const token = await invite("later", { maxUses: 1 });
  assert.equal(
    (await call("POST", "/api/onboarding/invite/apply", "", { inviteToken: token })).status, 401,
  );
  assert.equal(await useCount(token), 0);

  const { body: { user }, cookie } = await register("later");
  for (const { token: unusable, validity } of await unusableInvites("apply")) {
    const r = await call("POST", "/api/onboarding/invite/apply", cookie, { inviteToken: unusable });
    assert.deepEqual(r.body, { applied: false, validity });
  }
  assert.deepEqual(await traces(user.id), noTraces);

  const r = await call("POST", "/api/onboarding/invite/apply", cookie, { inviteToken: token });
  assert.deepEqual(r.body, { applied: true, validity: "valid" });
  const got = await traces(user.id);
  assert.deepEqual(got.redemptions, [token]);
  assert.deepEqual(got.memberships, [`${orgId} member`]);
  assert.equal(got.context?.onboardingStep, "invite_applied");
  assert.equal(await useCount(token), 1);
});

test("finishing the interview keeps the invite, and counts it once", async () => {
  const token = await invite("interview");
  const { body: { user }, cookie } = await register("finisher", token);
  const done = await call("POST", "/api/onboarding/graduate", cookie, {
    messages: [{ role: "assistant", content: "Hello" }, { role: "user", content: "Hi" }],
    inviteToken: token,
  });
  assert.equal(done.status, 200);
  assert.ok(done.body.workspaceSessionId);
  const got = await traces(user.id);
  assert.deepEqual(got.redemptions, [token]);
  assert.deepEqual(got.memberships, [`${orgId} member`]);
  assert.equal(got.context?.onboardingStep, "workspace_ready");
  assert.equal(await useCount(token), 1);
  const mail = await db.select().from(emailEvents)
    .where(eq(emailEvents.recipient, address("finisher")));
  assert.deepEqual(mail.map((m) => m.status), ["skipped"], "tests send no mail");

  // An invite that stopped working halfway doesn't stop the person.
  for (const { token: unusable, validity } of await unusableInvites("interview")) {
    const r = await call("POST", "/api/onboarding/graduate", cookie, { inviteToken: unusable });
    assert.equal(r.status, 200, validity);
    assert.deepEqual((await traces(user.id)).redemptions, [token], validity);
  }
});

test("an invite for one person sees them through to their workspace", async () => {
  const token = await invite("one-person", { maxUses: 1 });
  const { body: { user }, cookie } = await register("one-person", token);
  assert.equal((await traces(user.id)).context?.onboardingStep, "authenticated_register");

  const done = await call("POST", "/api/onboarding/graduate", cookie, { inviteToken: token });
  assert.equal(done.status, 200);
  const got = await traces(user.id);
  assert.equal(got.context?.onboardingStep, "workspace_ready");
  assert.deepEqual(got.redemptions, [token]);
  assert.equal(await useCount(token), 1);
});

test("a one-person invite waits for the account with its address", async () => {
  const token = await invite("waits", { maxUses: 1, email: address("awaited") });
  const other = await register("somebody", token);
  assert.match(other.body.inviteNotice, /another email address/);
  assert.deepEqual(await traces(other.body.user.id), noTraces);
  assert.equal(await useCount(token), 0);

  const { body: { user }, cookie } = await register("awaited", token);
  assert.equal((await call("POST", "/api/onboarding/graduate", cookie, { inviteToken: token })).status, 200);
  assert.equal((await traces(user.id)).context?.onboardingStep, "workspace_ready");
  assert.equal(await useCount(token), 1);
  assert.deepEqual((await applyInvite(other.cookie, token)).body, { applied: false, validity: "exhausted_uses" });
});

test("an invite you already used stays yours until it's withdrawn", async () => {
  const ways: Array<[string, Partial<InsertOnboardingInvite>]> = [
    ["exhausted_uses", { maxUses: 1 }],
    ["expired_time", { expiresAt: new Date(Date.now() - DAY) }],
    ["revoked", { revokedAt: new Date() }],
  ];
  for (const [validity, ending] of ways) {
    const token = await invite(`mine-${validity}`);
    const { body: { user }, cookie } = await register(`mine-${validity}`, token);
    const { cookie: stranger, body: { user: other } } = await register(`other-${validity}`);
    await db.update(onboardingInvites).set(ending).where(eq(onboardingInvites.token, token));
    const { context: before, ...given } = await traces(user.id);

    const mine = await applyInvite(cookie, token);
    const { context, ...kept } = await traces(user.id);
    assert.deepEqual(kept, given, validity);
    if (validity === "revoked") {
      assert.deepEqual(mine.body, { applied: false, validity });
      assert.deepEqual(context, before);
    } else {
      assert.equal(mine.body.applied, true, validity);
      assert.equal(context?.onboardingStep, "invite_applied", validity);
    }

    const theirs = await applyInvite(stranger, token);
    assert.deepEqual(theirs.body, { applied: false, validity });
    assert.deepEqual(await traces(other.id), noTraces, validity);
    assert.equal(await useCount(token), 1, validity);
  }
});

test("a used-up invite doesn't bring back someone who was removed", async () => {
  const token = await invite("removed", { maxUses: 1 });
  const { body: { user }, cookie } = await register("removed", token);
  await db.delete(organizationMembers).where(eq(organizationMembers.userId, user.id));
  assert.equal((await applyInvite(cookie, token)).body.applied, true);
  assert.deepEqual((await traces(user.id)).memberships, []);
});

test("two people at once can't both take the last use", async () => {
  const token = await invite("last-use", { maxUses: 1 });
  const people = [await register("quick"), await register("quicker")];
  const replies = await atOnce(token, people.map((p) => () => applyInvite(p.cookie, token)));
  assert.deepEqual(replies.map((r) => r.body.validity).sort(), ["exhausted_uses", "valid"]);
  for (const [i, { body: { user } }] of people.entries()) {
    const got = await traces(user.id);
    if (replies[i]!.body.applied) assert.deepEqual(got.redemptions, [token]);
    else assert.deepEqual(got, noTraces);
  }
  assert.equal(await useCount(token), 1);
});

test("two people using a shared invite at once both count", async () => {
  const token = await invite("shared-at-once");
  const people = [await register("both-one"), await register("both-two")];
  const replies = await atOnce(token, people.map((p) => () => applyInvite(p.cookie, token)));
  assert.deepEqual(replies.map((r) => r.body.applied), [true, true]);
  assert.equal(await useCount(token), 2);
});

test("the same person using an invite twice at once counts once", async () => {
  for (const maxUses of [1, 5]) {
    const token = await invite(`twice-${maxUses}`, { maxUses });
    const { body: { user }, cookie } = await register(`twice${maxUses}x`);
    const replies = await atOnce(token, [1, 2].map(() => () => applyInvite(cookie, token)));
    assert.deepEqual(replies.map((r) => r.body.applied), [true, true]);
    const got = await traces(user.id);
    assert.deepEqual(got.redemptions, [token]);
    assert.deepEqual(got.memberships, [`${orgId} member`]);
    assert.deepEqual(got.edges, [`${ids.inviter} invite null`]);
    assert.equal(await useCount(token), 1);
  }
});

test("an invite that fails halfway leaves the account, and can be used again", async () => {
  const token = await invite("halfway", { maxUses: 1 });
  let r!: Reply;
  const logged = await whileFailing(token, async () => {
    r = await register("halfway", token);
    await assertAccount("halfway", r);
    assert.deepEqual(await traces(r.body.user.id), noTraces);
    assert.equal(await useCount(token), 0);
    assert.equal((await signIn("halfway", token)).status, 200);
  });
  assert.match(logged, /register.*the invite wasn't applied.*23514/);
  assert.match(logged, /login.*the invite wasn't applied.*23514/);
  for (const personal of [address("halfway"), "example.org", r.body.user.id, token, "Person"]) {
    assert.ok(!logged.includes(personal), "the log says nothing about the person");
  }

  assert.equal((await signIn("halfway", token)).status, 200);
  const got = await traces(r.body.user.id);
  assert.deepEqual(got.redemptions, [token]);
  assert.deepEqual(got.memberships, [`${orgId} member`]);
  assert.equal(await useCount(token), 1);
});

test("a member can invite someone, see that they came, and close the invite", async () => {
  assert.equal((await call("POST", "/api/invites", "", {})).status, 401);
  const { cookie } = await signIn("inviter");
  const made = await call("POST", "/api/invites", cookie, {
    firstName: "Friend", email: address("friend"), organizationId: orgId, maxUses: 3,
  });
  assert.equal(made.status, 201);
  assert.equal(made.body.emailResult.sent, false, "tests send no mail");
  const { token } = made.body.invite;

  const friend = await register("friend", token);
  await assertAccount("friend", friend);
  assert.deepEqual((await traces(friend.body.user.id)).redemptions, [token]);

  const mine = async () => (await call("GET", "/api/invites/me", cookie)).body.invites
    .find((i: { token: string }) => i.token === token);
  const open = await mine();
  assert.equal(open.useCount, 1);
  assert.equal(open.validity, "valid");

  assert.equal((await call("POST", `/api/invites/${token}/revoke`, cookie)).status, 200);
  assert.equal((await mine()).validity, "revoked");
  const next = await register("after-closing", token);
  await assertAccount("after-closing", next);
  assert.deepEqual(await traces(next.body.user.id), noTraces);
});

test("someone who applies to the fellowship reaches its reviewers", async () => {
  // The app makes this invite itself, so it stays in the database after the test.
  const { inviteToken } = (await call("GET", "/api/fellowship/pilot")).body;
  assert.ok(inviteToken);
  const r = await register("applicant", inviteToken);
  await assertAccount("applicant", r);
  const got = await traces(r.body.user.id);
  assert.deepEqual(got.redemptions, [inviteToken]);
  assert.deepEqual(got.memberships, ["public-ai member"], "run npm run db:seed first");
  assert.equal(got.context?.inviteToken, inviteToken);

  const { cookie } = await signIn("admin");
  const { people } = (await call("GET", "/api/fellowship/people", cookie)).body;
  const applicant = people.find((p: { userId: string }) => p.userId === r.body.user.id);
  assert.equal(applicant?.email, address("applicant"));
});
