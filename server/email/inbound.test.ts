import assert from "node:assert/strict";
import { test, beforeEach } from "node:test";
import { randomBytes } from "node:crypto";
import { advanceInterview, type ChatTurn } from "../onboarding-chat";
import { encodeTaskEmailRouteToken } from "../task-email-route-token";
import { firstCv, interviewConfig, interviewRoute, newText, replyAddress, type Inbound } from "./interview-message";
import type { SendAppEmailInput } from "./send-app-email";
import type { OnboardingInvite } from "@shared/schema";

import { routeInbound } from "./inbound";
import { findRouteTokenInRecipients } from "./apply-inbound-task-email";

const inbox = "join@example.org";
const sender = "visitor@example.net";
const id = "1".repeat(20);
const input: Inbound = {
  provider: "resend", externalEmailId: "first", from: sender, subject: "Re: Join",
  bodyText: "I teach.\n\nOn Monday a colleague wrote:\n> Old reply",
  bodyHtml: null, messageIdForThread: "<first@example.net>", recipientAddresses: [inbox],
  headers: { References: "<invite@example.org>", "Auto-Submitted": "no" },
};

beforeEach(() => {
  Object.assign(process.env, {
    VERCEL: "0", APP_BASE_URL: "https://example.org", EMAIL_FROM: "team@example.org",
    AGENTMAIL_INBOX_ID: "agent@example.org", ONBOARDING_EMAIL_INBOX: inbox,
    ONBOARDING_EMAIL_SECRET: randomBytes(32).toString("hex"), ONBOARDING_EMAIL_MAX_TURNS: "10",
  });
});

function harness() {
  const sent: SendAppEmailInput[] = [];
  const seen = new Set<string>();
  const messages: ChatTurn[] = [];
  const invite = { token: "sample", description: "Teaching" } as OnboardingInvite;
  let resume: string | null = null;
  const deps: NonNullable<Parameters<typeof routeInbound>[1]> = {
    task: async () => ({ routed: true, taskId: "task" }),
    store: {
      async claim(route, delivery, content) {
        if (seen.has(delivery) || resume) return;
        seen.add(delivery);
        messages.push({ role: "user", content });
        return { id: route.id ?? id, invite, messages, eventId: delivery };
      },
      async finish(_id, _messages, token) { resume = token; return true; },
      async sent() {},
    },
    advance: (context, turns) => advanceInterview(context, turns, async () =>
      turns.length === 1 ? "What would you like to teach?" : "Profile summary: You teach science."),
    async send(mail) {
      sent.push(mail);
      return { ok: true, provider: "resend", messageId: "outbound" };
    },
  };
  return { deps, sent, seen, messages, token: () => resume };
}

test("task recipients win and keep the case of signed tokens", async () => {
  process.env.TASK_EMAIL_ROUTE_SECRET = randomBytes(32).toString("hex");
  const token = encodeTaskEmailRouteToken({ taskId: "task", ownerUserId: "owner", exp: Date.now() + 60000 });
  const recipientAddresses = [inbox, "reply-" + token + "@example.org"];
  assert.equal(findRouteTokenInRecipients(recipientAddresses), token);
  const { deps, seen } = harness();
  assert.deepEqual(await routeInbound({ ...input, recipientAddresses }, deps), { routed: true, taskId: "task" });
  assert.equal(seen.size, 0);
});

test("preview and disabled inbox never claim, send or dispatch", async () => {
  const { deps, seen } = harness();
  delete process.env.ONBOARDING_EMAIL_SECRET;
  assert.equal((await routeInbound(input, deps)).routed, false);
  process.env.ONBOARDING_EMAIL_SECRET = randomBytes(32).toString("hex");
  Object.assign(process.env, { VERCEL: "1", VERCEL_ENV: "preview" });
  assert.equal((await routeInbound(input, deps)).routed, false);
  assert.equal((await routeInbound({ ...input, recipientAddresses: ["reply-task@example.org"] }, deps)).routed, false);
  assert.equal(seen.size, 0);
});

test("ignore loops, notifications, bounces, unrelated addresses and missing headers", () => {
  const config = interviewConfig()!;
  for (const from of [inbox, "Team <TEAM@example.org>", "agent@example.org", "join+tag@example.org",
    "mailer-daemon@example.net", "postmaster@example.net", "no-reply@example.net", "noreply@example.net"]) {
    assert.equal(interviewRoute({ ...input, from }, config), undefined);
  }
  const blocked: Inbound["headers"][] = [null, {}, { "AUTO-submitted": "auto-generated" }, { "return-path": "<>" },
    { "X-Auto-Response-Suppress": "All" }, ...["bulk", "list", "junk", "auto_reply"].map(Precedence => ({ Precedence }))];
  for (const headers of blocked) {
    assert.equal(interviewRoute({ ...input, headers }, config), undefined);
  }
  const address = replyAddress(config, sender, id);
  for (const target of ["other@example.org", address.replace("+1", "+2"), replyAddress(config, "other@example.net", id)]) {
    assert.equal(interviewRoute({ ...input, recipientAddresses: [target] }, config), undefined);
  }
});

