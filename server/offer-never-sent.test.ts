/** What becomes of an offer when its email doesn't go out. Needs a migrated, throwaway Postgres on this machine. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, test } from "node:test";
import { eq, inArray, like } from "drizzle-orm";
import { whatWentWrong } from "../client/src/lib/form-errors";

const host = new URL(process.env.POSTGRES_URL ?? "postgres://unset").hostname;
assert.ok(["localhost", "127.0.0.1"].includes(host), "Run this against a local database only.");

const run = randomBytes(4).toString("hex");
const address = (name: string) => `unsent-${name}-${run}@example.org`;
const password = randomBytes(16).toString("hex");
// The matcher weighs everyone in the database by the words they share with a task. Only people in this run have these.
const words = ["kelp", "tides", "maps", "boats"].map((w) => w + run);

const mailSettings = ["MATCHMAKER_SKIP_EMAIL", "EMAIL_PROVIDER", "RESEND_API_KEY", "AGENTMAIL_API_KEY", "AGENTMAIL_INBOX_ID"];
for (const name of ["NODE_ENV", "MATCHMAKER_MODULE_ID", "MATCHMAKER_RERUN_ON_DECLINE"]) delete process.env[name];
Object.assign(process.env, {
  HUMAN_CHECK: "off",
  VERCEL: "0",
  APP_BASE_URL: "https://example.org",
  SESSION_SECRET: randomBytes(32).toString("hex"),
});
// Not real keys. Every request stops below, so emails are kept instead of sent.
const services = {
  resend: { EMAIL_PROVIDER: "resend", RESEND_API_KEY: "re_not_a_key" },
  agentmail: { EMAIL_PROVIDER: "agentmail", AGENTMAIL_API_KEY: "not_a_key", AGENTMAIL_INBOX_ID: "inbox@example.org" },
};
function useMail(settings: Record<string, string>) {
  for (const name of mailSettings) delete process.env[name];
  Object.assign(process.env, settings);
}

const { createApp } = await import("./app");
const { getDb } = await import("./db");
const { hashPassword } = await import("./auth");
const { countMatchmaking, loadRunsWithOffers } = await import("./matchmaking/metrics-service");
const {
  communicationEvents, emailEvents, matchmakingProposals, matchmakingRuns, networkTasks, organizations, users,
} = await import("@shared/schema");

const db = getDb()!;
const orgId = `unsent-${run}`;
const ids: Record<string, string> = {};
const mails: { to: string; token: string }[] = [];
/** What the mail service does with an email. A status is its answer. */
type Answer = number | { status: number; name: string } | "takes it" | "connection lost";
let answer: (to: string) => Answer | Promise<Answer>;
const refuses = (...names: string[]) => (to: string) => names.some((n) => to === address(n)) ? 422 : "takes it";
const realFetch = globalThis.fetch;
// After a lost connection, AgentMail's client leaves a one-minute timer behind. The tests needn't wait for it.
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = ((fn: () => void, ms?: number, ...rest: unknown[]) => {
  const timer = realSetTimeout(fn, ms, ...rest);
  return ms === 60_000 ? timer.unref() : timer;
}) as typeof setTimeout;
let server: Server;
let base: string;
let cookie = "";

before(async () => {
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return realFetch(input, init);
    assert.ok(["api.resend.com", "api.agentmail.to"].includes(url.hostname), url.hostname);
    const mail = JSON.parse(String(init?.body));
    const to = [mail.to].flat()[0];
    mails.push({ to, token: /offer\/([0-9a-f]{64})/.exec(mail.html)![1]! });
    const said = await answer(to);
    if (said === "connection lost") throw new TypeError("fetch failed");
    const id = `mail-${run}-${randomBytes(4).toString("hex")}`;
    if (said === "takes it") return Response.json({ id, message_id: id, thread_id: id });
    const { status, name } = typeof said === "number" ? { status: said, name: "refused" } : said;
    return Response.json({ name, statusCode: status, message: `Private words about ${to}` }, { status });
  };
  const passwordHash = await hashPassword(password);
  const person = (name: string, skills: string[]) => ({
    email: address(name), passwordHash, firstName: `${name}first`, lastName: `Last${run}`, skillMarkdown: skills.join(" "),
  });
  const rows = await db.insert(users).values([
    person("owner", []), person("ada", words), person("ben", words.slice(0, 2)),
  ]).returning();
  for (const r of rows) ids[r.email.split("-")[1]!] = r.id;
  await db.insert(organizations).values({ id: orgId, name: orgId });
  server = createServer(await createApp());
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const login = await call("POST", "/api/auth/login", { email: address("owner"), password });
  assert.equal(login.status, 200);
  cookie = login.cookie;
});

