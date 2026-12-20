import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { beforeEach, test } from "node:test";
import express from "express";
import type { OnboardingInvite } from "@shared/schema";
import { advanceInterview, type ChatTurn } from "../onboarding-chat";
import {
  checkTestSendRateLimit,
  registerConnectorRoutes,
  resetTestSendRateLimitForTest,
} from "../connector-routes";
import { createPhoneAdapter } from "../connectors/adapters/phone-adapter";
import { createSignalAdapter } from "../connectors/adapters/signal-adapter";
import { isConnectorAvailableForSetup, listCatalog } from "../connectors/registry";
import { downloadSafeAttachment, MAX_DM_ATTACHMENT_BYTES } from "./attachment";
import { normalizeSignalBridgeUrl, sha256Hex } from "./config";
import { processInboundDm, toPlainTextForSms, type ProcessDmDeps } from "./core";
import { registerDmRoutes } from "./routes";
import {
  computeSignalSignature,
  handleSignalWebhook,
  verifySignalSignature,
} from "./adapters/signal";
import {
  downloadTelegramDocument,
  handleTelegramUpdate,
  verifyTelegramSecret,
} from "./adapters/telegram";
import {
  computeTwilioSignature,
  EMPTY_TWIML_RESPONSE,
  handleTwilioSmsWebhook,
  isSmsOptOutKeyword,
  verifyTwilioSignature,
} from "./adapters/twilio-sms";
import type { DmChannel, DmConnectProvider, DmStore } from "./types";

const DM_ENV_KEYS = [
  "VERCEL",
  "VERCEL_ENV",
  "NODE_ENV",
  "APP_BASE_URL",
  "DM_ONBOARDING_MAX_TURNS",
  "TELEGRAM_BOT_TOKEN",
  "TELEGRAM_BOT_USERNAME",
  "TELEGRAM_WEBHOOK_SECRET",
  "TELEGRAM_ONBOARDING_ENABLED",
  "TELEGRAM_ONBOARDING_DEFAULT_INVITE_TOKEN",
  "SIGNAL_BRIDGE_URL",
  "SIGNAL_ACCOUNT_NUMBER",
  "SIGNAL_WEBHOOK_SECRET",
  "SIGNAL_ONBOARDING_ENABLED",
  "SIGNAL_ONBOARDING_DEFAULT_INVITE_TOKEN",
  "TWILIO_ACCOUNT_SID",
  "TWILIO_AUTH_TOKEN",
  "TWILIO_FROM_NUMBER",
  "TWILIO_WEBHOOK_URL",
  "SMS_ONBOARDING_ENABLED",
  "SMS_ONBOARDING_DEFAULT_INVITE_TOKEN",
] as const;

beforeEach(() => {
  for (const key of DM_ENV_KEYS) {
    delete process.env[key];
  }
  process.env.VERCEL = "0";
  process.env.NODE_ENV = "test";
  process.env.APP_BASE_URL = "https://example.org";
  resetTestSendRateLimitForTest();
});

type MemThread = {
  id: string;
  channel: DmChannel;
  externalChatId: string;
  externalSenderId: string;
  invite: OnboardingInvite | null;
  messages: ChatTurn[];
  cvExcerpt: string | null;
  resumeTokenHash: string | null;
  turnCount: number;
  status: "active" | "completed" | "opted_out";
  updatedAt: number;
};

