import { randomBytes } from "node:crypto";
import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { dmConnectTokens, dmEvents, dmInterviews } from "@shared/schema";
import { getDb, mayWrite } from "../db";
import { evaluateInviteValidity } from "../invite-lifecycle-service";
import { getInviteByToken } from "../onboarding-invite-service";
import type { ChatTurn } from "../onboarding-chat";
import { anyDmOnboardingEnabled, sha256Hex } from "./config";
import type { ClaimedDmTurn, DmStore } from "./types";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const CONNECT_TOKEN_TTL_MS = 10 * 60 * 1000;
const BUSY_WINDOW_MS = 60_000;
const SENDER_DAILY_START_CAP = 3;
const CHANNEL_HOURLY_START_CAP = 60;
const MAX_COALESCED_TURN_CHARS = 8000;

const newInterviewId = () => randomBytes(10).toString("hex");

async function loadValidSharedInvite(token: string | null) {
  if (!token) return { ok: true as const, invite: null };
  const invite = await getInviteByToken(token);
  if (!invite || evaluateInviteValidity(invite) !== "valid" || invite.email) {
    return { ok: false as const, invite: null };
  }
  return { ok: true as const, invite };
}

export async function resumeDmInterview(
  rawToken: string | undefined,
  inviteToken: string | null,
): Promise<ChatTurn[] | undefined> {
  if (!rawToken || !/^[a-f0-9]{64}$/.test(rawToken) || !mayWrite() || !anyDmOnboardingEnabled()) {
    return undefined;
  }
  const db = getDb();
  if (!db) return undefined;
  const hash = sha256Hex(rawToken);
  const [thread] = await db
    .select()
    .from(dmInterviews)
    .where(
      and(
        eq(dmInterviews.resumeTokenHash, hash),
        gt(dmInterviews.updatedAt, new Date(Date.now() - WEEK_MS)),
      ),
    )
    .limit(1);
  if (thread && thread.inviteToken === inviteToken) {
    return thread.messages;
  }
  return undefined;
}