beforeEach(() => {
  mails.length = 0;
  answer = () => "takes it";
  useMail(services.resend);
});

after(async () => {
  globalThis.fetch = realFetch;
  server?.close();
  server?.closeAllConnections();
  try {
    await db.delete(emailEvents).where(like(emailEvents.recipient, `%${run}@%`));
    await db.delete(communicationEvents).where(eq(communicationEvents.organizationId, orgId));
    await db.delete(networkTasks).where(eq(networkTasks.organizationId, orgId));
    await db.delete(organizations).where(eq(organizations.id, orgId));
    await db.delete(users).where(inArray(users.id, Object.values(ids)));
  } finally {
    await (db.$client as unknown as { end(): Promise<void> }).end();
  }
});

async function call(method: string, path: string, body?: object) {
  const r = await fetch(base + path, {
    method, headers: { "Content-Type": "application/json", cookie }, body: body && JSON.stringify(body),
  });
  const text = await r.text();
  return { status: r.status, text, json: JSON.parse(text), cookie: (r.headers.get("set-cookie") ?? "").split(";")[0]! };
}

async function newTask(values: Partial<typeof networkTasks.$inferInsert> = {}) {
  const id = `T-${randomBytes(6).toString("hex")}`;
  await db.insert(networkTasks).values({
    id, organizationId: orgId, ownerUserId: ids.owner!, title: words.slice(0, 2).join(" "),
    description: words.slice(2).join(" "), ...values,
  });
  return id;
}
const submit = (id: string) => call("POST", `/api/tasks/${id}/submit-for-matching`);
const matching = async (id: string) => (await call("GET", `/api/tasks/${id}/matchmaking`)).json.matchmaking;
const read = (token: string) => call("GET", `/api/matchmaking/offer/${token}`);
const accept = (token: string) => call("POST", `/api/matchmaking/offer/${token}/accept`);
const decline = (token: string) => call("POST", `/api/matchmaking/offer/${token}/decline`);
const nameOf = (id: string | null) => Object.keys(ids).find((name) => ids[name] === id);
const askedInTurn = () => mails.map((m) => m.to.split("-")[1]);

async function offers(id: string) {
  const rows = await db.select().from(matchmakingProposals)
    .where(eq(matchmakingProposals.taskId, id)).orderBy(matchmakingProposals.createdAt);
  return rows.map((o) => `${nameOf(o.candidateUserId)} ${o.status}`);
}
const historyOf = async (id: string) =>
  (await db.select().from(networkTasks).where(eq(networkTasks.id, id)))[0]!.history.map((h) => h.kind);

