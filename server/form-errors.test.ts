/** What people read when a form can't be saved, from the answers the server really gives. Needs a migrated, throwaway Postgres on this machine. */
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { getRounds } from "bcryptjs";
import { eq, like } from "drizzle-orm";

const host = new URL(process.env.POSTGRES_URL ?? "postgres://unset").hostname;
assert.ok(["localhost", "127.0.0.1"].includes(host), "Run this against a local database only.");
Object.assign(process.env, { HUMAN_CHECK: "off", SESSION_SECRET: randomBytes(32).toString("hex") });

const { createApp } = await import("./app");
const { hashPassword } = await import("./auth");
const { NOBODYS_HASH } = await import("./auth-routes");
const { getDb } = await import("./db");
const { networkTasks, users } = await import("@shared/schema");
const { fetchMe, login, register } = await import("../client/src/lib/auth-api");
const { createTask, extractTaskDraft, saveProfileDraft, sendWorkspaceChat, TaskRefusedError, updateTask } = await import(
  "../client/src/lib/dashboard-api"
);

const run = randomBytes(4).toString("hex");
const password = randomBytes(12).toString("hex");
const amara = { email: `amara-${run}@example.org`, firstName: "Amara", lastName: "Okoye", password };
const SIGNED_OUT =
  "You've been signed out, so that didn't go through. Sign in again, then try again here.";

const db = getDb()!;
const realFetch = globalThis.fetch;
let server: Server;
/** The browser's cookie jar, for the one person in this test. */
let cookie = "";

const says = (message: string) => (e: Error) => {
  assert.equal(e.message, message);
  return true;
};

before(async () => {
  const app = await createApp();
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", resolve);
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  globalThis.fetch = async (input, init) => {
    const headers = new Headers(init?.headers);
    headers.set("cookie", cookie);
    const r = await realFetch(base + String(input), { ...init, headers });
    cookie = r.headers.get("set-cookie")?.split(";")[0] ?? cookie;
    return r;
  };
  await register(amara);
});

after(async () => {
  globalThis.fetch = realFetch;
  const [me] = await db.select().from(users).where(eq(users.email, amara.email));
  if (me) await db.delete(networkTasks).where(eq(networkTasks.ownerUserId, me.id));
  await db.delete(users).where(like(users.email, `%-${run}@example.org`));
  await new Promise((resolve) => server.close(resolve));
});

test("a profile says which name is missing or too long", async () => {
  await assert.rejects(saveProfileDraft({ firstName: " ", lastName: "Okoye" }), says("First name can't be empty."));
  await assert.rejects(
    saveProfileDraft({ firstName: "", lastName: "o".repeat(51) }),
    says("First name can't be empty. Last name is too long. Keep it to 50 characters or fewer."),
  );
  await assert.rejects(
    saveProfileDraft({ skillMarkdown: "a".repeat(50_001) }),
    says("skill.md is too long. Keep it to 50,000 characters or fewer."),
  );
  assert.equal((await saveProfileDraft({ firstName: "Amara", lastName: "o".repeat(50) })).lastName.length, 50);
});

test("a task says what it needs", async () => {
  const task = await createTask({ title: "Book the hall", description: "For May" });
  await assert.rejects(updateTask(task.id, { title: "" }), says("Title can't be empty."));
  await assert.rejects(
    updateTask(task.id, {
      title: "a".repeat(201),
      description: "",
      deliveryChannels: [{ kind: "email", address: "partner@example" }],
    }),
    says("Title is too long. Keep it to 200 characters or fewer. Description can't be empty. Check the notify email address."),
  );
  await assert.rejects(
    createTask({ title: "", description: "a".repeat(10_001) }),
    (e: Error) =>
      e instanceof TaskRefusedError &&
      says("Title can't be empty. Description is too long. Keep it to 10,000 characters or fewer.")(e),
  );
  await assert.rejects(
    updateTask(task.id, { organizationId: `nowhere-${run}` }),
    says("Not a member of this organization"),
  );
});

