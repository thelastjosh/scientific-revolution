import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { beforeEach, test, type TestContext } from "node:test";
import express from "express";
import { getAdapter, listCatalog, listSendCapableConnectorIds } from "../connectors/registry";
import { advanceInterview, type ChatTurn } from "../onboarding-chat";
import { consumeSlackCode, requestSlackCode } from "./connector-code";
import { downloadCv, registerSlackWebhook } from "./inbound";
import type { OnboardingInvite } from "@shared/schema";

const request = fetch;
const message = {
  type: "event_callback", team_id: "T123", event_id: "Ev1",
  event: { type: "message", channel_type: "im", channel: "D12345", user: "U12345", text: "Hello" },
};

beforeEach(() => {
  Object.assign(process.env, {
    VERCEL: "0", SLACK_ONBOARDING_ENABLED: "true", APP_BASE_URL: "https://example.org",
    SLACK_BOT_TOKEN: randomBytes(16).toString("hex"), SLACK_SIGNING_SECRET: randomBytes(16).toString("hex"),
    SLACK_ONBOARDING_MAX_TURNS: "10",
  });
});

function harness(t: TestContext) {
  const app = express();
  app.use(express.json({ verify(req, _res, buf) { req.rawBody = buf; } }));
  const seen = new Set<string>();
  const messages: ChatTurn[] = [];
  const sent: string[] = [];
  const model = t.mock.fn(async (): Promise<string> => messages.length === 1 ? "What would you like to do?" : "Profile summary for your review.");
  let token: string | null = null;
  registerSlackWebhook(app, {
    store: {
      async claim(id, sender, content) {
        if (seen.has(id)) return;
        seen.add(id);
        messages.push({ role: "user", content });
        return { id: sender, messages, invite: { token: "shared" } as OnboardingInvite };
      },
      async finish(_id, _turns, resume) { token = resume; return true; },
      async sent() {},
    },
    advance: (invite, turns) => advanceInterview(invite, turns, model),
    send: async input => {
      sent.push(input.text);
      return { ok: true, externalId: "1" };
    },
  });
  const server = app.listen(0, "127.0.0.1");
  t.after(() => { server.close(); });
  async function post(body: object, options: { offset?: number; unsigned?: boolean; noTimestamp?: boolean; bad?: boolean; retry?: boolean } = {}) {
    if (!server.listening) await new Promise(resolve => server.once("listening", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const raw = JSON.stringify(body, null, 2);
    const ts = Math.floor(Date.now() / 1000) + (options.offset ?? 0);
    const mac = createHmac("sha256", process.env.SLACK_SIGNING_SECRET!).update("v0:" + ts + ":" + raw).digest("hex");
    const route = options.retry ? "internal" : "api";
    return request(`http://127.0.0.1:${address.port}/${route}/webhooks/slack/events`, {
      method: "POST", body: options.bad ? raw + " " : raw,
      headers: {
        "Content-Type": "application/json",
        ...(!options.noTimestamp && { "X-Slack-Request-Timestamp": String(ts) }),
        ...(!options.unsigned && { "X-Slack-Signature": "v0=" + mac }),
        ...(options.retry && { "X-Slack-Retry-Num": "1" }),
      },
    });
  }
  return { post, messages, model, seen, sent, token: () => token };
}

test("the challenge needs a fresh signature over the exact bytes", async t => {
  const { post } = harness(t);
  const challenge = { type: "url_verification", challenge: "sample" };
  for (const options of [{ unsigned: true }, { noTimestamp: true }, { bad: true }, { offset: -301 }, { offset: 310 }]) {
    assert.equal((await post(challenge, options)).status, 401);
  }
  assert.deepEqual(await (await post(challenge)).json(), { challenge: "sample" });
});

test("disabled, insecure and preview deployments skip processing", async t => {
  const { post, seen } = harness(t);
  delete process.env.SLACK_ONBOARDING_ENABLED;
  assert.equal((await post(message)).status, 404);
  process.env.SLACK_ONBOARDING_ENABLED = "true";
  process.env.APP_BASE_URL = "http://example.org";
  assert.equal((await post(message)).status, 404);
  Object.assign(process.env, { APP_BASE_URL: "https://example.org", VERCEL: "1", VERCEL_ENV: "preview" });
  assert.equal((await post(message)).status, 404);
  assert.equal(seen.size, 0);
});

test("ignore bots, app messages, edits, channels and non-message events", async t => {
  const { post, seen } = harness(t);
  for (const fields of [
    { bot_id: "B" }, { app_id: "A" }, { bot_profile: {} }, { subtype: "bot_message" },
    { subtype: "message_changed" }, { subtype: "message_deleted" }, { subtype: "channel_join" },
    { channel_type: "channel" }, { channel_type: "mpim" }, { channel: "C123" }, { type: "reaction_added" },
  ]) assert.equal((await post({ ...message, event: { ...message.event, ...fields } })).status, 200);
  assert.equal(seen.size, 0);
});

test("a signed DM reaches the interview as readable text, with links and entities decoded once", async t => {
  const { post, messages } = harness(t);
  const text = "R&amp;D &lt;team&gt; at <https://example.org|example.org>, <mailto:a@b.com|a@b.com>\n" +
    "<https://example.org/?a=1&amp;b=2|My work> <https://example.org/cv> <mailto:me@example.org>\n" +
    "Literal &amp;lt; and &lt;https://example.org|example.org&gt;";
  assert.equal((await post({ ...message, event: { ...message.event, text } })).status, 200);
  assert.equal(messages[0].content,
    "R&D <team> at example.org, a@b.com\n" +
    "My work (https://example.org/?a=1&b=2) https://example.org/cv me@example.org\n" +
    "Literal &lt; and <https://example.org|example.org>");
});

test("retries use the same claim across routes, including while the first turn runs", async t => {
  const { post, model, sent } = harness(t);
  let release!: (text: string) => void;
  let started!: () => void;
  const running = new Promise<void>(resolve => { started = resolve; });
  model.mock.mockImplementationOnce(() => new Promise(resolve => { release = resolve; started(); }));
  const first = post(message);
  await Promise.race([running, first.then(() => assert.fail("model never started"))]);
  assert.equal((await post(message, { retry: true })).status, 200);
  release("What are your interests?");
  await first;
  await post(message);
  assert.equal(model.mock.callCount(), 1);
  assert.equal(sent.length, 1);
  await post({ ...message, event_id: "Ev2" }, { retry: true });
  assert.equal(sent.length, 2);
});

test("the shared interviewer wraps up with a private seven-day link outside the transcript", async t => {
  const { post, sent, token, messages } = harness(t);
  await post(message);
  assert.equal(token(), null);
  await post({ ...message, event_id: "Ev2", event: { ...message.event, text: "I teach." } });
  assert.match(token()!, /^slack-[0-9a-f]{64}$/);
  assert.ok(sent[1].includes("seven days") && sent[1].endsWith("https://example.org/?invite=shared#resume=" + token()));
  assert.equal(messages.length, 4);
  assert.equal(messages[3].content, "Profile summary for your review.");
});

test("model outage and turn cap both hand off to the web", async t => {
  const outage = harness(t);
  outage.model.mock.mockImplementationOnce(async () => { throw new Error("offline"); });
  await outage.post(message);
  assert.match(outage.sent[0], /unavailable.*\s+.*seven days.*\s+.*#resume=/);
  process.env.SLACK_ONBOARDING_MAX_TURNS = "1";
  const capped = harness(t);
  await capped.post(message);
  assert.match(capped.sent[0], /#resume=/);
});

test("CV downloads reject foreign hosts and redirects, and stop at the streamed byte cap", async t => {
  const safe = "https://files.slack.com/cv";
  const file = (url_private: string) => ({ name: "cv.docx", url_private, size: 100 });
  const mock = t.mock.method(globalThis, "fetch", async () => Response.redirect("https://example.org"));
  for (const url of ["http://files.slack.com/", safe.replace(".com", ".com.example.org"),
    "https://files.slack.com@example.org/", "https://files.slack.com:8443/", "https://example.org/"]) {
    assert.equal(await downloadCv(file(url), "test"), undefined);
  }
  await downloadCv({ ...file(safe), size: 4194305 }, "test");
  assert.equal(mock.mock.callCount(), 0);
  assert.equal(await downloadCv(file(safe), "test"), undefined);
  assert.equal(mock.mock.callCount(), 1);
  assert.equal(String(mock.mock.calls[0].arguments[0]), safe);
  const init = mock.mock.calls[0].arguments[1] as RequestInit;
  assert.equal(init.method ?? "GET", "GET");
  assert.equal(init.redirect, "manual");
  assert.ok(init.signal);
  assert.equal(new Headers(init.headers).get("Authorization"), "Bearer test");
  let cancelled = false;
  mock.mock.mockImplementation(async () => new Response(new ReadableStream({
    start(c) { c.enqueue(new Uint8Array(4194304)); c.enqueue(new Uint8Array(1)); },
    cancel() { cancelled = true; },
  })));
  const { post, messages, sent } = harness(t);
  await post({ ...message, event: { ...message.event, subtype: "file_share", text: "", files: [file(safe)] } });
  assert.ok(cancelled);
  assert.match(messages[0].content, /CV unreadable/);
  assert.equal(sent.length, 1);
});

/** Keep the real HTTP request, replacing only the Slack host with a loopback server. */
async function slackApi(t: TestContext, responses: Response[]) {
  const calls: { method?: string; url: string; auth?: string; type?: string; body: unknown }[] = [];
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    calls.push({
      method: req.method, url: req.url!, auth: req.headers.authorization,
      type: req.headers["content-type"], body: JSON.parse(raw),
    });
    const response = responses.shift();
    res.writeHead(response?.status ?? 500, Object.fromEntries(response?.headers ?? []));
    res.end(await response?.text());
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.close(); });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  t.mock.method(globalThis, "fetch", async (input: string, init: RequestInit) => {
    const url = new URL(input);
    assert.equal(url.origin, "https://slack.com");
    assert.equal(init.redirect, "error");
    assert.ok(init.signal);
    return request(`http://127.0.0.1:${address.port}${url.pathname}${url.search}`, init);
  });
  return calls;
}

test("the connector accepts one DM or member ID and opens a DM only for members", async t => {
  const adapter = getAdapter("slack")!;
  assert.ok(listSendCapableConnectorIds().includes("slack"));
  for (const input of [{}, { userId: "D123" }, { channelId: "C123" }, { channelId: "D123", userId: "U123" }]) {
    assert.equal(adapter.validateSetup(input).ok, false);
  }
  const calls = await slackApi(t, [
    Response.json({ ok: true, channel: { id: "D12345" } }),
    Response.json({ ok: true, ts: "1.23" }),
    Response.json({ ok: true, ts: "1.23" }),
  ]);
  for (const input of [{ userId: "U12345" }, { channelId: "D12345" }]) {
    const setup = adapter.validateSetup(adapter.parseCredentialRef(JSON.stringify(input)));
    assert.ok(setup.ok);
    assert.deepEqual(await adapter.sendText({ address: setup.address, text: "hello" }), { ok: true, externalId: "1.23" });
  }
  const headers = {
    method: "POST", auth: "Bearer " + process.env.SLACK_BOT_TOKEN, type: "application/json; charset=utf-8",
  };
  const post = {
    ...headers, url: "/api/chat.postMessage",
    body: { channel: "D12345", text: "hello", mrkdwn: false, unfurl_links: false, unfurl_media: false },
  };
  assert.deepEqual(calls, [
    { ...headers, url: "/api/conversations.open", body: { users: "U12345" } }, post, post,
  ]);
});

test("the connector escapes Slack control characters in the posted text", async t => {
  const calls = await slackApi(t, [Response.json({ ok: true, ts: "1.23" })]);
  const result = await getAdapter("slack")!.sendText({
    address: "D12345", text: 'R&D <team> "a" & <@U123> https://example.org/?a=1&b=2',
  });
  assert.ok(result.ok);
  assert.deepEqual(calls[0].body, {
    channel: "D12345", mrkdwn: false, unfurl_links: false, unfurl_media: false,
    text: 'R&amp;D &lt;team&gt; "a" &amp; &lt;@U123&gt; https://example.org/?a=1&amp;b=2',
  });
});

test("Slack refusals, rate limits and uncertain sends stay private and are never retried", async t => {
  const calls = await slackApi(t, [
    Response.json({ ok: false, error: "user_not_found" }),
    Response.json({ ok: true, channel: { id: "C12345" } }),
    Response.json({ ok: false, error: "channel_not_found" }),
    new Response("slow down", { status: 429, headers: { "Retry-After": "30" } }),
    new Response("upstream failed", { status: 503 }),
    new Response("not JSON"),
    Response.json({ ok: true }),
  ]);
  const adapter = getAdapter("slack")!;
  for (let i = 0; i < 7; i++) {
    const address = i < 2 ? "U12345" : "D12345";
    assert.deepEqual(await adapter.sendText({ address, text: "hello" }), {
      ok: false, reason: i === 1 ? "invalid_slack_dm" : "slack_send_failed",
    });
    assert.equal(calls.length, i + 1);
    assert.equal(calls[i].url, i < 2 ? "/api/conversations.open" : "/api/chat.postMessage");
  }
});

test("Slack setup rejects missing proof and skips verification sends on previews", async t => {
  const mock = t.mock.method(globalThis, "fetch", async () => Response.json({ ok: true }));
  assert.equal(await consumeSlackCode("member", "D12345"), false);
  Object.assign(process.env, { VERCEL: "1", VERCEL_ENV: "preview" });
  assert.ok(!listCatalog().some(entry => entry.id === "slack"));
  assert.ok(!listSendCapableConnectorIds().includes("slack"));
  assert.ok(await requestSlackCode("member", { userId: "U12345" }));
  assert.equal(await consumeSlackCode("member", "D12345", "example"), false);
  assert.equal(mock.mock.callCount(), 0);
});