/** The owner is told in plain words that nobody was asked, and nothing about who it would have been. */
function saysNobodyWasAsked(r: Awaited<ReturnType<typeof submit>>) {
  assert.equal(r.status, 503, r.text);
  assert.deepEqual(Object.keys(r.json), ["message"]);
  assert.match(r.json.message, /our email didn't go out, so nobody has been asked\. You can ask for a match again\.$/);
  assert.equal(whatWentWrong(r.status, r.json, "something else"), r.json.message, "the page passes it on");
  for (const hint of ["ada", "ben", run, "Private", "resend", "agentmail"]) assert.ok(!r.text.toLowerCase().includes(hint), hint);
}

const certain: [string, Record<string, string>, number | null][] = [
  ["Resend refuses it", services.resend, 422],
  ["Resend refuses our key", services.resend, 401],
  ["Resend has had enough for now", services.resend, 429],
  ["AgentMail refuses it", services.agentmail, 400],
  ["AgentMail won't write to them", services.agentmail, 403],
  ["AgentMail has had enough for now", services.agentmail, 429],
  ["email isn't set up", {}, null],
  ["the mail service we chose has no key", { EMAIL_PROVIDER: "resend" }, null],
];
for (const [what, settings, status] of certain) {
  test(`${what}: nobody was asked, and the owner can ask again at once`, async () => {
    useMail(settings);
    if (status) answer = () => status;
    const id = await newTask();
    saysNobodyWasAsked(await submit(id));
    assert.equal(mails.length, status ? 1 : 0, "one try");
    assert.deepEqual(await offers(id), []);
    assert.deepEqual(await historyOf(id), []);
    const now = await matching(id);
    assert.deepEqual([now.pendingProposal, now.lastOffer, now.waitingForMatch, now.latestRun.decision], [null, null, false, "propose"]);
    for (const { token } of mails) {
      for (const use of [read, accept, decline]) assert.equal((await use(token)).status, 404);
    }

    useMail(services.resend);
    answer = () => "takes it";
    const r = await submit(id);
    assert.equal(r.status, 200, r.text);
    assert.ok(r.json.matchmaking.pendingProposal);
    assert.equal((await accept(mails.at(-1)!.token)).status, 200);
    const { totals, rates } = countMatchmaking(await loadRunsWithOffers(eq(matchmakingRuns.taskId, id)));
    assert.deepEqual([totals.proposeRuns, totals.proposals, totals.unsentProposals, rates.acceptRate], [2, 1, 1, 1], "what admins read");
  });
}

const unsure: [string, Record<string, string>, number | "connection lost"][] = [
  ["the connection to Resend is lost", services.resend, "connection lost"],
  ["Resend has trouble", services.resend, 500],
  ["Resend takes too long", services.resend, 408],
  ["the connection to AgentMail is lost", services.agentmail, "connection lost"],
  ["AgentMail has trouble", services.agentmail, 502],
];
for (const [what, settings, said] of unsure) {
  test(`${what}: the offer stays open, and whoever got it can answer`, async () => {
    useMail(settings);
    answer = () => said;
    const id = await newTask();
    const r = await submit(id);
    assert.equal(r.status, 200, r.text);
    assert.ok(r.json.matchmaking.pendingProposal);
    assert.equal(mails.length, 1, "a second try could be refused after the first went out");
    assert.equal((await submit(id)).status, 409);
    assert.equal((await accept(mails[0]!.token)).status, 200);
    assert.deepEqual(await offers(id), ["ada accepted"]);
  });
}

test("an address that is refused each time doesn't keep the task from someone else", async () => {
  answer = refuses("ada");
  const id = await newTask();
  saysNobodyWasAsked(await submit(id));
  assert.equal((await submit(id)).status, 200);
  assert.deepEqual(askedInTurn(), ["ada", "ben"]);
  assert.deepEqual(await offers(id), ["ben pending"]);
  // Another task doesn't hold it against them.
  answer = () => "takes it";
  assert.equal((await submit(await newTask())).status, 200);
  assert.equal(askedInTurn().at(-1), "ada");
});

test("when nobody else fits, asking again tries the same people, one email each time", async () => {
  answer = refuses("ada", "ben");
  const id = await newTask();
  for (let n = 1; n <= 4; n++) {
    saysNobodyWasAsked(await submit(id));
    assert.equal(mails.length, n);
  }
  assert.deepEqual(askedInTurn(), ["ada", "ben", "ada", "ben"], "whoever was tried longest ago comes first");
  answer = () => "takes it";
  assert.equal((await submit(id)).status, 200);
  assert.deepEqual(await offers(id), ["ada pending"]);
});

test("someone whose email was refused once isn't stuck behind an address that is always refused", async () => {
  answer = refuses("ada", "ben");
  const id = await newTask();
  for (let n = 1; n <= 2; n++) saysNobodyWasAsked(await submit(id));
  // Ben's trouble has passed. Ada, the better fit, still can't be reached.
  answer = refuses("ada");
  saysNobodyWasAsked(await submit(id));
  assert.equal((await submit(id)).status, 200);
  assert.deepEqual(askedInTurn(), ["ada", "ben", "ada", "ben"]);
  assert.deepEqual(await offers(id), ["ben pending"]);
});

test("trouble on our side doesn't count against whoever was picked", async () => {
  const id = await newTask();
  useMail({});
  saysNobodyWasAsked(await submit(id));
  useMail(services.resend);
  for (const trouble of [401, 429, { status: 403, name: "invalid_api_key" }]) {
    answer = () => trouble;
    saysNobodyWasAsked(await submit(id));
  }
  answer = () => "takes it";
  assert.equal((await submit(id)).status, 200);
  assert.deepEqual(askedInTurn(), ["ada", "ada", "ada", "ada"]);

  // It doesn't clear an address that was refused before, either.
  const other = await newTask();
  mails.length = 0;
  for (const said of [422, 429]) {
    answer = () => said;
    saysNobodyWasAsked(await submit(other));
  }
  answer = () => "takes it";
  assert.equal((await submit(other)).status, 200);
  assert.deepEqual(askedInTurn(), ["ada", "ben", "ben"]);
});

test("once someone has been reached after all, they count like anyone else", async () => {
  // Only Ada fits this one.
  const id = await newTask({ title: words.slice(2).join(" "), description: words[3]! });
  answer = refuses("ada");
  saysNobodyWasAsked(await submit(id));
  answer = () => "takes it";
  assert.equal((await submit(id)).status, 200);
  await db.update(matchmakingProposals).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(matchmakingProposals.taskId, id));
  assert.equal((await matching(id)).lastOffer, "expired");
  assert.equal((await submit(id)).status, 200);
  assert.deepEqual(askedInTurn(), ["ada", "ada", "ada"]);
  const [last] = await db.select().from(matchmakingRuns).where(eq(matchmakingRuns.taskId, id));
  assert.equal(last!.inputSnapshot.excludedCount, 0);
});