test("making an account says what to fix", async () => {
  await assert.rejects(register({ ...amara, email: "al@example" }), says("Check your email address."));
  await assert.rejects(
    register({ email: "al@example", password: "short", firstName: " ", lastName: "12345" }),
    says(
      "Check your email address. Password is too short. Use at least 8 characters. First name can't be empty. Last name can't be only numbers.",
    ),
  );
  await assert.rejects(
    register({ ...amara, password: "p".repeat(129), firstName: "a".repeat(51) }),
    says("Password is too long. Keep it to 128 characters or fewer. First name is too long. Keep it to 50 characters or fewer."),
  );
  await assert.rejects(login("al@example", "whatever"), says("Check your email address."));
  await assert.rejects(register(amara), /^Error: We can't create a new account with that email\./);
});

test("a sign-in that doesn't work says what to check, the same for every address", async () => {
  const ask = async (email: string) => {
    const started = performance.now();
    const r = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: "wrong password" }),
    });
    return { status: r.status, body: await r.text(), ms: performance.now() - started };
  };
  const nobody = `nobody-${run}@example.org`;
  const known = [await ask(amara.email), await ask(amara.email), await ask(amara.email)];
  const unknown = [await ask(nobody), await ask(nobody), await ask(nobody)];
  for (const { status, body } of [...known, ...unknown]) {
    assert.equal(status, 401);
    assert.equal(body, known[0].body);
  }
  const quickest = (answers: { ms: number }[]) => Math.min(...answers.map((a) => a.ms));
  assert.ok(quickest(unknown) > quickest(known) / 2, `${quickest(unknown)} ms and ${quickest(known)} ms`);
  assert.equal(getRounds(NOBODYS_HASH), getRounds(await hashPassword("anything")));
  await assert.rejects(
    login(nobody, "wrong password"),
    says(
      "That email and password don't go together. Check both for typing mistakes, then try again. If you don't have an account yet, you can create one.",
    ),
  );
});

test("a chat message or a document says what to fix", async () => {
  await assert.rejects(
    sendWorkspaceChat({ sessionId: "s", content: "a".repeat(6_001) }),
    says("Your message is too long. Keep it to 6,000 characters or fewer."),
  );
  await assert.rejects(extractTaskDraft(""), says("The document can't be empty."));
});

test("someone whose session ended hears how to carry on", async () => {
  const before = cookie;
  cookie = "";
  try {
    await assert.rejects(saveProfileDraft({ firstName: "Amara" }), says(SIGNED_OUT));
    await assert.rejects(updateTask("T-1", { title: "Book the hall" }), says(SIGNED_OUT));
    await assert.rejects(
      createTask({ title: "Book the hall", description: "For May" }),
      (e: Error) => e instanceof TaskRefusedError && says(SIGNED_OUT)(e),
    );
  } finally {
    cookie = before;
  }
});

test("a page that isn't ours, a broken answer or no connection gets a plain sentence", async (t) => {
  const answers = (status: number, body: string) => {
    t.mock.method(globalThis, "fetch", async () => new Response(body, { status }));
  };
  const task = { title: "Book the hall" };
  for (const [status, body] of [[200, "<html>Sign in to the Wi-Fi</html>"], [500, "FUNCTION_INVOCATION_FAILED"], [400, "{}"]] as const) {
    answers(status, body);
    await assert.rejects(login(amara.email, password), says("We couldn't sign you in. Please try again in a moment."));
    await assert.rejects(register(amara), says("We couldn't create your account. Please try again in a moment."));
    await assert.rejects(saveProfileDraft({}), says("We couldn't save your profile. Please try again in a moment."));
    await assert.rejects(updateTask("T-1", task), says("We couldn't save this task. Please try again in a moment."));
  }
  t.mock.method(globalThis, "fetch", async () => {
    throw new TypeError("Failed to fetch");
  });
  const offline = says("We couldn't reach Sourceful. Check your connection, then try again.");
  await assert.rejects(login(amara.email, password), offline);
  await assert.rejects(register(amara), offline);
  await assert.rejects(saveProfileDraft({}), offline);
  await assert.rejects(updateTask("T-1", task), offline);
  // It may have been created, so it doesn't count as a no.
  await assert.rejects(createTask({ ...task, description: "For May" }), (e: Error) => !(e instanceof TaskRefusedError) && offline(e));
});

test("an answer without a person in it doesn't sign anyone in", async (t) => {
  for (const body of ["{}", "[]", '"ok"', '{"user":null}', '{"user":{}}']) {
    t.mock.method(globalThis, "fetch", async () => new Response(body, { status: 200 }));
    await assert.rejects(login(amara.email, password), says("We couldn't sign you in. Please try again in a moment."));
    await assert.rejects(register(amara), says("We couldn't create your account. Please try again in a moment."));
    await assert.rejects(fetchMe(), says("We couldn't check who is signed in. Please try again in a moment."));
  }
});

test("a task that was stopped on its way isn't blamed on its words", async (t) => {
  const task = { title: "Book the hall", description: "For May" };
  const advice = async (status: number) => {
    t.mock.method(globalThis, "fetch", async () => new Response("<h1>No</h1>", { status }));
    const e: unknown = await createTask(task).catch((e: unknown) => e);
    assert.ok(e instanceof TaskRefusedError);
    return e.message;
  };
  assert.match(await advice(429), /Wait a few minutes/);
  for (const status of [403, 404]) assert.match(await advice(status), /Changing what you typed won't help/);
  assert.equal(await advice(405), "We couldn't create this task. Please try again in a moment.");
  assert.equal(await advice(400), "This one wasn't accepted. Try changing the title or description.");
});
