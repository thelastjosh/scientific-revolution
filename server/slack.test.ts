/** Signed DMs and task delivery through the real app and a throwaway local Postgres. */
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { once } from "node:events";
import { after, before, test } from "node:test";
import { eq, sql } from "drizzle-orm";
import {
  networkTasks, onboardingInvites, organizations, slackConnectorCodes, slackEvents, slackInterviews, users,
} from "@shared/schema";
import { createApp } from "./app";
import { SESSION_COOKIE_NAME, signSessionToken } from "./auth";
import { getDb } from "./db";

const host = new URL(process.env.POSTGRES_URL ?? "postgres://unset").hostname;
assert.ok(["localhost", "127.0.0.1"].includes(host), "Use a local test database only.");
const run = randomBytes(6).toString("hex");
const id = "slack-" + run;
const channelId = "D" + run.toUpperCase();
Object.assign(process.env, {
  VERCEL: "0", SESSION_SECRET: randomBytes(32).toString("hex"), APP_BASE_URL: "https://example.org",
  SLACK_ONBOARDING_ENABLED: "true", SLACK_BOT_TOKEN: "test", SLACK_SIGNING_SECRET: run,
  SLACK_ONBOARDING_DEFAULT_INVITE_TOKEN: id, ANTHROPIC_API_KEY: "",
});
const db = getDb()!;
const http = fetch;
const posts: string[] = [];
const logs: string[] = [];
const log = console.log;
let base: string;
let cookie: string;
let server: import("node:http").Server;

before(async () => {
  console.log = (...args) => void logs.push(args.join(" "));
  globalThis.fetch = async (url, init) => {
    assert.equal(String(url), "https://slack.com/api/chat.postMessage");
    assert.equal(init?.method, "POST");
    assert.equal(new Headers(init.headers).get("Authorization"), "Bearer test");
    const { text, channel } = JSON.parse(String(init.body));
    assert.equal(channel, channelId);
    posts.push(text);
    return Response.json({ ok: true, ts: run + "." + posts.length });
  };
  await db.insert(users).values({
    id, firstName: "A", lastName: "Member", email: id + "@example.org", passwordHash: "unused",
  });
  await db.insert(organizations).values({ id, name: "Test" });
  await db.insert(onboardingInvites).values({ token: id, organizationId: id });
  cookie = SESSION_COOKIE_NAME + "=" + await signSessionToken(id);
  server = (await createApp()).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  base = "http://127.0.0.1:" + address.port;
});

after(async () => {
  globalThis.fetch = http;
  console.log = log;
  server?.close();
  await db.delete(slackEvents).where(eq(slackEvents.id, id));
  await db.delete(onboardingInvites).where(eq(onboardingInvites.token, id));
  await db.delete(users).where(eq(users.id, id));
  await db.delete(organizations).where(eq(organizations.id, id));
  await db.$client.end();
});

test("a retried DM gets one reply, with a private link that matches the invite and expires", async () => {
  const text = "My private introduction " + run;
  const body = JSON.stringify({
    type: "event_callback", event_id: id, team_id: "T123",
    event: { type: "message", channel_type: "im", channel: channelId, user: "U" + run.toUpperCase(), text },
  });
  const ts = String(Math.floor(Date.now() / 1000));
  const mac = createHmac("sha256", run).update(`v0:${ts}:${body}`).digest("hex");
  const send = () => http(base + "/api/webhooks/slack/events", {
    method: "POST", body,
    headers: { "Content-Type": "application/json", "X-Slack-Request-Timestamp": ts, "X-Slack-Signature": "v0=" + mac },
  });
  const replies = await Promise.all([send(), send()]);
  assert.deepEqual(replies.map(r => r.status), [200, 200]);
  assert.equal(posts.length, 1);
  const url = new URL(posts[0].split("\n").at(-1)!);
  assert.equal(url.searchParams.get("invite"), id);
  const token = url.hash.slice("#resume=".length);
  assert.match(token, /^slack-[a-f0-9]{64}$/);
  async function resume(query: string) {
    const r = await http(base + "/api/onboarding/bootstrap" + query, { headers: { "X-Interview-Token": token } });
    assert.equal(r.status, 200);
    assert.match(r.headers.get("cache-control")!, /no-store/);
    return (await r.json()).interview;
  }
  assert.equal(await resume(""), undefined);
  const turns = await resume(url.search);
  assert.equal(turns[0].content, text);
  assert.match(turns[1].content, /unavailable/);
  assert.equal(JSON.stringify(turns).includes(token), false);
  await db.update(slackInterviews).set({ updatedAt: sql`now() - interval '7 days'` }).where(eq(slackInterviews.id, id));
  assert.equal(await resume(url.search), undefined);
  const invite = await db.query.onboardingInvites.findFirst({ where: eq(onboardingInvites.token, id) });
  assert.equal(invite?.useCount, 0);
  assert.ok(!logs.some(line => line.includes(text) || line.includes(token)));
});

test("only a fresh, matching code connects a DM, and opening a task sends one handoff", async () => {
  posts.length = 0;
  const path = "/api/connectors/mine/slack";
  const call = (method: string, route: string, body: object) => http(base + route, {
    method, headers: { cookie, "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const requestCode = () => call("POST", path + "/code", { credential: { channelId } });
  const connect = (code: string, address = channelId) => call("PUT", path, { credential: { channelId: address }, code });
  const getCode = () => posts.at(-1)!.match(/\b[a-f0-9]{16}\b/)![0];
  Object.assign(process.env, { VERCEL: "1", VERCEL_ENV: "preview" });
  try {
    assert.equal((await requestCode()).status, 400);
    assert.equal((await connect("wrong")).status, 403);
    assert.equal(posts.length, 0);
  } finally {
    process.env.VERCEL = "0";
  }
  assert.equal((await requestCode()).status, 200);
  assert.equal((await requestCode()).status, 400);
  assert.equal(posts.length, 1);
  const expired = getCode();
  await db.update(slackConnectorCodes).set({ createdAt: sql`now() - interval '10 minutes'` })
    .where(eq(slackConnectorCodes.userId, id));
  assert.equal((await connect(expired)).status, 400);
  assert.equal((await requestCode()).status, 200);
  const code = getCode();
  assert.equal((await connect(code, "DOTHER")).status, 400);
  assert.equal((await connect("wrong")).status, 400);
  const attempts = await Promise.all([connect(code), connect(code)]);
  assert.deepEqual(attempts.map(r => r.status).sort(), [200, 400]);
  await db.insert(networkTasks).values({
    id, ownerUserId: id, organizationId: id, title: "Book the hall", description: "For Friday",
  });
  const open = () => call("PUT", "/api/tasks/" + id, { status: "open" });
  assert.equal((await open()).status, 200);
  assert.equal((await open()).status, 200);
  assert.equal(posts.length, 3);
  assert.match(posts[2], /Book the hall[\s\S]+For Friday/);
  assert.ok(!logs.some(line => line.includes(code) || line.includes(channelId) || line.includes("Book the hall")));
});
