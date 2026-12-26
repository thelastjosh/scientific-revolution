/** What people see when the AI model can't answer. Needs a migrated, throwaway Postgres on this machine. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, afterEach, before, test } from "node:test";
import { asc, eq } from "drizzle-orm";

const host = new URL(process.env.POSTGRES_URL ?? "postgres://unset").hostname;
assert.ok(["localhost", "127.0.0.1"].includes(host), "Run this against a local database only.");

const run = randomBytes(4).toString("hex");
const email = `writer-${run}@example.org`;
const password = randomBytes(12).toString("hex");
const said = `I teach science ${run}`;
const pageUrl = "https://people.example.org/sam";

// Set before the app loads, so nothing here can reach the real provider or use a real key.
Object.assign(process.env, {
  HUMAN_CHECK: "off",
  SESSION_SECRET: randomBytes(32).toString("hex"),
  ANTHROPIC_API_KEY: "stand-in-key",
  ANTHROPIC_MODEL: "primary",
});

const fallbackSettings = ["ANTHROPIC_FALLBACK_MODEL", "FALLBACK_MODEL_API_URL", "FALLBACK_MODEL_API_KEY", "FALLBACK_MODEL_NAME"];
for (const setting of [...fallbackSettings, "ANTHROPIC_AUTH_TOKEN"]) delete process.env[setting];

const { createApp } = await import("./app");
const { getDb } = await import("./db");
const { buildProfileFromPublicUrl } = await import("./onboarding-link-profile");
const { chatMessages, chatSessions, users } = await import("@shared/schema");

const db = getDb()!;
const realFetch = globalThis.fetch;
const realError = console.error;
const realLog = console.log;
const logged: string[] = [];

type Answer = { status: number; body: unknown; wait?: string; delayMs?: number } | { stall: string } | "hang up";
let answer: Answer;
let asked = 0;
const backupsByModel = new Map<string, Answer>();
const calls: {
  model: string;
  system?: string;
  messages: typeof heard;
  maxTokens: number;
  method?: string;
  path?: string;
  contentType?: string;
  version?: string | string[];
  apiKey?: string | string[];
  auth?: string;
}[] = [];
/** The conversation the stand-in was last sent. */
let heard: { role: string; content: string }[] = [];
let provider: Server;
let site: Server;
let base: string;
let cookie: string;
let userId: string;
let sessionId: string;

const failure = (status: number, type: string, message: string): Answer => ({
  status,
  body: { type: "error", error: { type, message: `${message} ${said}` }, request_id: `req_${run}` },
});
const reply = (text: string | null, delayMs = 0): Answer => ({
  delayMs,
  status: 200,
  body: {
    id: "msg", type: "message", role: "assistant", model: "stand-in", stop_reason: "end_turn", stop_sequence: null,
    content: text === null ? [] : [{ type: "text", text }], usage: { input_tokens: 1, output_tokens: 1 },
  },
});
const noCredit = failure(400, "invalid_request_error", "Your credit balance is too low to access the Anthropic API.");
/** Words only a developer should see. */
const technical = /anthropic|api|credit|error|token|overloaded|request|model|key|\{|\d{3}/i;

async function listen(s: Server): Promise<string> {
  s.listen(0, "127.0.0.1");
  await new Promise((resolve) => s.once("listening", resolve));
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
}

async function post(path: string, body: unknown) {
  const r = await fetch(base + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", cookie: cookie ?? "" },
    body: JSON.stringify(body),
  });
  return { status: r.status, data: await r.json(), cookie: (r.headers.get("set-cookie") ?? "").split(";")[0]! };
}

const interview = () => post("/api/onboarding/chat", { messages: [{ role: "user", content: said }] });
const workspace = () => post("/api/workspace/chat", { sessionId, content: said });
const doors = [
  { name: "the interview", ask: interview, box: /back in the box/ },
  { name: "the workspace chat", ask: workspace, box: /still in the box/ },
];

function assertKind(r: Awaited<ReturnType<typeof post>>, box: RegExp, label: string) {
  assert.equal(r.status, 503, label);
  assert.match(r.data.message, /our side/, label);
  assert.match(r.data.message, /try (sending it )?again in a few minutes/, label);
  assert.match(r.data.message, box, label);
  assert.doesNotMatch(r.data.message, technical, label);
}