export const dmStore: DmStore = {
  async claimTurn(input): Promise<ClaimedDmTurn | null> {
    if (!mayWrite()) return null;
    const db = getDb();
    if (!db) return null;

    const defaultInviteCheck = await loadValidSharedInvite(input.defaultInviteToken);

    return db.transaction(async (tx) => {
      // Serialize per-chat claims so two messages from the same chat do not race on start vs. continue.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${`dm-chat:${input.channel}:${input.externalChatId}`}))`,
      );

      // Respect SMS opt-out status until the sender explicitly opts back in.
      const [latestForSender] = await tx
        .select({ status: dmInterviews.status })
        .from(dmInterviews)
        .where(
          and(
            eq(dmInterviews.channel, input.channel),
            eq(dmInterviews.externalSenderId, input.externalSenderId),
          ),
        )
        .orderBy(desc(dmInterviews.updatedAt))
        .limit(1);
      if (latestForSender?.status === "opted_out") {
        return null;
      }

      const [existing] = await tx
        .select()
        .from(dmInterviews)
        .where(
          and(
            eq(dmInterviews.channel, input.channel),
            eq(dmInterviews.externalChatId, input.externalChatId),
            eq(dmInterviews.status, "active"),
            isNull(dmInterviews.resumeTokenHash),
            gt(dmInterviews.updatedAt, new Date(Date.now() - WEEK_MS)),
          ),
        )
        .orderBy(desc(dmInterviews.updatedAt))
        .limit(1);

      const isNewStart = !existing;
      if (isNewStart) {
        if (!defaultInviteCheck.ok) return null;

        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext(${`dm-start:${input.channel}`}))`,
        );

        const [starts] = await tx
          .select({
            bySender: sql<number>`count(*) filter (where ${dmEvents.senderId} = ${input.externalSenderId})`.mapWith(
              Number,
            ),
            lastHour: sql<number>`count(*) filter (where ${dmEvents.createdAt} > now() - interval '1 hour')`.mapWith(
              Number,
            ),
          })
          .from(dmEvents)
          .where(
            and(
              eq(dmEvents.channel, input.channel),
              eq(dmEvents.eventType, "interview_start"),
              gt(dmEvents.createdAt, sql`now() - interval '1 day'`),
            ),
          );

        if (
          (starts?.bySender ?? 0) >= SENDER_DAILY_START_CAP ||
          (starts?.lastHour ?? 0) >= CHANNEL_HOURLY_START_CAP
        ) {
          return null;
        }
      }

      // Validate existing thread invite if present.
      const inviteCheck = isNewStart
        ? defaultInviteCheck
        : await loadValidSharedInvite(existing.inviteToken);
      if (!inviteCheck.ok) return null;

      // Atomic deduplication by (channel, external_event_id) before any model call or reply.
      const [claimed] = await tx
        .insert(dmEvents)
        .values({
          channel: input.channel,
          externalEventId: input.externalEventId,
          senderId: input.externalSenderId,
          eventType: isNewStart ? "interview_start" : "interview_turn",
          status: "received",
        })
        .onConflictDoNothing({
          target: [dmEvents.channel, dmEvents.externalEventId],
        })
        .returning({ id: dmEvents.id });

      if (!claimed) return null;

      const interviewId = existing?.id ?? newInterviewId();
      if (isNewStart) {
        await tx.insert(dmInterviews).values({
          id: interviewId,
          channel: input.channel,
          externalChatId: input.externalChatId,
          externalSenderId: input.externalSenderId,
          inviteToken: inviteCheck.invite?.token ?? null,
          messages: [],
          turnCount: 0,
          status: "active",
        });
      }

      const [current] = await tx
        .select()
        .from(dmInterviews)
        .where(eq(dmInterviews.id, interviewId))
        .for("update");

      if (
        !current ||
        current.status !== "active" ||
        current.resumeTokenHash ||
        current.turnCount >= input.maxTurns
      ) {
        await tx
          .update(dmEvents)
          .set({ status: "ignored", interviewId })
          .where(eq(dmEvents.id, claimed.id));
        return null;
      }

      const isInFlight =
        current.messages.at(-1)?.role === "user" &&
        Date.now() - current.updatedAt.getTime() < BUSY_WINDOW_MS;

      if (isInFlight) {
        if (input.allowBusyRetry) {
          // Providers that retry on 503 (Telegram) will redeliver after the active turn finishes.
          throw new Error("Interview busy");
        }
        // Providers that drop non-200 webhooks (Twilio SMS, Signal bridges): coalesce into the open user turn.
        const coalesced = [...current.messages];
        const lastIdx = coalesced.length - 1;
        coalesced[lastIdx] = {
          role: "user",
          content: `${coalesced[lastIdx].content}\n${input.content}`.slice(
            0,
            MAX_COALESCED_TURN_CHARS,
          ),
        };
        await tx
          .update(dmInterviews)
          .set({ messages: coalesced, updatedAt: new Date() })
          .where(eq(dmInterviews.id, interviewId));
        await tx
          .update(dmEvents)
          .set({ status: "ignored", interviewId })
          .where(eq(dmEvents.id, claimed.id));
        return null;
      }

      const messages: ChatTurn[] = [...current.messages, { role: "user", content: input.content }];
      const userMessageIndex = messages.length - 1;
      const nextTurnCount = current.turnCount + 1;

      await tx
        .update(dmInterviews)
        .set({
          messages,
          turnCount: nextTurnCount,
          updatedAt: new Date(),
        })
        .where(eq(dmInterviews.id, interviewId));

      await tx
        .update(dmEvents)
        .set({ interviewId })
        .where(eq(dmEvents.id, claimed.id));

      return {
        id: interviewId,
        eventId: claimed.id,
        invite: inviteCheck.invite,
        messages,
        userMessageIndex,
        turnCount: nextTurnCount,
        cvExcerpt: current.cvExcerpt ?? null,
      };
    });
  },

  async finishTurn(input): Promise<boolean> {
    if (!mayWrite()) return false;
    const db = getDb();
    if (!db) return false;

    return db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(dmInterviews)
        .where(eq(dmInterviews.id, input.id))
        .for("update");

      if (!current || current.status !== "active" || current.resumeTokenHash) {
        return false;
      }

      // Preserve any mid-turn text coalesced into the open user turn while the model ran.
      const messages = [...current.messages];
      if (
        input.updatedUserContent &&
        messages[input.userMessageIndex]?.role === "user"
      ) {
        messages[input.userMessageIndex] = {
          role: "user",
          content: input.updatedUserContent,
        };
      }
      if (input.assistantReply !== null) {
        messages.push({ role: "assistant", content: input.assistantReply });
      }

      const set: Partial<typeof dmInterviews.$inferInsert> = {
        messages,
        resumeTokenHash: input.resumeTokenHash,
        status: input.completed ? "completed" : "active",
        updatedAt: new Date(),
      };
      if (input.cvExcerpt !== undefined) {
        set.cvExcerpt = input.cvExcerpt;
      }

      await tx
        .update(dmInterviews)
        .set(set)
        .where(eq(dmInterviews.id, input.id));
      return true;
    });
  },

  async markEventStatus(eventId, status): Promise<void> {
    if (!mayWrite()) return;
    const db = getDb();
    if (!db) return;
    await db.update(dmEvents).set({ status }).where(eq(dmEvents.id, eventId));
  },

  async claimStandaloneEvent(input): Promise<string | null> {
    if (!mayWrite()) return null;
    const db = getDb();
    if (!db) return null;
    const [claimed] = await db
      .insert(dmEvents)
      .values({
        channel: input.channel,
        externalEventId: input.externalEventId,
        senderId: input.senderId,
        eventType: input.eventType,
        status: "received",
      })
      .onConflictDoNothing({
        target: [dmEvents.channel, dmEvents.externalEventId],
      })
      .returning({ id: dmEvents.id });
    return claimed?.id ?? null;
  },

  async recordOptOut(input): Promise<boolean> {
    if (!mayWrite()) return false;
    const db = getDb();
    if (!db) return false;

    return db.transaction(async (tx) => {
      const [claimed] = await tx
        .insert(dmEvents)
        .values({
          channel: input.channel,
          externalEventId: input.externalEventId,
          senderId: input.externalSenderId,
          eventType: "opt_out",
          status: "ignored",
        })
        .onConflictDoNothing({
          target: [dmEvents.channel, dmEvents.externalEventId],
        })
        .returning({ id: dmEvents.id });
      if (!claimed) return false;

      const updated = await tx
        .update(dmInterviews)
        .set({ status: "opted_out", updatedAt: new Date() })
        .where(
          and(
            eq(dmInterviews.channel, input.channel),
            eq(dmInterviews.externalSenderId, input.externalSenderId),
            eq(dmInterviews.status, "active"),
          ),
        )
        .returning({ id: dmInterviews.id });

      if (updated.length === 0) {
        await tx.insert(dmInterviews).values({
          id: newInterviewId(),
          channel: input.channel,
          externalChatId: input.externalChatId,
          externalSenderId: input.externalSenderId,
          messages: [],
          turnCount: 0,
          status: "opted_out",
        });
      }
      return true;
    });
  },

  async clearOptOut(input): Promise<boolean> {
    if (!mayWrite()) return false;
    const db = getDb();
    if (!db) return false;

    return db.transaction(async (tx) => {
      const [claimed] = await tx
        .insert(dmEvents)
        .values({
          channel: input.channel,
          externalEventId: input.externalEventId,
          senderId: input.externalSenderId,
          eventType: "opt_out",
          status: "ignored",
        })
        .onConflictDoNothing({
          target: [dmEvents.channel, dmEvents.externalEventId],
        })
        .returning({ id: dmEvents.id });
      if (!claimed) return false;

      await tx
        .update(dmInterviews)
        .set({ status: "completed", updatedAt: new Date() })
        .where(
          and(
            eq(dmInterviews.channel, input.channel),
            eq(dmInterviews.externalSenderId, input.externalSenderId),
            eq(dmInterviews.status, "opted_out"),
          ),
        );
      return true;
    });
  },

  async createConnectToken(input) {
    if (!mayWrite()) return null;
    const db = getDb();
    if (!db) return null;

    const token = randomBytes(16).toString("hex");
    const tokenHash = sha256Hex(token);
    const expiresAt = new Date(Date.now() + CONNECT_TOKEN_TTL_MS);

    await db.insert(dmConnectTokens).values({
      userId: input.userId,
      provider: input.provider,
      tokenHash,
      expiresAt,
    });

    return { token, expiresAt };
  },

  async consumeConnectToken(input) {
    if (!mayWrite()) return null;
    if (!/^[a-f0-9]{32}$/.test(input.rawToken)) return null;
    const db = getDb();
    if (!db) return null;

    const tokenHash = sha256Hex(input.rawToken);
    const now = new Date();

    const [consumed] = await db
      .update(dmConnectTokens)
      .set({ consumedAt: now })
      .where(
        and(
          eq(dmConnectTokens.tokenHash, tokenHash),
          eq(dmConnectTokens.provider, input.provider),
          isNull(dmConnectTokens.consumedAt),
          gt(dmConnectTokens.expiresAt, now),
        ),
      )
      .returning({ userId: dmConnectTokens.userId });

    return consumed ? { userId: consumed.userId } : null;
  },
};
