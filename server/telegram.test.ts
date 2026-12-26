/** Real HTTP, sessions and throwaway Postgres. Only Telegram and the model are local stand-ins. */
import assert from "node:assert/strict";
import { createHash, randomBytes, randomInt } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, test } from "node:test";
import { eq, inArray, sql } from "drizzle-orm";
import express from "express";
import { channelCredentials, dmConnectTokens, dmEvents, dmInterviews, networkTasks, onboardingInvites, organizations, users } from "@shared/schema";
import { hashPassword } from "./auth";
import { getDb } from "./db";

const host = new URL(process.env.POSTGRES_URL ?? "postgres://unset").hostname;
assert.ok(["localhost", "127.0.0.1"].includes(host), "Use a migrated, throwaway local database.");
const db = getDb()!;
const run = randomBytes(8).toString("hex");
const email = `telegram-${run}@example.org`;
const invite = "shared-" + run;
const secret = randomBytes(24).toString("hex");
const token = "123456:TEST_BOT_TOKEN";
const webhook = "/api/webhooks/telegram/inbound";
const linkPath = "/api/connectors/telegram/connect-link";
const chat = randomInt(10000000, 99999999);
const sendPath = `/bot${token}/sendMessage`;
const realFetch = globalThis.fetch;
const realLog = console.log;
const realError = console.error;
const logs: string[] = [];
const calls: string[] = [];
const sent: { chat_id: string; text: string }[] = [];
const turns: { role: string; content: string }[][] = [];
let modelAnswer: string;
let pauseModel: (() => Promise<void>) | undefined;
let base: string, cookie: string, userId: string;
let server: Server, upstream: Server;
let sequence = Date.now();
const port = (s: Server) => "http://127.0.0.1:" + (s.address() as AddressInfo).port;

function post(path: string, body: unknown, headers: Record<string, string> = {}, method = "POST") {
  return realFetch(base + path, {
    method, headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body),
  });
}

function update(text: string, id = chat, fields = {}) {
  return { update_id: ++sequence, message: {
    from: { id, is_bot: false, username: "private_test_label" }, chat: { type: "private", id }, text, ...fields,
  } };
}

async function deliver(body: unknown, expected = 200) {
  const response = await post(webhook, body, { "X-Telegram-Bot-Api-Secret-Token": secret });
  assert.equal(response.status, expected);
  if (expected === 200) assert.deepEqual(await response.json(), { ok: true });
}

async function link() {
  const r = await post(linkPath, {}, { cookie });
  assert.equal(r.status, 201);
  assert.match(r.headers.get("cache-control")!, /no-store/);
  const { url, expiresAt } = await r.json();
  assert.match(url, /^https:\/\/t\.me\/ExampleBot\?start=connect_[\w-]{1,56}$/);
  assert.ok(Math.abs(Date.parse(expiresAt) - Date.now() - 600000) < 5000);
  assert.ok(!logs.join("").includes(url));
  return "/start " + new URL(url).searchParams.get("start");
}

async function mine() {
  const r = await realFetch(base + "/api/connectors/mine", { headers: { cookie } });
  assert.equal(r.status, 200);
  return (await r.json()).connectors;
}

async function resume(key: string, suffix = "") {
  const r = await realFetch(base + "/api/onboarding/bootstrap" + suffix, {
    headers: { "X-Interview-Token": key },
  });
  assert.equal(r.status, 200);
  assert.match(r.headers.get("cache-control")!, /no-store/);
  return (await r.json()).interview;
}

