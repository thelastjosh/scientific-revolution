/** The pause after many sign-ins that didn't work. Needs a migrated, throwaway Postgres on this machine. */
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { randomBytes } from "node:crypto";
import { after, before, beforeEach, test } from "node:test";
import { inArray, like, sql } from "drizzle-orm";
import pg from "pg";

const host = new URL(process.env.POSTGRES_URL ?? "postgres://unset").hostname;
assert.ok(["localhost", "127.0.0.1"].includes(host), "Run this against a local database only.");
// As on the live site, so each request can say which address it comes from.
Object.assign(process.env, {
  HUMAN_CHECK: "off", SESSION_SECRET: randomBytes(32).toString("hex"), VERCEL: "1", VERCEL_ENV: "production",
});

const { createApp } = await import("./app");
const { hashPassword } = await import("./auth");
const { getDb } = await import("./db");
const { emailEvents, users } = await import("@shared/schema");
const { connectionOf, idOf, pausedMessage, TRIES_PER_CONNECTION, TRIES_PER_EMAIL } = await import("./sign-in-tries");
const { whatWentWrong } = await import("../client/src/lib/form-errors");

const run = randomBytes(4).toString("hex");
const password = randomBytes(12).toString("hex");
const address = (name: string) => `${name}-${run}@example.org`;
const HOME = "192.0.2.1";
const LIBRARY = "198.51.100.7";
/** Only the counts from this file, because others run beside it. */
const ours = inArray(emailEvents.id, [HOME, LIBRARY, "127.0.0.1"].flatMap((from) => [
  idOf("connection", from),
  ...["ada", "grace", "nobody"].map((name) => idOf("email", address(name), from)),
]));

const db = getDb()!;
let server: Server;
let base = "";

async function signIn(name: string, pass: string, from = HOME, headers: Record<string, string> = {}) {
  const r = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-vercel-forwarded-for": from, ...headers },
    body: JSON.stringify({ email: address(name), password: pass }),
  });
  return { status: r.status, body: await r.text(), retryAfter: r.headers.get("retry-after") };
}

async function miss(name: string, times: number, from = HOME) {
  for (let i = 0; i < times; i++) assert.equal((await signIn(name, "wrong", from)).status, 401);
}

const counts = async () =>
  (await db.select().from(emailEvents).where(ours)).map((row) => (row.payload as { n: number }).n).sort((a, b) => a - b);

const later = (minutes: number) =>
  db.update(emailEvents).set({ createdAt: sql`${emailEvents.createdAt} - ${minutes} * interval '1 minute'` }).where(ours);

before(async () => {
  const app = await createApp();
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", resolve);
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const passwordHash = await hashPassword(password);
  await db.insert(users).values(
    ["ada", "grace"].map((name) => ({ email: address(name), passwordHash, firstName: name, lastName: "Test" })),
  );
});

beforeEach(() => db.delete(emailEvents).where(ours));

after(async () => {
  await db.delete(emailEvents).where(ours);
  await db.delete(users).where(like(users.email, `%-${run}@example.org`));
  await new Promise((resolve) => server.close(resolve));
});

test("a few typing mistakes change nothing, and signing in clears them", async () => {
  for (let round = 0; round < 2; round++) {
    await miss("ada", TRIES_PER_EMAIL - 1);
    assert.equal((await signIn("ada", password)).status, 200);
  }
  assert.deepEqual(await counts(), [2 * (TRIES_PER_EMAIL - 1)], "only the connection's count is left");
});

test("after many, there's a pause that says when to try again, and then it's over", async () => {
  await miss("ada", TRIES_PER_EMAIL);
  await later(3);
  const paused = await signIn("ada", password);
  assert.equal(paused.status, 429);
  const { message } = JSON.parse(paused.body);
  assert.equal(message, pausedMessage(12 * 60));
  assert.equal(whatWentWrong(429, { message }, "otherwise"), message, "the forms show it as it is");
  assert.ok(Number(paused.retryAfter) > 11 * 60 && Number(paused.retryAfter) <= 12 * 60);

  assert.equal((await signIn("ada", password)).status, 429);
  assert.deepEqual(await counts(), [TRIES_PER_EMAIL, TRIES_PER_EMAIL], "asking again doesn't make it longer");
  await later(12.1);
  assert.equal((await signIn("ada", password)).status, 200);
});

test("a pause stays with one email on one connection", async () => {
  await miss("ada", TRIES_PER_EMAIL);
  assert.equal((await signIn("ada", password)).status, 429);
  assert.equal((await signIn("ada", password, LIBRARY)).status, 200, "the same person elsewhere");
  assert.equal((await signIn("grace", password)).status, 200, "someone else on the same connection");
  const claims = { "x-forwarded-for": LIBRARY, "x-real-ip": LIBRARY, forwarded: `for=${LIBRARY}` };
  assert.equal((await signIn("ada", password, HOME, claims)).status, 429, "other headers don't count");
});