function createMemoryHarness(opts?: {
  invite?: OnboardingInvite | null;
  advance?: ProcessDmDeps["advance"];
}) {
  const threads = new Map<string, MemThread>();
  const events = new Map<
    string,
    { id: string; channel: DmChannel; senderId: string; eventType: string; status: string; createdAt: number }
  >();
  const connectTokens = new Map<
    string,
    { userId: string; provider: DmConnectProvider; expiresAt: number; consumedAt: number | null }
  >();
  const sent: { chatId: string; text: string }[] = [];
  const linkedTelegram: { userId: string; chatId: string; accountLabel: string }[] = [];
  const linkedPhones: { provider: "signal" | "phone"; userId: string; phoneNumber: string }[] = [];
  let seq = 0;

  const store: DmStore = {
    async claimTurn(input) {
      const eventKey = `${input.channel}:${input.externalEventId}`;
      if (events.has(eventKey)) return null;

      const senderThreads = [...threads.values()]
        .filter((t) => t.channel === input.channel && t.externalSenderId === input.externalSenderId)
        .sort((a, b) => b.updatedAt - a.updatedAt);
      if (senderThreads[0]?.status === "opted_out") return null;

      const existing = [...threads.values()]
        .filter(
          (t) =>
            t.channel === input.channel &&
            t.externalChatId === input.externalChatId &&
            t.status === "active" &&
            !t.resumeTokenHash,
        )
        .sort((a, b) => b.updatedAt - a.updatedAt)[0];

      const isNewStart = !existing;
      if (isNewStart) {
        const now = Date.now();
        const starts24h = [...events.values()].filter(
          (e) =>
            e.channel === input.channel &&
            e.eventType === "interview_start" &&
            now - e.createdAt < 24 * 60 * 60 * 1000,
        );
        const bySender = starts24h.filter((e) => e.senderId === input.externalSenderId).length;
        const lastHour = starts24h.filter((e) => now - e.createdAt < 60 * 60 * 1000).length;
        if (bySender >= 3 || lastHour >= 60) return null;
      }

      const eventId = `evt_${++seq}`;
      events.set(eventKey, {
        id: eventId,
        channel: input.channel,
        senderId: input.externalSenderId,
        eventType: isNewStart ? "interview_start" : "interview_turn",
        status: "received",
        createdAt: Date.now(),
      });

      const thread: MemThread = existing ?? {
        id: `thr_${++seq}`,
        channel: input.channel,
        externalChatId: input.externalChatId,
        externalSenderId: input.externalSenderId,
        invite: opts?.invite ?? null,
        messages: [],
        cvExcerpt: null,
        resumeTokenHash: null,
        turnCount: 0,
        status: "active",
        updatedAt: Date.now(),
      };

      if (thread.turnCount >= input.maxTurns) {
        events.get(eventKey)!.status = "ignored";
        return null;
      }

      const isInFlight =
        thread.messages.at(-1)?.role === "user" &&
        Date.now() - thread.updatedAt < 60_000;
      if (isInFlight) {
        if (input.allowBusyRetry) {
          events.delete(eventKey);
          throw new Error("Interview busy");
        }
        const lastIdx = thread.messages.length - 1;
        thread.messages[lastIdx] = {
          role: "user",
          content: `${thread.messages[lastIdx].content}\n${input.content}`,
        };
        thread.updatedAt = Date.now();
        events.get(eventKey)!.status = "ignored";
        return null;
      }

      thread.messages.push({ role: "user", content: input.content });
      const userMessageIndex = thread.messages.length - 1;
      thread.turnCount += 1;
      thread.updatedAt = Date.now();
      threads.set(thread.id, thread);

      return {
        id: thread.id,
        eventId,
        invite: thread.invite,
        messages: [...thread.messages],
        userMessageIndex,
        turnCount: thread.turnCount,
        cvExcerpt: thread.cvExcerpt,
      };
    },

    async finishTurn(input) {
      const thread = threads.get(input.id);
      if (!thread || thread.status !== "active" || thread.resumeTokenHash) return false;
      if (input.updatedUserContent && thread.messages[input.userMessageIndex]?.role === "user") {
        thread.messages[input.userMessageIndex] = {
          role: "user",
          content: input.updatedUserContent,
        };
      }
      if (input.assistantReply !== null) {
        thread.messages.push({ role: "assistant", content: input.assistantReply });
      }
      if (input.cvExcerpt !== undefined) thread.cvExcerpt = input.cvExcerpt;
      thread.resumeTokenHash = input.resumeTokenHash;
      thread.status = input.completed ? "completed" : "active";
      thread.updatedAt = Date.now();
      return true;
    },

    async markEventStatus(eventId, status) {
      for (const e of events.values()) {
        if (e.id === eventId) e.status = status;
      }
    },

    async claimStandaloneEvent(input) {
      const eventKey = `${input.channel}:${input.externalEventId}`;
      if (events.has(eventKey)) return null;
      const eventId = `evt_${++seq}`;
      events.set(eventKey, {
        id: eventId,
        channel: input.channel,
        senderId: input.senderId,
        eventType: input.eventType,
        status: "received",
        createdAt: Date.now(),
      });
      return eventId;
    },

    async recordOptOut(input) {
      const eventKey = `${input.channel}:${input.externalEventId}`;
      if (events.has(eventKey)) return false;
      events.set(eventKey, {
        id: `evt_${++seq}`,
        channel: input.channel,
        senderId: input.externalSenderId,
        eventType: "opt_out",
        status: "ignored",
        createdAt: Date.now(),
      });
      let updated = false;
      for (const t of threads.values()) {
        if (
          t.channel === input.channel &&
          t.externalSenderId === input.externalSenderId &&
          t.status === "active"
        ) {
          t.status = "opted_out";
          t.updatedAt = Date.now();
          updated = true;
        }
      }
      if (!updated) {
        const id = `thr_${++seq}`;
        threads.set(id, {
          id,
          channel: input.channel,
          externalChatId: input.externalChatId,
          externalSenderId: input.externalSenderId,
          invite: null,
          messages: [],
          cvExcerpt: null,
          resumeTokenHash: null,
          turnCount: 0,
          status: "opted_out",
          updatedAt: Date.now(),
        });
      }
      return true;
    },

    async clearOptOut(input) {
      const eventKey = `${input.channel}:${input.externalEventId}`;
      if (events.has(eventKey)) return false;
      events.set(eventKey, {
        id: `evt_${++seq}`,
        channel: input.channel,
        senderId: input.externalSenderId,
        eventType: "opt_out",
        status: "ignored",
        createdAt: Date.now(),
      });
      for (const t of threads.values()) {
        if (
          t.channel === input.channel &&
          t.externalSenderId === input.externalSenderId &&
          t.status === "opted_out"
        ) {
          t.status = "completed";
          t.updatedAt = Date.now();
        }
      }
      return true;
    },

    async createConnectToken(input) {
      const token = randomBytes(16).toString("hex");
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
      connectTokens.set(sha256Hex(token), {
        userId: input.userId,
        provider: input.provider,
        expiresAt: expiresAt.getTime(),
        consumedAt: null,
      });
      return { token, expiresAt };
    },

    async consumeConnectToken(input) {
      if (!/^[a-f0-9]{32}$/.test(input.rawToken)) return null;
      const entry = connectTokens.get(sha256Hex(input.rawToken));
      if (!entry || entry.provider !== input.provider) return null;
      if (entry.consumedAt !== null || entry.expiresAt <= Date.now()) return null;
      entry.consumedAt = Date.now();
      return { userId: entry.userId };
    },
  };

  const defaultAdvance: ProcessDmDeps["advance"] = (invite, turns) =>
    advanceInterview(invite, turns, async () =>
      turns.filter((m) => m.role === "user").length === 1
        ? "Thanks! What draws you to this work?"
        : "Profile summary: Climate researcher focused on open policy.",
    );

  const dmDeps: ProcessDmDeps = {
    store,
    advance: opts?.advance ?? defaultAdvance,
    extractCv: async ({ filename }) => ({
      extractedText: `CV content from ${filename}`,
      summary: `Extracted CV summary (${filename})`,
      manifestAppendBlock: `## CV Import\n${filename}`,
    }),
  };

  const sendReply = async (input: { chatId: string; text: string }) => {
    sent.push(input);
    return { ok: true, externalId: `msg_${sent.length}` };
  };

  const linkUserTelegram = async (input: {
    userId: string;
    chatId: string;
    accountLabel: string;
  }) => {
    linkedTelegram.push(input);
    return { ok: true };
  };

  const linkUserSignal = async (input: { userId: string; phoneNumber: string }) => {
    linkedPhones.push({ provider: "signal", userId: input.userId, phoneNumber: input.phoneNumber });
    return { ok: true };
  };

  const linkUserPhone = async (input: { userId: string; phoneNumber: string }) => {
    linkedPhones.push({ provider: "phone", userId: input.userId, phoneNumber: input.phoneNumber });
    return { ok: true };
  };

  return {
    store,
    dmDeps,
    sendReply,
    linkUserTelegram,
    linkUserSignal,
    linkUserPhone,
    threads,
    events,
    connectTokens,
    sent,
    linkedTelegram,
    linkedPhones,
  };
}