before(async () => {
  console.log = console.error = (...args) => void logs.push(args.join(" "));
  Object.assign(process.env, {
    TELEGRAM_WEBHOOK_SECRET: secret, TELEGRAM_BOT_TOKEN: token, TELEGRAM_BOT_USERNAME: "@ExampleBot",
    APP_BASE_URL: "https://example.org", ANTHROPIC_API_KEY: "local-model-test", SESSION_SECRET: run,
  });
  delete process.env.VERCEL;
  const stub = express();
  stub.use(express.json());
  stub.use((req, res, next) => {
    calls.push(req.method + " " + req.originalUrl);
    if (req.get("X-Telegram-Bot-Api-Secret-Token")) return res.sendStatus(400);
    next();
  });
  stub.post(sendPath.replace(":", "\\:"), (req, res) => {
    if (!req.is("application/json")) return res.sendStatus(415);
    sent.push(req.body);
    res.json({ ok: true, result: { message_id: sent.length } });
  });
  stub.get(`/bot${token}/getFile`.replace(":", "\\:"), (req, res) => {
    if (req.query.file_id === "missing") return res.sendStatus(404);
    if (req.query.file_id === "oversize") {
      return res.json({ ok: true, result: { file_path: "documents/big.pdf", file_size: 5 * 1024 * 1024 } });
    }
    res.json({ ok: true, result: { file_path: "documents/cv.pdf" } });
  });
  stub.get(`/file/bot${token}/documents/cv.pdf`.replace(":", "\\:"), (_req, res) => {
    res.type("application/pdf").send(pdf("BT /F1 12 Tf 20 100 Td (Local botanist) Tj ET"));
  });
  stub.post("/v1/messages", async (req, res) => {
    turns.push(req.body.messages);
    await pauseModel?.();
    if (!modelAnswer) return res.sendStatus(503);
    res.json({ content: [{ type: "text", text: modelAnswer }] });
  });
  await new Promise<void>(resolve => { upstream = stub.listen(0, "127.0.0.1", resolve); });
  process.env.ANTHROPIC_BASE_URL = port(upstream);
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin === port(upstream)) return realFetch(input, init);
    assert.equal(url.origin, "https://api.telegram.org");
    return realFetch(port(upstream) + url.pathname + url.search, init);
  };
  const { createApp } = await import("./app");
  const app = await createApp();
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", resolve); });
  base = port(server);
  const [user] = await db.insert(users).values({
    email, passwordHash: await hashPassword(run), firstName: "Test", lastName: "Person",
  }).returning();
  userId = user.id;
  await db.insert(onboardingInvites).values({ token: invite });
  const login = await post("/api/auth/login", { email, password: run });
  assert.equal(login.status, 200);
  cookie = login.headers.get("set-cookie")!.split(";")[0];
});

beforeEach(() => {
  calls.length = sent.length = turns.length = 0;
  modelAnswer = "How would you like to help?";
  delete process.env.TELEGRAM_ONBOARDING_ENABLED;
  delete process.env.DM_ONBOARDING_MAX_TURNS;
  delete process.env.TELEGRAM_ONBOARDING_DEFAULT_INVITE_TOKEN;
});

after(async () => {
  console.log = realLog;
  console.error = realError;
  globalThis.fetch = realFetch;
  server?.close();
  upstream?.close();
  const ids = Array.from({ length: 8 }, (_, i) => String(chat + i));
  await db.delete(dmEvents).where(inArray(dmEvents.senderId, ids));
  await db.delete(dmInterviews).where(inArray(dmInterviews.externalChatId, ids));
  await db.delete(onboardingInvites).where(eq(onboardingInvites.token, invite));
  await db.delete(users).where(eq(users.email, email));
  await db.$client.end();
});

test("Only signed-in members get a link, and only the secret header admits private human messages", async () => {
  assert.equal((await post(linkPath, {})).status, 401);
  assert.equal((await post("/api/connectors/mine/telegram", { chatId: String(chat) }, { cookie }, "PUT")).status, 400);
  delete process.env.TELEGRAM_WEBHOOK_SECRET;
  assert.equal((await post(linkPath, {}, { cookie })).status, 503);
  assert.equal((await post(webhook, update("/start"))).status, 503);
  process.env.TELEGRAM_WEBHOOK_SECRET = secret;
  const body = update("/start");
  assert.equal((await post(webhook, body)).status, 401);
  assert.equal((await post(webhook, body, { "X-Telegram-Secret": secret })).status, 401);
  assert.equal((await post(webhook, body, { "X-Telegram-Bot-Api-Secret-Token": "x".repeat(secret.length) })).status, 401);
  await deliver(body); // Onboarding is off by default.
  process.env.TELEGRAM_ONBOARDING_ENABLED = "true";
  await deliver(update("/start", chat, { chat: { id: chat, type: "group" } }));
  await deliver(update("/start", chat, { from: { id: chat, is_bot: true } }));
  assert.deepEqual(calls, []);
  assert.deepEqual(await mine(), []);
});