test("remove quoted history in text and HTML, ignore unsafe attachments before download", async () => {
  assert.equal(newText(input), "I teach.");
  assert.equal(newText({ bodyText: "New\r\n-----Original Message-----\r\nOld", bodyHtml: null }), "New");
  assert.equal(newText({ bodyText: null, bodyHtml: "<p>New</p><blockquote>Old</blockquote>" }), "New");
  const downloadUrl = async () => undefined;
  assert.equal(firstCv([{ filename: "big.pdf", size: 5000000, downloadUrl }, { filename: "x.exe", size: 1, downloadUrl }]), undefined);
  assert.equal(firstCv([{ filename: "CV.DOCX", size: 100, downloadUrl }])?.filename, "CV.DOCX");
});

test("invite reply, simultaneous duplicate and follow-up keep one conversation and hand off once", async () => {
  const { deps, sent, messages, token } = harness();
  const address = replyAddress(interviewConfig()!, sender, id);
  const first = { ...input, recipientAddresses: [address] };
  await Promise.all([routeInbound(first, deps), routeInbound(first, deps)]);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].replyTo, address);
  assert.equal(sent[0].subject, "Re: Join");
  assert.equal(sent[0].headers?.["In-Reply-To"], "<first@example.net>");
  assert.equal(sent[0].headers?.References, "<invite@example.org> <first@example.net>");
  assert.equal(messages[0].content, "I teach.");
  assert.equal(token(), null);
  await routeInbound({ ...first, externalEmailId: "second", bodyText: "Science.", messageIdForThread: "<second@example.net>" }, deps);
  assert.equal(messages.length, 4);
  assert.match(messages[3].content, /Profile summary/);
  assert.match(token()!, /^[a-f0-9]{64}$/);
  assert.ok(sent[1].text?.endsWith("https://example.org/?invite=sample#resume=" + token()));
  assert.equal(sent[1].headers?.["In-Reply-To"], "<second@example.net>");
  assert.equal(sent[1].replyTo, address);
});

test("the cap and model outage both preserve the answer and offer the web handoff", async () => {
  for (const outage of [false, true]) {
    process.env.ONBOARDING_EMAIL_MAX_TURNS = outage ? "10" : "1";
    const { deps, sent, messages } = harness();
    if (outage) deps.advance = async () => { throw new Error("offline"); };
    await routeInbound(input, deps);
    await routeInbound({ ...input, externalEmailId: "second", recipientAddresses: [String(sent[0].replyTo)] }, deps);
    assert.equal(messages[0].content, "I teach.");
    assert.equal(sent.length, 1);
    assert.match(sent[0].text!, /Finish on Sourceful/);
    if (outage) assert.match(sent[0].text!, /unavailable/);
  }
});

test("duplicate deliveries skip attachment downloads and different providers have independent IDs", async () => {
  const { deps, sent } = harness();
  let downloads = 0;
  const attachments = [{
    filename: "cv.pdf", size: 25,
    downloadUrl: async () => { downloads++; return undefined; },
  }];
  await routeInbound({ ...input, attachments }, deps);
  await routeInbound({ ...input, attachments }, deps);
  assert.equal(downloads, 1);
  await routeInbound({ ...input, provider: "agentmail", attachments }, deps);
  assert.equal(downloads, 2);
  assert.equal(sent.length, 2);
});

test("startup names every missing setting once without printing the invite or the secret", t => {
  const warn = t.mock.method(console, "warn", () => {});
  for (const name of Object.keys(process.env)) {
    if (name.startsWith("ONBOARDING_EMAIL_")) delete process.env[name];
  }
  assert.equal(interviewConfig({ warnIfDisabled: true }), null);
  assert.equal(warn.mock.callCount(), 0);
  process.env.ONBOARDING_EMAIL_DEFAULT_INVITE_TOKEN = "private-invite";
  assert.equal(interviewConfig({ warnIfDisabled: true }), null);
  assert.equal(interviewConfig(), null);
  assert.equal(warn.mock.callCount(), 1);
  assert.deepEqual(warn.mock.calls[0].arguments, [
    "[interview] Email interviews are disabled. ONBOARDING_EMAIL_INBOX is missing. ONBOARDING_EMAIL_SECRET needs at least 32 characters.",
  ]);
  delete process.env.ONBOARDING_EMAIL_DEFAULT_INVITE_TOKEN;
});

test("startup explains an invalid inbox, a short secret or a non-HTTPS site without exposing values", t => {
  const warn = t.mock.method(console, "warn", () => {});
  process.env.ONBOARDING_EMAIL_INBOX = "a".repeat(11) + "@example.org";
  process.env.ONBOARDING_EMAIL_SECRET = "s".repeat(32);
  assert.ok(interviewConfig({ warnIfDisabled: true }));
  assert.equal(warn.mock.callCount(), 0);
  for (const [name, value, reason] of [
    ["ONBOARDING_EMAIL_INBOX", "a".repeat(12) + "@example.org", "more than 11 characters before @"],
    ["ONBOARDING_EMAIL_INBOX", "bad+tag@example.org", "valid email address"],
    ["ONBOARDING_EMAIL_SECRET", "s".repeat(31), "at least 32 characters"],
    ["APP_BASE_URL", "http://private.example.org", "HTTPS origin"],
  ]) {
    const saved = process.env[name]!;
    process.env[name] = value;
    warn.mock.resetCalls();
    assert.equal(interviewConfig({ warnIfDisabled: true }), null);
    assert.equal(warn.mock.callCount(), 1);
    const output = warn.mock.calls[0].arguments.join(" ");
    assert.ok(output.includes(name) && output.includes(reason));
    assert.ok(!output.includes(value));
    process.env[name] = saved;
  }
});