test("shared DM core: preview guard, atomic dedupe, wrap-up handoff with hashed resume token", async () => {
  const invite = { token: "fellowship-2027", description: "Policy fellowship" } as OnboardingInvite;
  const h = createMemoryHarness({ invite });

  process.env.VERCEL = "1";
  process.env.VERCEL_ENV = "preview";
  const previewRes = await processInboundDm(
    {
      channel: "telegram",
      externalEventId: "upd_1",
      externalChatId: "10001",
      externalSenderId: "20001",
      text: "Hello from preview",
    },
    { appBaseUrl: "https://example.org", defaultInviteToken: null, maxTurns: 10, sendReply: h.sendReply },
    h.dmDeps,
  );
  assert.equal(previewRes.routed, false);
  assert.equal(h.sent.length, 0);

  process.env.VERCEL = "0";
  const [r1, r2] = await Promise.all([
    processInboundDm(
      {
        channel: "telegram",
        externalEventId: "upd_1",
        externalChatId: "10001",
        externalSenderId: "20001",
        text: "I work on climate policy.",
      },
      { appBaseUrl: "https://example.org", defaultInviteToken: null, maxTurns: 10, sendReply: h.sendReply },
      h.dmDeps,
    ),
    processInboundDm(
      {
        channel: "telegram",
        externalEventId: "upd_1",
        externalChatId: "10001",
        externalSenderId: "20001",
        text: "I work on climate policy.",
      },
      { appBaseUrl: "https://example.org", defaultInviteToken: null, maxTurns: 10, sendReply: h.sendReply },
      h.dmDeps,
    ),
  ]);
  assert.equal(Number(r1.routed) + Number(r2.routed), 1);
  assert.equal(h.sent.length, 1);

  const turn2 = await processInboundDm(
    {
      channel: "telegram",
      externalEventId: "upd_2",
      externalChatId: "10001",
      externalSenderId: "20001",
      text: "I want to help communities coordinate.",
    },
    { appBaseUrl: "https://example.org", defaultInviteToken: null, maxTurns: 10, sendReply: h.sendReply },
    h.dmDeps,
  );
  assert.equal(turn2.routed, true);
  assert.equal(turn2.handedOff, true);
  assert.equal(h.sent.length, 2);
  const match = h.sent[1].text.match(/https:\/\/example\.org\/\?invite=fellowship-2027#resume=([a-f0-9]{64})$/);
  assert.ok(match, "expected 7-day web handoff URL with 64-hex resume token");
  const rawToken = match![1];
  const storedThread = [...h.threads.values()][0];
  assert.equal(storedThread.resumeTokenHash, sha256Hex(rawToken));
  assert.notEqual(storedThread.resumeTokenHash, rawToken);
});

test("shared DM core: per-sender daily cap (3/day), per-channel hourly cap (60/hr), turn cap, outage omits apology from history", async () => {
  const hCap = createMemoryHarness();
  for (let i = 1; i <= 4; i++) {
    const res = await processInboundDm(
      {
        channel: "signal",
        externalEventId: `start_${i}`,
        externalChatId: "+14155550101",
        externalSenderId: "+14155550101",
        text: `Start attempt ${i}`,
      },
      { appBaseUrl: "https://example.org", defaultInviteToken: null, maxTurns: 1, sendReply: hCap.sendReply },
      hCap.dmDeps,
    );
    assert.equal(res.routed, i <= 3);
  }
  assert.equal(hCap.sent.length, 3);

  const hGlobal = createMemoryHarness();
  for (let i = 1; i <= 61; i++) {
    const num = `+1415555${String(1000 + i)}`;
    const res = await processInboundDm(
      {
        channel: "sms",
        externalEventId: `SM_${i}`,
        externalChatId: num,
        externalSenderId: num,
        text: "Hi",
      },
      { appBaseUrl: "https://example.org", defaultInviteToken: null, maxTurns: 1, sendReply: hGlobal.sendReply },
      hGlobal.dmDeps,
    );
    assert.equal(res.routed, i <= 60);
  }
  assert.equal(hGlobal.sent.length, 60);

  // Model outage sends apology + link but keeps stored messages free of the outage error text.
  const hOutage = createMemoryHarness({
    advance: async () => {
      throw new Error("anthropic_down");
    },
  });
  const outRes = await processInboundDm(
    {
      channel: "telegram",
      externalEventId: "outage_1",
      externalChatId: "55555",
      externalSenderId: "55555",
      text: "My important background note.",
    },
    { appBaseUrl: "https://example.org", defaultInviteToken: null, maxTurns: 10, sendReply: hOutage.sendReply },
    hOutage.dmDeps,
  );
  assert.equal(outRes.routed, true);
  assert.equal(outRes.handedOff, true);
  assert.match(hOutage.sent[0].text, /unavailable right now/i);
  assert.match(hOutage.sent[0].text, /Finish on Sourceful within seven days: https:\/\/example\.org\/#resume=[a-f0-9]{64}/);
  const stored = [...hOutage.threads.values()][0];
  assert.equal(stored.messages.length, 1);
  assert.equal(stored.messages[0].content, "My important background note.");
});

test("SMS link preservation on long wrap-up replies and mid-turn coalescing without dropping messages", async () => {
  const longReply = "Profile summary: " + "A".repeat(1480);
  const hLong = createMemoryHarness({
    advance: async () => ({ reply: longReply, ready: true }),
  });
  await processInboundDm(
    {
      channel: "sms",
      externalEventId: "SM_LONG_1",
      externalChatId: "+14155550333",
      externalSenderId: "+14155550333",
      text: "Here is everything about me.",
      plainTextOnly: true,
      allowBusyRetry: false,
    },
    { appBaseUrl: "https://example.org", defaultInviteToken: null, maxTurns: 10, sendReply: hLong.sendReply },
    hLong.dmDeps,
  );
  assert.equal(hLong.sent.length, 1);
  assert.ok(hLong.sent[0].text.length <= 1500, "SMS reply must fit within 1500 chars");
  assert.match(
    hLong.sent[0].text,
    /Finish on Sourceful within seven days: https:\/\/example\.org\/#resume=[a-f0-9]{64}$/,
    "7-day web link must never be truncated",
  );

  // Mid-turn SMS arrives while Claude is still running: coalesced cleanly into open user turn.
  let releaseModel!: () => void;
  const modelReady = new Promise<void>((resolve) => {
    releaseModel = resolve;
  });
  const hCoalesce = createMemoryHarness({
    advance: async () => {
      await modelReady;
      return { reply: "Got it, thanks!", ready: false };
    },
  });
  const turn1Promise = processInboundDm(
    {
      channel: "sms",
      externalEventId: "SM_COAL_1",
      externalChatId: "+14155550444",
      externalSenderId: "+14155550444",
      text: "First part of my text",
      plainTextOnly: true,
      allowBusyRetry: false,
    },
    { appBaseUrl: "https://example.org", defaultInviteToken: null, maxTurns: 10, sendReply: hCoalesce.sendReply },
    hCoalesce.dmDeps,
  );
  await new Promise((r) => setTimeout(r, 10));
  const midTurnRes = await processInboundDm(
    {
      channel: "sms",
      externalEventId: "SM_COAL_2",
      externalChatId: "+14155550444",
      externalSenderId: "+14155550444",
      text: "Second part right after",
      plainTextOnly: true,
      allowBusyRetry: false,
    },
    { appBaseUrl: "https://example.org", defaultInviteToken: null, maxTurns: 10, sendReply: hCoalesce.sendReply },
    hCoalesce.dmDeps,
  );
  assert.equal(midTurnRes.routed, false);
  releaseModel();
  const turn1Res = await turn1Promise;
  assert.equal(turn1Res.routed, true);
  const thr = [...hCoalesce.threads.values()][0];
  assert.equal(thr.messages.length, 2);
  assert.equal(thr.messages[0].content, "First part of my text\nSecond part right after");
  assert.equal(thr.messages[1].content, "Got it, thanks!");
});

test("Telegram: secret auth, private-chat/bot filtering, 1-click connect, raw bot token URL, and CV SSRF/size caps", async () => {
  process.env.TELEGRAM_BOT_TOKEN = "123456:TEST_BOT_TOKEN";
  process.env.TELEGRAM_BOT_USERNAME = "sourceful_test_bot";
  process.env.TELEGRAM_WEBHOOK_SECRET = "super-secret-telegram-token-32-chars";

  assert.equal(verifyTelegramSecret("super-secret-telegram-token-32-chars", process.env.TELEGRAM_WEBHOOK_SECRET), true);
  assert.equal(verifyTelegramSecret("wrong-secret", process.env.TELEGRAM_WEBHOOK_SECRET), false);
  assert.equal(verifyTelegramSecret(undefined, process.env.TELEGRAM_WEBHOOK_SECRET), false);

  const h = createMemoryHarness();

  const created = await h.store.createConnectToken({ userId: "user_42", provider: "telegram" });
  assert.ok(created);
  const connectRes = await handleTelegramUpdate(
    {
      update_id: 101,
      message: {
        from: { id: 999111, is_bot: false, username: "alice" },
        chat: { id: 999111, type: "private" },
        text: `/start connect_${created!.token}`,
      },
    },
    { dmDeps: h.dmDeps, sendReply: h.sendReply, linkUserTelegram: h.linkUserTelegram },
  );
  assert.equal(connectRes.connected, true);
  assert.deepEqual(h.linkedTelegram, [{ userId: "user_42", chatId: "999111", accountLabel: "@alice" }]);

  // Replay rejected
  const replayRes = await handleTelegramUpdate(
    {
      update_id: 102,
      message: {
        from: { id: 999222, is_bot: false },
        chat: { id: 999222, type: "private" },
        text: `/start connect_${created!.token}`,
      },
    },
    { dmDeps: h.dmDeps, sendReply: h.sendReply, linkUserTelegram: h.linkUserTelegram },
  );
  assert.equal(replayRes.connected, false);
  assert.equal(h.linkedTelegram.length, 1);

  // Expired token rejected
  const expCreated = await h.store.createConnectToken({ userId: "user_43", provider: "telegram" });
  h.connectTokens.get(sha256Hex(expCreated!.token))!.expiresAt = Date.now() - 1000;
  const expRes = await handleTelegramUpdate(
    {
      update_id: 103,
      message: {
        from: { id: 999333, is_bot: false },
        chat: { id: 999333, type: "private" },
        text: `/start connect_${expCreated!.token}`,
      },
    },
    { dmDeps: h.dmDeps, sendReply: h.sendReply, linkUserTelegram: h.linkUserTelegram },
  );
  assert.equal(expRes.connected, false);

  // Onboarding off by default
  const disabledDm = await handleTelegramUpdate(
    {
      update_id: 104,
      message: {
        from: { id: 777001, is_bot: false },
        chat: { id: 777001, type: "private" },
        text: "Hello!",
      },
    },
    { dmDeps: h.dmDeps, sendReply: h.sendReply },
  );
  assert.equal(disabledDm.routed, false);

  process.env.TELEGRAM_ONBOARDING_ENABLED = "true";
  const groupRes = await handleTelegramUpdate(
    {
      update_id: 105,
      message: {
        from: { id: 777001, is_bot: false },
        chat: { id: -100999, type: "group" },
        text: "Hello group",
      },
    },
    { dmDeps: h.dmDeps, sendReply: h.sendReply },
  );
  const botRes = await handleTelegramUpdate(
    {
      update_id: 106,
      message: {
        from: { id: 777002, is_bot: true },
        chat: { id: 777002, type: "private" },
        text: "Hello from bot",
      },
    },
    { dmDeps: h.dmDeps, sendReply: h.sendReply },
  );
  assert.equal(groupRes.routed, false);
  assert.equal(botRes.routed, false);

  // SSRF / redirect / size cap / path traversal checks
  assert.equal(
    await downloadSafeAttachment(
      { url: "https://evil.example/cv.pdf", allowedOrigins: ["https://api.telegram.org"] },
      async () => {
        throw new Error("should not fetch non-allowlisted host");
      },
    ),
    null,
  );
  assert.equal(
    await downloadSafeAttachment(
      { url: "https://api.telegram.org/file/bot123:ABC/a.pdf", allowedOrigins: ["https://api.telegram.org"] },
      async () => new Response(null, { status: 302, headers: { location: "https://evil.example/x" } }),
    ),
    null,
  );
  assert.equal(
    await downloadSafeAttachment(
      {
        url: "https://api.telegram.org/file/bot123:ABC/big.pdf",
        allowedOrigins: ["https://api.telegram.org"],
        maxBytes: 1024,
      },
      async () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new Uint8Array(600));
              controller.enqueue(new Uint8Array(600));
              controller.close();
            },
          }),
          { status: 200 },
        ),
    ),
    null,
  );
  assert.equal(
    await downloadTelegramDocument(
      "123456:TEST_BOT_TOKEN",
      "file_traversal",
      async () =>
        new Response(JSON.stringify({ ok: true, result: { file_path: "../secret/file.pdf" } }), {
          status: 200,
        }),
    ),
    null,
  );

  // Valid CV upload keeps literal `:` in Telegram bot token URL (no `%3A`).
  const seenUrls: string[] = [];
  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    seenUrls.push(url);
    if (url.includes("/getFile")) {
      return new Response(
        JSON.stringify({ ok: true, result: { file_path: "documents/resume.docx", file_size: 128 } }),
        { status: 200 },
      );
    }
    return new Response(Buffer.from("fake-docx-bytes"), { status: 200 });
  };
  const cvRes = await handleTelegramUpdate(
    {
      update_id: 107,
      message: {
        from: { id: 777009, is_bot: false },
        chat: { id: 777009, type: "private" },
        caption: "Here is my CV",
        document: {
          file_id: "DOC_1",
          file_name: "resume.docx",
          mime_type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          file_size: 128,
        },
      },
    },
    { dmDeps: h.dmDeps, sendReply: h.sendReply, fetchImpl: mockFetch },
  );
  assert.equal(cvRes.routed, true);
  assert.equal(seenUrls.length, 2);
  assert.ok(seenUrls[0].startsWith("https://api.telegram.org/bot123456:TEST_BOT_TOKEN/getFile"));
  assert.equal(seenUrls[1], "https://api.telegram.org/file/bot123456:TEST_BOT_TOKEN/documents/resume.docx");
  assert.equal(MAX_DM_ATTACHMENT_BYTES, 4 * 1024 * 1024);
});