test("Previews do not create links, save a turn or contact a provider", async () => {
  Object.assign(process.env, { VERCEL: "1", VERCEL_ENV: "preview", TELEGRAM_ONBOARDING_ENABLED: "true" });
  try {
    assert.equal((await post(linkPath, {}, { cookie })).status, 403);
    const body = update("Hello");
    await deliver(body);
    assert.deepEqual(await db.select().from(dmEvents).where(eq(dmEvents.externalEventId, String(body.update_id))), []);
    assert.deepEqual(calls, []);
  } finally {
    delete process.env.VERCEL;
    delete process.env.VERCEL_ENV;
  }
});

test("Signed links expire in ten minutes, are replaced on request and work just once", async () => {
  const old = await link();
  const expired = await link();
  await deliver(update(old));
  await db.update(dmConnectTokens).set({ expiresAt: new Date(Date.now() - 1000) })
    .where(eq(dmConnectTokens.userId, userId));
  await deliver(update(expired));
  const command = await link();
  await deliver(update(command.slice(0, -1) + (command.endsWith("x") ? "y" : "x")));
  assert.deepEqual(await mine(), []);
  assert.equal(sent.length, 3);
  for (const reply of sent) assert.match(reply.text, /expired/);

  process.env.TELEGRAM_WEBHOOK_SECRET = randomBytes(24).toString("hex");
  assert.equal((await post(webhook, update(command), {
    "X-Telegram-Bot-Api-Secret-Token": process.env.TELEGRAM_WEBHOOK_SECRET,
  })).status, 200);
  assert.deepEqual(await mine(), []);
  process.env.TELEGRAM_WEBHOOK_SECRET = secret;
  const body = update(command);
  await deliver(body);
  await deliver(body);
  assert.equal(sent.length, 5);
  assert.match(sent.at(-1)!.text, /connected/);
  assert.equal(sent.at(-1)!.chat_id, String(chat));
  await deliver(update(command, chat + 1));
  assert.match(sent.at(-1)!.text, /expired/);
  const [connector] = await mine();
  assert.equal(connector.status, "active");
  assert.equal(connector.accountLabel, "@private_test_label");
  const [row] = await db.select().from(channelCredentials).where(eq(channelCredentials.userId, userId));
  assert.deepEqual(JSON.parse(row.credentialRef), { chatId: String(chat) });
  assert.deepEqual(calls, Array(6).fill("POST " + sendPath));
  assert.ok(!logs.join("").includes("private_test_label"));

  const reconnect = await link();
  await deliver(update(reconnect, chat + 1));
  assert.equal((await mine()).length, 1);
  assert.equal((await post("/api/connectors/mine/telegram/test", {}, { cookie })).status, 200);
  assert.equal(sent.at(-1)!.chat_id, String(chat + 1));

  const pending = await link();
  assert.equal((await post("/api/connectors/mine/telegram", {}, { cookie }, "DELETE")).status, 200);
  await deliver(update(pending));
  assert.deepEqual(await mine(), []);
});