test("the answers are the same for every email", async () => {
  const [known, unknown] = [[], []] as Awaited<ReturnType<typeof signIn>>[][];
  for (let i = 0; i <= TRIES_PER_EMAIL; i++) {
    known.push(await signIn("ada", "wrong"));
    unknown.push(await signIn("nobody", "wrong"));
  }
  const said = (answers: typeof known) => answers.map(({ status, body }) => [status, body]);
  assert.deepEqual(said(known), said(unknown));
  assert.equal(known.at(-1)!.status, 429);
});

test("tries at the same moment are each counted", async () => {
  const all = await Promise.all(Array.from({ length: 40 }, () => signIn("ada", "wrong")));
  assert.equal(all.filter((r) => r.status === 401).length, TRIES_PER_EMAIL);
  assert.equal(all.filter((r) => r.status === 429).length, 40 - TRIES_PER_EMAIL);
  assert.equal((await counts())[0], TRIES_PER_EMAIL, "one person's burst isn't held against their connection");
});

test("a connection has room for many people, but not without end", async () => {
  await miss("ada", 1);
  await db.update(emailEvents).set({ payload: { n: TRIES_PER_CONNECTION - 1 } }).where(ours);
  // Both of Ada's counts were just set, so this is someone new.
  await miss("nobody", 1);
  const before = await counts();
  assert.equal((await signIn("grace", password)).status, 429);
  assert.deepEqual(await counts(), before, "nothing new is kept during a pause");
  assert.equal((await signIn("grace", password, LIBRARY)).status, 200);
});

test("no email, address or password is kept, and old counts go", async (t) => {
  await miss("ada", 1);
  const kept = JSON.stringify(await db.select().from(emailEvents).where(ours));
  for (const secret of [address("ada"), "ada", HOME, "wrong"]) assert.ok(!kept.includes(secret), secret);
  await later(16);
  const now = Date.now();
  t.mock.method(Date, "now", () => now + 16 * 60_000);
  await miss("nobody", 1, LIBRARY);
  assert.deepEqual(await counts(), [1, 1]);
});

test("signing in works when we can't count, and on a preview", async (t) => {
  const log = t.mock.method(console, "error", () => {});
  const query = pg.Pool.prototype.query as (...args: unknown[]) => unknown;
  const broken = t.mock.method(pg.Pool.prototype, "query", function (this: unknown, ...args: unknown[]) {
    if (JSON.stringify(args[0]).includes("email_events")) throw new Error(`No room for ${address("ada")}`);
    return query.apply(this, args);
  });
  assert.equal((await signIn("ada", password)).status, 200);
  assert.equal((await signIn("ada", "wrong")).status, 401);
  broken.mock.restore();
  assert.match(String(log.mock.calls[0]!.arguments), /count-sign-in-tries/);
  assert.ok(!String(log.mock.calls.map((c) => c.arguments)).includes(run));

  process.env.VERCEL_ENV = "preview";
  try {
    await miss("ada", 1);
    assert.equal((await signIn("ada", password)).status, 200);
  } finally {
    process.env.VERCEL_ENV = "production";
  }
  assert.deepEqual(await counts(), []);
});

test("when we can't tell visitors apart, nobody waits for someone else, and the log says so once", async (t) => {
  const log = t.mock.method(console, "error", () => {});
  const { NODE_ENV } = process.env;
  delete process.env.VERCEL;
  process.env.NODE_ENV = "production";
  try {
    // Whatever address a request claims.
    await miss("ada", TRIES_PER_EMAIL + 1);
    await miss("ada", 1, LIBRARY);
    assert.equal((await signIn("ada", password)).status, 200);
    assert.deepEqual(await counts(), []);
    assert.equal(log.mock.callCount(), 1);
    const line = String(log.mock.calls[0]!.arguments);
    assert.match(line, /aren't counted/);
    for (const secret of [run, HOME, "127.0.0.1"]) assert.ok(!line.includes(secret), secret);

    // On our own machines the connection itself tells us.
    process.env.NODE_ENV = "test";
    await miss("ada", TRIES_PER_EMAIL);
    assert.equal((await signIn("ada", password, LIBRARY)).status, 429);
  } finally {
    process.env.VERCEL = "1";
    if (NODE_ENV === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = NODE_ENV;
  }
});

test("addresses of one connection count as one", () => {
  for (const [given, connection] of [
    ["192.0.2.1", "192.0.2.1"],
    ["::ffff:192.0.2.1", "192.0.2.1"],
    ["2001:db8:1:2:3:4:5:6", "2001:db8:1"],
    ["2001:0DB8:0001:ffff::1", "2001:db8:1"],
    ["2001:db8::1", "2001:db8:0"],
    ["2001::2:3:4:5:6:7", "2001:0:2"],
    ["::1", "0:0:0"],
    ["fe80::1%eth0", "fe80:0:0"],
    ["something:else", "something:else"],
  ]) {
    assert.equal(connectionOf(given!), connection, given);
  }
});

test("the wait reads well", () => {
  assert.match(pausedMessage(1), /in a minute\.$/);
  assert.match(pausedMessage(61), /in 2 minutes\.$/);
});