test("Signal: HMAC, bridge guard, UUID senders, ownership verify, group/self filters, outbound adapter", async () => {
  process.env.NODE_ENV = "production";
  assert.equal(normalizeSignalBridgeUrl("http://127.0.0.1:8080"), null);
  assert.equal(normalizeSignalBridgeUrl("https://signal.example.org"), "https://signal.example.org");
  process.env.NODE_ENV = "test";
  assert.equal(normalizeSignalBridgeUrl("http://127.0.0.1:8080"), "http://127.0.0.1:8080");
  assert.equal(normalizeSignalBridgeUrl("http://10.0.0.5:8080"), null);

  const secret = "signal-webhook-secret-value-1234";
  const raw = Buffer.from(JSON.stringify({ envelope: { sourceNumber: "+14155550199" } }), "utf8");
  const sig = computeSignalSignature(secret, raw);
  assert.equal(verifySignalSignature(`sha256=${sig}`, secret, raw), true);
  assert.equal(verifySignalSignature(sig, secret, raw), true);
  assert.equal(verifySignalSignature(`sha256=${sig}`, secret, Buffer.from("tampered", "utf8")), false);

  assert.equal(isConnectorAvailableForSetup("signal"), false);
  process.env.SIGNAL_BRIDGE_URL = "http://127.0.0.1:8080";
  process.env.SIGNAL_ACCOUNT_NUMBER = "+14155550100";
  process.env.SIGNAL_WEBHOOK_SECRET = secret;
  assert.equal(isConnectorAvailableForSetup("signal"), true);

  const sentRecipients: string[] = [];
  const adapter = createSignalAdapter(async (url, init) => {
    assert.equal(String(url), "http://127.0.0.1:8080/v2/send");
    assert.equal(init?.redirect, "manual");
    const parsed = JSON.parse(String(init?.body)) as { recipients: string[] };
    sentRecipients.push(...parsed.recipients);
    return new Response(JSON.stringify({ timestamp: 1730000000001 }), { status: 201 });
  });
  assert.equal(adapter.validateSetup({ phoneNumber: "not-a-phone" }).ok, false);
  assert.equal(adapter.validateSetup({ phoneNumber: "+14155550199" }).ok, true);
  assert.equal((await adapter.sendText({ address: "+14155550199", text: "Hi" })).ok, true);
  const uuid = "123e4567-e89b-12d3-a456-426614174000";
  assert.equal((await adapter.sendText({ address: uuid, text: "Hi UUID" })).ok, true);
  assert.deepEqual(sentRecipients, ["+14155550199", uuid]);

  // Ownership verification works even when SIGNAL_ONBOARDING_ENABLED is false
  const h = createMemoryHarness();
  const sigTok = await h.store.createConnectToken({ userId: "user_sig", provider: "signal" });
  const verifyRes = await handleSignalWebhook(
    {
      envelope: {
        sourceNumber: "+14155550199",
        timestamp: 1730000000500,
        dataMessage: { timestamp: 1730000000500, message: `connect ${sigTok!.token}` },
      },
    },
    { dmDeps: h.dmDeps, sendReply: h.sendReply, linkUserSignal: h.linkUserSignal },
  );
  assert.equal(verifyRes.connected, true);
  assert.deepEqual(h.linkedPhones, [
    { provider: "signal", userId: "user_sig", phoneNumber: "+14155550199" },
  ]);

  process.env.SIGNAL_ONBOARDING_ENABLED = "true";
  const groupRes = await handleSignalWebhook(
    {
      envelope: {
        sourceNumber: "+14155550199",
        timestamp: 1730000001000,
        dataMessage: { timestamp: 1730000001000, message: "Group msg", groupInfo: { groupId: "g1" } },
      },
    },
    { dmDeps: h.dmDeps, sendReply: h.sendReply },
  );
  const selfRes = await handleSignalWebhook(
    {
      envelope: {
        sourceNumber: "+14155550100",
        timestamp: 1730000002000,
        dataMessage: { timestamp: 1730000002000, message: "Self echo" },
      },
    },
    { dmDeps: h.dmDeps, sendReply: h.sendReply },
  );
  assert.equal(groupRes.routed, false);
  assert.equal(selfRes.routed, false);

  // UUID-only Signal sender (phone number hidden) works for 1:1 DM onboarding
  const uuidRes = await handleSignalWebhook(
    {
      envelope: {
        sourceUuid: uuid,
        timestamp: 1730000003000,
        dataMessage: { timestamp: 1730000003000, message: "Hi with hidden number!" },
      },
    },
    { dmDeps: h.dmDeps, sendReply: h.sendReply },
  );
  assert.equal(uuidRes.routed, true);
  assert.equal(h.sent.at(-1)?.chatId, uuid);
});