test("A connected member’s task reply goes to the dashboard, never into an interview", async () => {
  process.env.TELEGRAM_ONBOARDING_ENABLED = "true";
  const id = chat + 6;
  const organizationId = "org-" + run;
  const taskId = "task-" + run;
  await db.insert(organizations).values({ id: organizationId, name: "Local Gardens" });
  try {
    await deliver(update(await link(), id));
    await db.insert(networkTasks).values({
      id: taskId, ownerUserId: userId, organizationId, title: "Plant trees", description: "Bring a spade.",
    });
    const opened = await post("/api/tasks/" + taskId, { status: "open" }, { cookie }, "PUT");
    assert.equal(opened.status, 200);
    assert.match(sent[1].text, /\[Task\] Plant trees/);
    const reply = update("Yes, who do I talk to?", id, { reply_to_message: { message_id: 2 } });
    await deliver(reply);
    await deliver(reply);
    assert.deepEqual(calls, Array(3).fill("POST " + sendPath));
    assert.doesNotMatch(sent[1].text, /reply to this email/i);
    assert.match(sent[1].text, /dashboard/i);
    assert.equal(sent[2].chat_id, String(id));
    assert.match(sent[2].text, /https:\/\/example\.org\/dashboard/);
    assert.deepEqual(await db.select().from(dmInterviews).where(eq(dmInterviews.externalChatId, String(id))), []);
  } finally {
    await post("/api/connectors/mine/telegram", {}, { cookie }, "DELETE");
    await db.delete(networkTasks).where(eq(networkTasks.id, taskId));
    await db.delete(organizations).where(eq(organizations.id, organizationId));
  }
});

test("Oversized and unsupported CVs get one clear answer with or without a caption", async () => {
  process.env.TELEGRAM_ONBOARDING_ENABLED = "true";
  const id = chat + 7;
  for (const document of [
    { file_id: "large", file_name: "CV.pdf", file_size: 6 * 1024 * 1024 },
    { file_id: "old", file_name: "CV.doc", file_size: 1234 },
  ]) {
    for (const caption of [undefined, "Here is my CV"]) {
      const body = update("", id, { text: undefined, document, caption });
      await deliver(body);
      await deliver(body);
    }
  }
  assert.deepEqual(calls, Array(4).fill("POST " + sendPath));
  for (const reply of sent) {
    assert.equal(reply.chat_id, String(id));
    assert.match(reply.text, /PDF or DOCX.*4 MiB/);
  }
  assert.deepEqual(await db.select().from(dmInterviews).where(eq(dmInterviews.externalChatId, String(id))), []);
});

