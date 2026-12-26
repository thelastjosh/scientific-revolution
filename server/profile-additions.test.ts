/** A link or a CV never costs anyone what they wrote. Needs a migrated, throwaway Postgres on this machine. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, test } from "node:test";
import { eq } from "drizzle-orm";

const host = new URL(process.env.POSTGRES_URL ?? "postgres://unset").hostname;
assert.ok(["localhost", "127.0.0.1"].includes(host), "Run this against a local database only.");
Object.assign(process.env, { HUMAN_CHECK: "off", SESSION_SECRET: randomBytes(32).toString("hex") });

const { createApp } = await import("./app");
const { getDb } = await import("./db");
const { hashPassword } = await import("./auth");
const { users } = await import("@shared/schema");
const { addToProfile, cvAddition, linkAddition, mergeAddition, withAddition } = await import(
  "../client/src/features/onboarding/profile-additions"
);

const db = getDb()!;
const email = `member-${randomBytes(4).toString("hex")}@example.org`;
const password = randomBytes(12).toString("hex");
const realFetch = globalThis.fetch;
const realLog = console.log;
let server: Server;
let userId: string;
/** Runs before each request the page makes. Returns an answer to give instead of the server's. */
let intercept: (method: string) => Promise<Response | void> | Response | void;
let writes = 0;

const own = {
  bio: "My bio",
  profileMarkdown: "# Mine, written by hand  \n",
  relationshipMarkdown: "- My people",
  skillMarkdown: "- My skills",
};
const page = (url: string, summary = `About ${url}`) =>
  linkAddition({ displayName: "Ana", title: null, summary, sourceUrl: url, fromSearch: false }, null);
const site = page("https://ana.example.org/");
const siteText = "## Link-Derived Profile\nSource: https://ana.example.org/\n\nAbout https://ana.example.org/";
const cv = cvAddition("cv.pdf", "Ten years of translation", null);
const cvText = "## CV Import\nSource file: cv.pdf\n\nTen years of translation";

async function write(values: Partial<Record<keyof typeof own, string | null>>) {
  await db.update(users).set(values).where(eq(users.id, userId));
}

async function saved() {
  const [row] = await db.select().from(users).where(eq(users.id, userId));
  const { bio, profileMarkdown, relationshipMarkdown, skillMarkdown } = row!;
  return { bio, profileMarkdown, relationshipMarkdown, skillMarkdown };
}

before(async () => {
  console.log = () => {};
  const [row] = await db
    .insert(users)
    .values({ email, passwordHash: await hashPassword(password), firstName: "Ana", lastName: "Example" })
    .returning();
  userId = row!.id;
  server = (await createApp()).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const login = await realFetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
  // As the browser does it: the site's own address, with the session cookie.
  globalThis.fetch = async (path, init) => {
    const method = init?.method ?? "GET";
    const instead = await intercept(method);
    if (instead) return instead;
    if (method === "PUT") writes += 1;
    return realFetch(base + String(path), { ...init, headers: { ...init?.headers, cookie } });
  };
});

beforeEach(async () => {
  intercept = () => {};
  writes = 0;
  await write(own);
});

after(async () => {
  globalThis.fetch = realFetch;
  console.log = realLog;
  server?.close();
  await db.delete(users).where(eq(users.id, userId));
  await db.$client.end();
});

test("a link and a CV go below what they wrote, and nothing else changes", async () => {
  assert.equal(await addToProfile(site, userId), "added");
  assert.equal(await addToProfile(cv, userId), "added");
  assert.deepEqual(await saved(), {
    ...own,
    profileMarkdown: `${own.profileMarkdown}\n\n${siteText}\n\n${cvText}`,
  });
});

test("the same link or CV again isn't added twice, even when it reads a little differently", async () => {
  await addToProfile(site, userId);
  await addToProfile(cv, userId);
  const once = await saved();
  writes = 0;
  assert.equal(await addToProfile(page(site.source, "Another summary"), userId), "already there");
  assert.equal(await addToProfile(cvAddition("renamed.pdf", cv.summary, null), userId), "already there");
  assert.equal(writes, 0);
  assert.deepEqual(await saved(), once);
  assert.equal(await addToProfile(page("https://ana.example.org/work"), userId), "added");
});