test("Twilio SMS: HMAC-SHA1 canonical URL, ownership verify, MessageSid dedupe, STOP opt-out, self filter, outbound adapter", async () => {
  const sid = "AC" + "1".repeat(32);
  const authToken = "twilio-auth-token-secret-xyz";
  const fromNumber = "+14155550200";
  const url = "https://example.org/api/webhooks/twilio/sms";
  const params = {
    MessageSid: "SM00000000000000000000000000000001",
    From: "+14155550299",
    To: fromNumber,
    Body: "Hi via SMS!",
  };

  const validSig = computeTwilioSignature(authToken, url, params);
  assert.equal(verifyTwilioSignature({ headerSignature: validSig, authToken, url, params }), true);
  assert.equal(
    verifyTwilioSignature({
      headerSignature: validSig,
      authToken,
      url,
      params: { ...params, Body: "Tampered body!" },
    }),
    false,
  );

  assert.equal(
    toPlainTextForSms("## Profile summary\n**Great work** on [Public AI](https://publicai.network)."),
    "Profile summary\nGreat work on Public AI (https://publicai.network).",
  );

  assert.equal(isConnectorAvailableForSetup("phone"), false);
  process.env.TWILIO_ACCOUNT_SID = sid;
  process.env.TWILIO_AUTH_TOKEN = authToken;
  process.env.TWILIO_FROM_NUMBER = fromNumber;
  assert.equal(isConnectorAvailableForSetup("phone"), true);

  let capturedAuth = "";
  let capturedBody = "";
  const phone = createPhoneAdapter(async (targetUrl, init) => {
    assert.equal(
      String(targetUrl),
      `https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`,
    );
    assert.equal(init?.redirect, "manual");
    const headers = init?.headers as Record<string, string>;
    capturedAuth = headers.Authorization;
    capturedBody = String(init?.body);
    return new Response(JSON.stringify({ sid: "SM_OUT_1" }), { status: 201 });
  });
  assert.equal(phone.validateSetup({ phoneNumber: "415-555-0299" }).ok, false);
  assert.equal(phone.validateSetup({ phoneNumber: "+14155550299" }).ok, true);
  assert.deepEqual(await phone.sendText({ address: "+14155550299", text: "Hello SMS" }), {
    ok: true,
    externalId: "SM_OUT_1",
  });
  assert.equal(
    capturedAuth,
    `Basic ${Buffer.from(`${sid}:${authToken}`, "utf8").toString("base64")}`,
  );
  assert.equal(
    capturedBody,
    new URLSearchParams({ To: "+14155550299", From: fromNumber, Body: "Hello SMS" }).toString(),
  );

  // Ownership verification via `connect <token>` works even when SMS_ONBOARDING_ENABLED is false
  let modelCalls = 0;
  const h = createMemoryHarness({
    advance: async (invite, turns) => {
      modelCalls++;
      return advanceInterview(invite, turns, async () => "**Thanks!** Tell me more.");
    },
  });
  const smsTok = await h.store.createConnectToken({ userId: "user_sms", provider: "phone" });
  const smsVerify = await handleTwilioSmsWebhook(
    {
      MessageSid: "SM_CONNECT_1",
      From: "+14155550299",
      To: fromNumber,
      Body: `connect ${smsTok!.token}`,
    },
    { dmDeps: h.dmDeps, sendReply: h.sendReply, linkUserPhone: h.linkUserPhone },
  );
  assert.equal(smsVerify.connected, true);
  assert.deepEqual(h.linkedPhones, [
    { provider: "phone", userId: "user_sms", phoneNumber: "+14155550299" },
  ]);
  assert.equal(modelCalls, 0);

  // Enable onboarding for DM interview tests
  process.env.SMS_ONBOARDING_ENABLED = "true";
  const selfSms = await handleTwilioSmsWebhook(
    { ...params, MessageSid: "SM_SELF", From: fromNumber },
    { dmDeps: h.dmDeps, sendReply: h.sendReply },
  );
  assert.equal(selfSms.routed, false);

  const firstSms = await handleTwilioSmsWebhook(params, { dmDeps: h.dmDeps, sendReply: h.sendReply });
  const dupSms = await handleTwilioSmsWebhook(params, { dmDeps: h.dmDeps, sendReply: h.sendReply });
  assert.equal(firstSms.routed, true);
  assert.equal(dupSms.routed, false);
  assert.equal(modelCalls, 1);
  assert.equal(h.sent.at(-1)?.text, "Thanks! Tell me more.");

  // STOP opt-out compliance
  for (const kw of ["STOP", "unsubscribe", "Cancel!", "END", "quit"]) {
    assert.equal(isSmsOptOutKeyword(kw), true);
  }
  const sentBeforeStop = h.sent.length;
  const stopRes = await handleTwilioSmsWebhook(
    { MessageSid: "SM_STOP_1", From: "+14155550299", To: fromNumber, Body: "STOP" },
    { dmDeps: h.dmDeps, sendReply: h.sendReply },
  );
  assert.equal(stopRes.optedOut, true);
  assert.equal(modelCalls, 1);
  assert.equal(h.sent.length, sentBeforeStop);

  const afterStop = await handleTwilioSmsWebhook(
    { MessageSid: "SM_AFTER_STOP", From: "+14155550299", To: fromNumber, Body: "Still there?" },
    { dmDeps: h.dmDeps, sendReply: h.sendReply },
  );
  assert.equal(afterStop.routed, false);
  assert.equal(modelCalls, 1);

  const startRes = await handleTwilioSmsWebhook(
    { MessageSid: "SM_START", From: "+14155550299", To: fromNumber, Body: "START" },
    { dmDeps: h.dmDeps, sendReply: h.sendReply },
  );
  assert.equal(startRes.optedIn, true);
  assert.equal(modelCalls, 1);
});