test("A CV reaches the next turn once and the private web link lasts seven days for the same invite", async () => {
  process.env.TELEGRAM_ONBOARDING_ENABLED = "true";
  process.env.TELEGRAM_ONBOARDING_DEFAULT_INVITE_TOKEN = invite;
  await deliver(update("/start"));
  assert.equal(sent[0].text, modelAnswer);
  modelAnswer = "Profile summary: A botanist who can help with gardens.";
  const cv = update("", chat, { document: { file_id: "abc+def", file_name: "CV.pdf", file_size: 800 } });
  await deliver(cv);
  await deliver(cv);
  assert.deepEqual(calls, [
    "POST /v1/messages", "POST " + sendPath,
    `GET /bot${token}/getFile?file_id=abc%2Bdef`, `GET /file/bot${token}/documents/cv.pdf`,
    "POST /v1/messages", "POST " + sendPath,
  ]);
  assert.deepEqual(turns[1][1], { role: "assistant", content: sent[0].text });
  assert.match(turns[1][2].content, /CV excerpt:\nLocal botanist/);
  const key = sent[1].text.match(/#resume=([a-f0-9]{64})$/)![1];
  assert.ok(sent[1].text.includes(`https://example.org/?invite=${invite}#resume=`));
  assert.equal(await resume(key), undefined);
  const query = "?invite=" + invite;
  delete process.env.TELEGRAM_ONBOARDING_ENABLED;
  assert.equal(await resume(key, query), undefined);
  process.env.TELEGRAM_ONBOARDING_ENABLED = "true";
  assert.deepEqual(await resume(key, query), [...turns[1], { role: "assistant", content: modelAnswer }]);
  const [row] = await db.select().from(dmInterviews).where(eq(dmInterviews.externalChatId, String(chat)));
  assert.equal(row.resumeTokenHash, createHash("sha256").update(key).digest("hex"));
  await db.update(dmInterviews).set({ updatedAt: new Date(Date.now() - 7 * 86400000 - 1000) })
    .where(eq(dmInterviews.id, row.id));
  assert.equal(await resume(key, query), undefined);
  for (const value of [key, secret, token, "Local botanist"]) assert.ok(!logs.join("").includes(value));
});

test("An unreadable file and a model outage still leave a web handoff with the original message", async () => {
  process.env.TELEGRAM_ONBOARDING_ENABLED = "true";
  modelAnswer = "";
  await deliver(update("", chat + 2, { caption: "My work", document: { file_id: "missing", file_name: "CV.docx" }, text: undefined }));
  assert.deepEqual(calls, [`GET /bot${token}/getFile?file_id=missing`, "POST /v1/messages", "POST " + sendPath]);
  assert.match(sent[0].text, /couldn’t read/);
  const key = sent[0].text.split("#resume=")[1];
  assert.deepEqual(await resume(key), [{ role: "user", content: "My work\n\n[CV unreadable]" }]);
});

test("The turn limit preserves the link on long replies and three starts per day cap model calls", async () => {
  process.env.TELEGRAM_ONBOARDING_ENABLED = "true";
  process.env.DM_ONBOARDING_MAX_TURNS = "1";
  modelAnswer = "a".repeat(4200);
  for (let i = 0; i < 4; ++i) await deliver(update("Hi", chat + 3));
  assert.equal(turns.length, 3);
  assert.equal(sent.length, 3);
  assert.equal(sent[0].text.length, 4096);
  assert.match(sent[0].text, /#resume=[a-f0-9]{64}$/);
});

test("A second message waits for the first reply and can be delivered again exactly once", async () => {
  process.env.TELEGRAM_ONBOARDING_ENABLED = "true";
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  pauseModel = () => {
    started.resolve();
    return finish.promise;
  };
  const first = update("One", chat + 4);
  const second = update("Two", chat + 4);
  const processing = deliver(first);
  try {
    await Promise.race([started.promise, processing.then(() => assert.fail("No interview started"))]);
    await deliver(first);
    await deliver(second, 503);
  } finally {
    pauseModel = undefined;
    finish.resolve();
    await processing;
  }
  await deliver(second);
  await deliver(second);
  assert.equal(turns.length, 2);
  assert.equal(sent.length, 2);
  assert.deepEqual(turns[1].map(m => m.content), ["One", modelAnswer, "Two"]);
});

test("Only shared invitations work and a large CV is never downloaded", async () => {
  process.env.TELEGRAM_ONBOARDING_ENABLED = "true";
  process.env.TELEGRAM_ONBOARDING_DEFAULT_INVITE_TOKEN = invite;
  await db.update(onboardingInvites).set({ email }).where(eq(onboardingInvites.token, invite));
  try {
    await deliver(update("Hello", chat + 5));
    assert.deepEqual(calls, []);
  } finally {
    await db.update(onboardingInvites).set({ email: null }).where(eq(onboardingInvites.token, invite));
  }
  await deliver(update("", chat + 5, { document: { file_id: "oversize", file_name: "CV.pdf" } }));
  assert.deepEqual(calls, [`GET /bot${token}/getFile?file_id=oversize`, "POST /v1/messages", "POST " + sendPath]);
  assert.match(sent[0].text, /couldn’t read/);
});

test("Postgres enforces row security on the three new tables, including for their owner", async () => {
  const result = await db.execute(sql`select relname from pg_class where relnamespace = 'public'::regnamespace
    and relname in ('dm_interviews','dm_events','dm_connect_tokens') and relrowsecurity and relforcerowsecurity`);
  assert.equal(result.rowCount, 3);
});

/** A one-page PDF that draws `content`. */
function pdf(content: string): Buffer {
  const objects = [
    "<</Type/Catalog/Pages 2 0 R>>",
    "<</Type/Pages/Kids[3 0 R]/Count 1>>",
    "<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>",
    `<</Length ${content.length}>>stream\n${content}\nendstream`,
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
  ];
  let out = "%PDF-1.4\n";
  const offsets = objects.map((body, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return `${String(at).padStart(10, "0")} 00000 n \n`;
  });
  const xref = out.length;
  out += `xref\n0 6\n0000000000 65535 f \n${offsets.join("")}`;
  return Buffer.from(`${out}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`);
}