test("several at the same moment are all kept", async () => {
  const pages = ["a", "b", "c", "d"].map((name) => page(`https://${name}.example.org/`));
  await Promise.all([...pages, cv].map((addition) => addToProfile(addition, userId)));
  const { profileMarkdown } = await saved();
  assert.ok(profileMarkdown!.startsWith(own.profileMarkdown));
  for (const { source } of [...pages, cv]) assert.ok(profileMarkdown!.includes(source), source);
});

test("works from the profile as it is now, not from an older copy", async () => {
  await addToProfile(site, userId);
  await write({ bio: "Newer bio", profileMarkdown: "Rewritten in another tab" });
  await addToProfile(cv, userId);
  assert.deepEqual(await saved(), {
    ...own,
    bio: "Newer bio",
    profileMarkdown: `Rewritten in another tab\n\n${cvText}`,
  });
});

test("if the profile can't be read, nothing is written", async () => {
  const answers: [string, () => Response][] = [
    ["an error", () => Response.json({ message: "Sorry" }, { status: 500 })],
    ["signed out", () => Response.json({}, { status: 401 })],
    ["not a profile", () => new Response("<html>")],
    ["a part is missing", () => Response.json({ user: { id: userId, firstName: "Ana", lastName: "Example" } })],
    ["someone else", () => Response.json({ user: { ...own, id: "bo", firstName: "Bo", lastName: "Example" } })],
    ["no connection", () => { throw new TypeError("Failed to fetch"); }],
  ];
  for (const [what, answer] of answers) {
    intercept = (method) => (method === "GET" ? answer() : undefined);
    await assert.rejects(addToProfile(site, userId), what);
  }
  assert.equal(writes, 0);
  assert.deepEqual(await saved(), own);
  intercept = () => {};
  await assert.rejects(addToProfile(site, "bo"), /Someone else is signed in/);
  assert.equal(writes, 0);
});

test("a failed save can be tried again, also when only the answer got lost", async () => {
  intercept = (method) => (method === "PUT" ? Response.json({}, { status: 503 }) : undefined);
  await assert.rejects(addToProfile(site, userId));
  assert.deepEqual(await saved(), own);
  intercept = () => {};
  assert.equal(await addToProfile(site, userId), "added");
  assert.equal(await addToProfile(site, userId), "already there");
});

test("a profile without room says so and stays whole", async () => {
  const full = { ...own, profileMarkdown: "x".repeat(49_990) };
  await write(full);
  await assert.rejects(addToProfile(cv, userId), /no room for your CV \(cv\.pdf\).*50,000 characters/);
  assert.equal(writes, 0);
  assert.deepEqual(await saved(), full);

  const room = 50_000 - `\n\n${cvText}`.length;
  await write({ profileMarkdown: "x".repeat(room) });
  assert.equal(await addToProfile(cv, userId), "added");
  assert.equal((await saved()).profileMarkdown!.length, 50_000);
});

test("an empty bio is filled, and a bio without a profile text is kept in both places", async () => {
  await write({ bio: null, profileMarkdown: null });
  await addToProfile(site, userId);
  assert.deepEqual(await saved(), { ...own, bio: site.summary, profileMarkdown: siteText });

  await write({ bio: "My bio", profileMarkdown: "" });
  await addToProfile(site, userId);
  assert.deepEqual(await saved(), {
    ...own,
    profileMarkdown: `# Profile: Ana Example\n\n## Summary\nMy bio\n\n${siteText}`,
  });
});

test("someone can still empty a field on purpose", async () => {
  const { saveProfileDraft } = await import("../client/src/lib/dashboard-api");
  await saveProfileDraft({ relationshipMarkdown: "" });
  assert.deepEqual(await saved(), { ...own, relationshipMarkdown: "" });
  await addToProfile(site, userId);
  assert.equal((await saved()).relationshipMarkdown, "");
  await saveProfileDraft({ bio: "", profileMarkdown: "" });
  assert.deepEqual(await saved(), { ...own, bio: "", profileMarkdown: "", relationshipMarkdown: "" });
});

test("text a database can't keep doesn't get in the way", async () => {
  const odd = cvAddition("odd.pdf", "Trans\0lation 🌍".slice(0, -1), null);
  assert.equal(await addToProfile(odd, userId), "added");
  assert.equal(await addToProfile(odd, userId), "already there");
});

test("while they wait, the newest copy of the same thing counts", () => {
  const newer = page(site.source, "Newer");
  assert.deepEqual(withAddition([site, cv], newer), [cv, newer]);
  assert.equal(mergeAddition({ id: "a", firstName: "A", lastName: "B", bio: null, profileMarkdown: siteText }, newer), null);
});