before(async () => {
  console.log = () => {};
  console.error = (...args: unknown[]) =>
    void logged.push(args.map((a) => (a instanceof Error ? a.stack : typeof a === "string" ? a : JSON.stringify(a))).join(" "));
  provider = createServer((req, res) => {
    asked++;
    let sent = "";
    req.on("data", (chunk) => (sent += chunk));
    req.on("end", async () => {
      const { model, system, messages, max_tokens } = JSON.parse(sent);
      heard = messages;
      calls.push({
        model, system, messages, method: req.method, path: req.url, maxTokens: max_tokens,
        contentType: req.headers["content-type"], version: req.headers["anthropic-version"],
        apiKey: req.headers["x-api-key"], auth: req.headers.authorization,
      });
      const result = backupsByModel.get(model) ?? answer;
      if (result === "hang up") return void req.socket.destroy();
      if ("stall" in result) return void (result.stall && res.write(result.stall));
      if (result.delayMs) await new Promise(resolve => setTimeout(resolve, result.delayMs));
      res.writeHead(result.status, {
        "Content-Type": "application/json", "request-id": `req_${run}`, ...(result.wait && { "retry-after": result.wait }),
      });
      res.end(JSON.stringify(result.body));
    });
  });
  process.env.ANTHROPIC_BASE_URL = await listen(provider);
  // Let only this machine through.
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return realFetch(input, init);
    return new Response("{}", { headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;

  site = createServer(await createApp());
  base = await listen(site);
  const joined = await post("/api/auth/register", { email, password, firstName: "Sam", lastName: "Writer" });
  assert.equal(joined.status, 201);
  cookie = joined.cookie;
  userId = joined.data.user.id;
  const [session] = await db.insert(chatSessions).values({ userId, type: "workspace", title: "Workspace" }).returning();
  sessionId = session!.id;
});

afterEach(() => {
  for (const setting of fallbackSettings) delete process.env[setting];
  backupsByModel.clear();
  calls.length = 0;
  process.env.ANTHROPIC_API_KEY = "stand-in-key";
  logged.length = 0;
  asked = 0;
});

after(async () => {
  console.log = realLog;
  console.error = realError;
  globalThis.fetch = realFetch;
  for (const s of [site, provider]) {
    s?.close();
    s?.closeAllConnections();
  }
  if (sessionId) await db.delete(chatMessages).where(eq(chatMessages.sessionId, sessionId));
  if (sessionId) await db.delete(chatSessions).where(eq(chatSessions.id, sessionId));
  if (userId) await db.delete(users).where(eq(users.id, userId));
  await (db.$client as unknown as { end(): Promise<void> }).end();
});

const failures: { name: string; answer: Answer; detail: RegExp }[] = [
  { name: "out of credit", answer: noCredit, detail: /400 invalid_request_error out of credit req_/ },
  { name: "a refused key", answer: failure(401, "authentication_error", "invalid x-api-key"), detail: /401 authentication_error/ },
  { name: "too busy", answer: failure(429, "rate_limit_error", "Too many tokens"), detail: /429 rate_limit_error/ },
  { name: "overloaded", answer: failure(529, "overloaded_error", "Overloaded"), detail: /529 overloaded_error/ },
  { name: "a dropped connection", answer: "hang up", detail: /connection failed/ },
  { name: "an empty answer", answer: reply(null), detail: /no text/i },
  { name: "a blank answer", answer: reply("  "), detail: /no text/i },
];

for (const door of doors) {
  test(`${door.name} says something kind, and the log keeps the detail`, async () => {
    for (const f of failures) {
      const label = `${door.name}, ${f.name}`;
      logged.length = 0;
      answer = f.answer;
      asked = 0;
      assertKind(await door.ask(), door.box, label);
      assert.ok(asked > 0, `${label}: the stand-in was asked`);
      const log = logged.join("\n");
      assert.match(log, f.detail, label);
      assert.ok(!log.includes(said), `${label}: the log leaves out what the person wrote`);
    }
  });

  test(`${door.name} is just as kind when no key is set`, async () => {
    delete process.env.ANTHROPIC_API_KEY;
    assertKind(await door.ask(), door.box, door.name);
    assert.equal(asked, 0);
    assert.match(logged.join("\n"), /ANTHROPIC_API_KEY is not configured/);
  });
}

test("a provider that asks for a long wait doesn't hold anyone up", async () => {
  answer = { ...(failure(429, "rate_limit_error", "Slow down") as object), wait: "70" } as Answer;
  for (const door of doors) {
    asked = 0;
    const start = Date.now();
    assertKind(await door.ask(), door.box, door.name);
    assert.ok(Date.now() - start < 10_000, door.name);
    assert.equal(asked, 2, `${door.name}: one more try, then the message`);
  }
});

test("an answer that never arrives, or stops halfway, runs out of time", async () => {
  const { modelReply } = await import("./model-reply");
  for (const start of ["", '{"id":']) {
    answer = { stall: start };
    asked = 0;
    logged.length = 0;
    await assert.rejects(
      modelReply("test", "Sorry", { model: "m", max_tokens: 1, messages: [{ role: "user", content: said }] }, { tries: 2, msPerTry: 100 }),
      { message: "Sorry", status: 503 },
    );
    assert.equal(asked, 2);
    assert.match(logged.join("\n"), /it took too long/);
  }
});

test("a normal answer still comes through", async () => {
  answer = reply(" What would you like to teach? ");
  const chat = await interview();
  assert.deepEqual([chat.status, chat.data], [200, { message: "What would you like to teach?" }]);
  const work = await workspace();
  assert.equal(work.status, 200);
  assert.equal(work.data.assistantMessage.content, "What would you like to teach?");
  assert.deepEqual(logged, []);
});

test("trying again after a failed reply keeps the message once", async () => {
  const [session] = await db.insert(chatSessions).values({ userId, type: "workspace", title: "Workspace" }).returning();
  const say = (content: string) => post("/api/workspace/chat", { sessionId: session!.id, content });
  const saved = async () =>
    (
      await db
        .select()
        .from(chatMessages)
        .where(eq(chatMessages.sessionId, session!.id))
        .orderBy(asc(chatMessages.createdAt))
    ).map((m) => [m.role, m.content]);

  answer = noCredit;
  for (let i = 0; i < 2; i++) assertKind(await say(said), /still in the box/, "a failed reply");

  answer = reply("Which age group?");
  const second = await say(said);
  assert.equal(second.status, 200);
  assert.equal(second.data.userMessage.content, said);
  const once = [["user", said], ["assistant", "Which age group?"]];
  assert.deepEqual(await saved(), once);
  assert.deepEqual(heard, [{ role: "user", content: said }], "the reply is written from the message once");

  // The same words again, after an answer, are a new message.
  answer = reply("You told me. Which age group?");
  assert.equal((await say(said)).status, 200);
  assert.deepEqual(await saved(), [...once, ["user", said], ["assistant", "You told me. Which age group?"]]);
  assert.deepEqual(heard.map((m) => m.role), ["user", "assistant", "user"]);

  // Changing the words before trying again keeps only the ones that were answered.
  answer = noCredit;
  await say("I teech maths");
  answer = reply("Lovely.");
  await say("I teach maths");
  assert.deepEqual((await saved()).slice(4), [["user", "I teach maths"], ["assistant", "Lovely."]]);
});

test("a link still gives a simple profile when the model can't help", async () => {
  answer = noCredit;
  const profile = await buildProfileFromPublicUrl(pageUrl, async () => ({
    body: "<html><title>Sam Example</title><p>Sam runs a school garden.</p></html>",
    finalUrl: pageUrl,
  }));
  assert.equal(profile.displayName, "Sam Example");
  assert.match(profile.summary, /school garden/);
  assert.doesNotMatch(JSON.stringify(profile), /credit|anthropic/i);
  assert.match(logged.join("\n"), /\[link profile\].*out of credit/);
});

test("the model describes a linked CV or page from its words and the name of the site", async () => {
  answer = reply('{"displayName":"Sam Example","title":"Gardener","summary":"Sam runs a school garden."}');
  const link = `${pageUrl}/cv.pdf?page=1#top`;
  const profile = await buildProfileFromPublicUrl(link, async () => ({
    body: "Sam Example\n\nRuns a <b> garden", finalUrl: link, cv: "text",
  }));
  assert.deepEqual(profile, {
    displayName: "Sam Example", title: "Gardener", summary: "Sam runs a school garden.", sourceUrl: link, fromSearch: false,
  });
  const site = "site: people.example.org";
  assert.equal(heard[0]!.content, `${site}\npageTitle: \ncvText:\nSam Example Runs a <b> garden`);

  await buildProfileFromPublicUrl(`${pageUrl}?page=1`, async () => ({
    body: "<title>Sam Example</title><p>Runs a garden</p>", finalUrl: `${pageUrl}?page=1`,
  }));
  assert.equal(heard[0]!.content, `${site}\npageTitle: Sam Example\npageText:\nSam Example Runs a garden`);
});

function backups(delayMs = 0) {
  Object.assign(process.env, {
    ANTHROPIC_FALLBACK_MODEL: "alternate",
    FALLBACK_MODEL_API_URL: process.env.ANTHROPIC_BASE_URL + "/v1/chat/completions",
    FALLBACK_MODEL_API_KEY: "backup-key",
    FALLBACK_MODEL_NAME: "compatible",
  });
  backupsByModel.set("compatible", { status: 200, delayMs, body: { choices: [{ message: { role: "assistant", content: " Welcome! " } }] } });
}

test("a seven-second email reply fits the 18-second limit without contacting either backup", async () => {
  const { advanceInterview } = await import("./onboarding-chat");
  backups();
  answer = reply("Hi!", 7_000);
  const result = await advanceInterview(null, [{ role: "user", content: said }]);
  assert.equal(result.reply, "Hi!");
  assert.deepEqual(calls.map(c => c.model), ["primary"]);
});

test("after an immediate credit refusal the email backup has time for a seven-second reply", async () => {
  const { advanceInterview } = await import("./onboarding-chat");
  backups(7_000);
  answer = noCredit;
  const result = await advanceInterview(null, [{ role: "user", content: said }]);
  assert.equal(result.reply, "Welcome!");
  assert.deepEqual(calls.map(c => c.model), ["primary", "compatible"]);
});

test("out of credit, the interview goes straight to the configured chat endpoint with the same conversation", async () => {
  backups();
  answer = noCredit;
  const messages = [
    { role: "user", content: "Hello" }, { role: "assistant", content: "What do you do?" }, { role: "user", content: said },
  ];
  const r = await post("/api/onboarding/chat", { messages });
  assert.deepEqual([r.status, r.data], [200, { message: "Welcome!" }]);
  const system = calls[0].system;
  assert.ok(system);
  assert.deepEqual(calls, [
    { method: "POST", path: "/v1/messages", contentType: "application/json", version: "2023-06-01",
      apiKey: "stand-in-key", auth: undefined, model: "primary", system, messages, maxTokens: 640 },
    { method: "POST", path: "/v1/chat/completions", contentType: "application/json", version: undefined,
      apiKey: undefined, auth: "Bearer backup-key", model: "compatible", system: undefined,
      messages: [{ role: "system", content: system }, ...messages], maxTokens: 640 },
  ]);
  assert.match(logged.join(" "), /out of credit/);
  assert.ok(!logged.join(" ").includes(said));
});

test("a refused key skips the second Anthropic model and workspace messages stay with Anthropic", async () => {
  backups();
  answer = failure(401, "authentication_error", "invalid x-api-key");
  assert.equal((await interview()).data.message, "Welcome!");
  assertKind(await workspace(), /still in the box/, "workspace");
  assert.deepEqual(calls.map(c => c.model), ["primary", "compatible", "primary"]);
});

test("after two busy replies, try the alternate Anthropic model once", async () => {
  process.env.ANTHROPIC_FALLBACK_MODEL = "alternate";
  answer = failure(429, "rate_limit_error", "Too many tokens");
  backupsByModel.set("alternate", reply("Hello again."));
  assert.equal((await interview()).data.message, "Hello again.");
  assert.deepEqual(calls.map(c => c.model), ["primary", "primary", "alternate"]);
  assert.deepEqual(calls[2], { ...calls[0], model: "alternate" });
});

test("a 500 on both models reaches the last provider once and keeps its error private", async () => {
  backups();
  answer = failure(500, "api_error", "Internal server error");
  backupsByModel.set("compatible", { status: 503, body: { error: { message: `backup-key ${said}` } } });
  assertKind(await interview(), /back in the box/, "all providers unavailable");
  assert.deepEqual(calls.map(c => c.model), ["primary", "primary", "alternate", "compatible"]);
  assert.match(logged.join(" "), /fallback returned HTTP 503/);
  for (const value of [said, "backup-key", "stand-in-key"]) assert.ok(!logged.join(" ").includes(value));
});

test("a stalled response body gets one retry and leaves time for the backup", async () => {
  backups();
  delete process.env.ANTHROPIC_FALLBACK_MODEL;
  answer = { stall: '{"id":' };
  const { modelReply } = await import("./model-reply");
  const params = { model: "primary", max_tokens: 640, system: "Interview", messages: [{ role: "user" as const, content: said }] };
  const ask = () => modelReply("interview", "Sorry", params, { tries: 2, msPerTry: 450 });
  assert.equal(await ask(), "Welcome!");
  assert.deepEqual(calls.map(c => c.model), ["primary", "primary", "compatible"]);
  answer = noCredit;
  backupsByModel.set("compatible", { stall: '{"choices":' });
  await assert.rejects(ask(), { message: "Sorry", status: 503 });
  assert.match(logged.join(" "), /fallback took too long/);
});

test("a partial configuration never forwards an interview", async () => {
  backups();
  delete process.env.FALLBACK_MODEL_API_KEY;
  answer = noCredit;
  assertKind(await interview(), /back in the box/, "incomplete backup");
  assert.deepEqual(calls.map(c => c.model), ["primary"]);
});

test("the primary and both backups share one deadline even if every reply stalls", async () => {
  backups();
  answer = { stall: "" };
  backupsByModel.set("compatible", { stall: '{"choices":' });
  const { modelReply } = await import("./model-reply");
  const start = performance.now();
  await assert.rejects(modelReply("interview", "Sorry", {
    model: "primary", max_tokens: 640, messages: [{ role: "user", content: said }],
  }, { tries: 1, msPerTry: 1_500 }), { message: "Sorry", status: 503 });
  assert.ok(performance.now() - start < 2_250, "one shared budget, allowing for scheduling");
  assert.deepEqual(calls.map(c => c.model), ["primary", "alternate", "compatible"]);
});

test("startup names incomplete or invalid backup settings without their values", async t => {
  const { warnAboutModelBackups } = await import("./model-reply");
  const warn = t.mock.method(console, "warn", () => {});
  const check = () => warnAboutModelBackups("primary");
  check();
  backups();
  check();
  assert.equal(warn.mock.callCount(), 0);

  delete process.env.FALLBACK_MODEL_API_KEY;
  process.env.ANTHROPIC_FALLBACK_MODEL = "primary";
  check();
  assert.equal(warn.mock.callCount(), 1);
  const warning = warn.mock.calls[0].arguments.join(" ");
  assert.match(warning, /ANTHROPIC_FALLBACK_MODEL/);
  assert.match(warning, /FALLBACK_MODEL_API_KEY/);
  assert.doesNotMatch(warning, /primary|compatible|127\.0\.0\.1/);

  for (const url of ["invalid-address", "http://private.example.org", "https://user:pass@private.example.org"]) {
    backups();
    process.env.FALLBACK_MODEL_API_URL = url;
    warn.mock.resetCalls();
    check();
    assert.equal(warn.mock.callCount(), 1);
    const output = warn.mock.calls[0].arguments.join(" ");
    assert.match(output, /FALLBACK_MODEL_API_URL.*HTTPS/);
    assert.doesNotMatch(output, /private|invalid-address|backup-key|compatible|user:pass/);
  }
});