test("Express HTTP routes enforce webhook signatures, unverified PUT rejection, test-send rate limit, and TwiML", async () => {
  const catalogOff = listCatalog();
  assert.equal(catalogOff.find((c) => c.id === "signal")?.status, "coming_soon");
  assert.equal(catalogOff.find((c) => c.id === "phone")?.status, "coming_soon");

  // Rate limit helper allows 3 test sends in 10 minutes, blocks 4th.
  const now = Date.now();
  assert.equal(checkTestSendRateLimit("u1", "phone", now), true);
  assert.equal(checkTestSendRateLimit("u1", "phone", now + 1000), true);
  assert.equal(checkTestSendRateLimit("u1", "phone", now + 2000), true);
  assert.equal(checkTestSendRateLimit("u1", "phone", now + 3000), false);

  const app = express();
  app.use(
    express.json({
      limit: "8mb",
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    }),
  );
  app.use(express.urlencoded({ extended: false, limit: "8mb" }));
  app.use((req, _res, next) => {
    const authUser = req.get("X-Test-User");
    if (authUser) (req as express.Request & { userId?: string }).userId = authUser;
    next();
  });
  registerConnectorRoutes(app);
  registerDmRoutes(app);

  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;

  try {
    // 1. Direct unverified PUT for phone/signal is blocked (prevents SMS pumping).
    const unverifiedPhone = await fetch(`${base}/api/connectors/mine/phone`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", "X-Test-User": "user_1" },
      body: JSON.stringify({ phoneNumber: "+14155550999" }),
    });
    assert.equal(unverifiedPhone.status, 400);

    const unverifiedSignal = await fetch(`${base}/api/connectors/mine/signal`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", "X-Test-User": "user_1" },
      body: JSON.stringify({ phoneNumber: "+14155550999" }),
    });
    assert.equal(unverifiedSignal.status, 400);

    // 2. Test-send endpoint enforces 429 rate limit
    resetTestSendRateLimitForTest();
    assert.equal(checkTestSendRateLimit("user_rate", "phone"), true);
    assert.equal(checkTestSendRateLimit("user_rate", "phone"), true);
    assert.equal(checkTestSendRateLimit("user_rate", "phone"), true);
    const rateLimited = await fetch(`${base}/api/connectors/mine/phone/test`, {
      method: "POST",
      headers: { "X-Test-User": "user_rate" },
    });
    assert.equal(rateLimited.status, 429);

    // 3. Connect link requires auth
    const unauthConnect = await fetch(`${base}/api/connectors/telegram/connect-link`, {
      method: "POST",
    });
    assert.equal(unauthConnect.status, 401);

    // 4. Telegram webhook: 503 unconfigured -> 401 bad secret -> 200 valid secret
    const tg503 = await fetch(`${base}/api/webhooks/telegram/inbound`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ update_id: 1 }),
    });
    assert.equal(tg503.status, 503);

    process.env.TELEGRAM_WEBHOOK_SECRET = "tg-secret-12345";
    const tg401 = await fetch(`${base}/api/webhooks/telegram/inbound`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Telegram-Bot-Api-Secret-Token": "wrong",
      },
      body: JSON.stringify({ update_id: 1 }),
    });
    assert.equal(tg401.status, 401);

    const tg200 = await fetch(`${base}/api/webhooks/telegram/inbound`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Telegram-Bot-Api-Secret-Token": "tg-secret-12345",
      },
      body: JSON.stringify({ update_id: 1 }),
    });
    assert.equal(tg200.status, 200);
    assert.deepEqual(await tg200.json(), { ok: true, routed: false });

    // 5. Signal webhook: 401 bad HMAC -> 200 valid HMAC
    process.env.SIGNAL_WEBHOOK_SECRET = "sig-secret-12345";
    const sigBody = JSON.stringify({ envelope: { sourceNumber: "+14155550199" } });
    const sig401 = await fetch(`${base}/api/webhooks/signal/inbound`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Signal-Signature": "sha256=" + "0".repeat(64) },
      body: sigBody,
    });
    assert.equal(sig401.status, 401);

    const sigGood = computeSignalSignature("sig-secret-12345", Buffer.from(sigBody, "utf8"));
    const sig200 = await fetch(`${base}/api/webhooks/signal/inbound`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Signal-Signature": `sha256=${sigGood}` },
      body: sigBody,
    });
    assert.equal(sig200.status, 200);
    assert.deepEqual(await sig200.json(), { ok: true, routed: false });

    // 6. Twilio webhook: 401 bad HMAC-SHA1 -> 200 empty TwiML on valid signature
    process.env.TWILIO_AUTH_TOKEN = "twilio-secret-12345";
    const twParams = { MessageSid: "SM123", From: "+14155550299", Body: "Hello" };
    const tw401 = await fetch(`${base}/api/webhooks/twilio/sms`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "X-Twilio-Signature": "invalid-sig",
      },
      body: new URLSearchParams(twParams).toString(),
    });
    assert.equal(tw401.status, 401);

    const twGood = computeTwilioSignature(
      "twilio-secret-12345",
      "https://example.org/api/webhooks/twilio/sms",
      twParams,
    );
    const tw200 = await fetch(`${base}/api/webhooks/twilio/sms`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "X-Twilio-Signature": twGood,
      },
      body: new URLSearchParams(twParams).toString(),
    });
    assert.equal(tw200.status, 200);
    assert.match(tw200.headers.get("content-type") ?? "", /text\/xml/);
    assert.equal(await tw200.text(), EMPTY_TWIML_RESPONSE);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