test("a no stays a no when the next email is refused, and the owner can ask the next person again", async () => {
  answer = refuses("ben");
  const id = await newTask();
  await submit(id);
  const r = await decline(mails[0]!.token);
  assert.deepEqual([r.status, r.json], [200, { ok: true, taskId: id }]);
  assert.deepEqual(askedInTurn(), ["ada", "ben"]);
  assert.deepEqual(await offers(id), ["ada declined"]);
  assert.deepEqual(await historyOf(id), ["match_declined"]);
  const now = await matching(id);
  assert.deepEqual([now.pendingProposal, now.lastOffer, now.waitingForMatch], [null, "declined", false]);

  answer = () => "takes it";
  assert.equal((await submit(id)).status, 200);
  assert.deepEqual(await offers(id), ["ada declined", "ben pending"], "nobody goes back to Ada");
});

test("pressing twice at the same time asks one person once", async () => {
  for (const outcome of ["takes it", 422] as const) {
    mails.length = 0;
    // The first email waits until the other requests have had their answer.
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    answer = async () => { await held; return outcome; };
    const id = await newTask();
    let settled = 0;
    const presses = [1, 2, 3].map(() => submit(id).then((r) => {
      if (++settled === 2) release();
      return r;
    }));
    const statuses = (await Promise.all(presses)).map((r) => r.status).sort();
    assert.deepEqual(statuses, outcome === 422 ? [409, 409, 503] : [200, 409, 409]);
    assert.equal(mails.length, 1);
    assert.deepEqual(await offers(id), outcome === 422 ? [] : ["ada pending"]);
    const runs = await db.select().from(matchmakingRuns).where(eq(matchmakingRuns.taskId, id));
    assert.equal(runs.length, 1, "a press that came second doesn't look like an email that was refused");
  }
});

test("with MATCHMAKER_SKIP_EMAIL, offers work without any email", async () => {
  useMail({ MATCHMAKER_SKIP_EMAIL: "true" });
  const id = await newTask();
  assert.equal((await submit(id)).status, 200);
  assert.deepEqual(await offers(id), ["ada pending"]);
  assert.equal(mails.length, 0);
});
