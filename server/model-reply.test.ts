/** What people see when the AI model can't answer. Needs a migrated, throwaway Postgres on this machine. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, afterEach, before, test } from "node:test";
import { eq } from "drizzle-orm";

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
});

const { createApp } = await import("./app");
const { getDb } = await import("./db");
const { chatMessages, chatSessions, users } = await import("@shared/schema");

const db = getDb()!;
const realFetch = globalThis.fetch;
const realError = console.error;
const realLog = console.log;
const logged: string[] = [];

type Answer = { status: number; body: unknown } | "hang up";
let answer: Answer;
let asked = 0;
let provider: Server;
let site: Server;
let base: string;
let cookie: string;
let userId: string;
let sessionId: string;

const failure = (status: number, type: string, message: string): Answer => ({
  status,
  body: { type: "error", error: { type, message }, request_id: `req_${run}` },
});
const reply = (text: string | null): Answer => ({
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
    req.resume();
    if (answer === "hang up") return void req.socket.destroy();
    res.writeHead(answer.status, { "Content-Type": "application/json", "retry-after-ms": "1" });
    res.end(JSON.stringify(answer.body));
  });
  process.env.ANTHROPIC_BASE_URL = await listen(provider);
  // The link lookup reads a public page and a search. Answer both here, and let only this machine through.
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return realFetch(input, init);
    if (url.href === pageUrl) {
      const page = new Response("<html><title>Sam Example</title><p>Sam runs a school garden.</p></html>");
      return Object.defineProperty(page, "url", { value: pageUrl });
    }
    return new Response("{}", { headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;

  site = createServer(await createApp());
  base = await listen(site);
  const joined = await post("/api/auth/register", { email, password, firstName: "Sam", lastName: run });
  assert.equal(joined.status, 201);
  cookie = joined.cookie;
  userId = joined.data.user.id;
  const [session] = await db.insert(chatSessions).values({ userId, type: "workspace", title: "Workspace" }).returning();
  sessionId = session!.id;
});

afterEach(() => {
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
  { name: "out of credit", answer: noCredit, detail: /credit balance is too low/ },
  { name: "a refused key", answer: failure(401, "authentication_error", "invalid x-api-key"), detail: /invalid x-api-key/ },
  { name: "too busy", answer: failure(429, "rate_limit_error", "Too many tokens"), detail: /Too many tokens/ },
  { name: "overloaded", answer: failure(529, "overloaded_error", "Overloaded"), detail: /Overloaded/ },
  { name: "a dropped connection", answer: "hang up", detail: /Connection error/ },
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

test("a normal answer still comes through", async () => {
  answer = reply(" What would you like to teach? ");
  const chat = await interview();
  assert.deepEqual([chat.status, chat.data], [200, { message: "What would you like to teach?" }]);
  const work = await workspace();
  assert.equal(work.status, 200);
  assert.equal(work.data.assistantMessage.content, "What would you like to teach?");
  assert.deepEqual(logged, []);
});

test("a link still gives a simple profile when the model can't help", async () => {
  answer = noCredit;
  const r = await post("/api/onboarding/profile-from-link", { url: pageUrl });
  assert.equal(r.status, 200);
  assert.equal(r.data.profile.displayName, "Sam Example");
  assert.match(r.data.profile.summary, /school garden/);
  assert.doesNotMatch(JSON.stringify(r.data), /credit|anthropic/i);
  assert.match(logged.join("\n"), /credit balance is too low/);
});
