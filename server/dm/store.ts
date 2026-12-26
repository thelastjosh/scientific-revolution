import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, gt, sql } from "drizzle-orm";
import { dmEvents, dmInterviews, onboardingInvites } from "@shared/schema";
import { getDb, mayWrite } from "../db";
import { evaluateInviteValidity } from "../invite-lifecycle-service";
import type { ChatTurn } from "../onboarding-chat";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const BUSY_WINDOW_MS = 60_000;
const weekAgo = () => new Date(Date.now() - WEEK_MS);
const hash = (value: string) => createHash("sha256").update(value).digest("hex");

export async function resumeDmInterview(token: string | undefined, inviteToken: string | null) {
  if (!token || !/^[a-f0-9]{64}$/.test(token) || !mayWrite() ||
      process.env.TELEGRAM_ONBOARDING_ENABLED?.trim() !== "true") return;
  const [thread] = await getDb()!.select().from(dmInterviews).where(and(
    eq(dmInterviews.resumeTokenHash, hash(token)),
    gt(dmInterviews.updatedAt, weekAgo()),
  ));
  if (thread && thread.inviteToken === inviteToken) return thread.messages;
}

export type InboundDm = {
  channel: "telegram";
  chatId: string;
  eventId: string;
  content: string;
  defaultInviteToken: string | null;
};

// A notice needs the same protection against duplicate deliveries as an interview turn.
export async function claimNotice(chatId: string, eventId: string, eventType: "member_reply" | "unsupported_cv") {
  if (!mayWrite()) return;
  const [event] = await getDb()!.insert(dmEvents).values({
    channel: "telegram", externalEventId: eventId, senderId: chatId, eventType,
  }).onConflictDoNothing().returning({ id: dmEvents.id });
  return event?.id;
}

// Commit the incoming message before downloading a CV or calling the model.
export async function claimTurn({ channel, chatId, eventId, content, defaultInviteToken }: InboundDm) {
  if (!mayWrite()) return;
  return getDb()!.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`dm-chat:${channel}:${chatId}`}))`);
    const [existing] = await tx.select().from(dmInterviews).where(and(
      eq(dmInterviews.channel, channel),
      eq(dmInterviews.externalChatId, chatId),
      eq(dmInterviews.status, "active"),
      gt(dmInterviews.updatedAt, weekAgo()),
    )).orderBy(desc(dmInterviews.updatedAt)).limit(1).for("update");

    const inviteToken = existing ? existing.inviteToken : defaultInviteToken;
    const invite = inviteToken
      ? await tx.query.onboardingInvites.findFirst({ where: eq(onboardingInvites.token, inviteToken) })
      : null;
    if (inviteToken && (!invite || invite.email || evaluateInviteValidity(invite) !== "valid")) return;

    if (!existing) {
      // Serialize the count and insert so simultaneous starts respect both caps.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"dm-start:" + channel}))`);
      const [starts] = await tx.select({
        bySender: sql<number>`count(*) filter (where ${dmEvents.senderId} = ${chatId})`.mapWith(Number),
        lastHour: sql<number>`count(*) filter (where ${dmEvents.createdAt} > now() - interval '1 hour')`.mapWith(Number),
      }).from(dmEvents).where(and(
        eq(dmEvents.channel, channel), eq(dmEvents.eventType, "interview_start"),
        gt(dmEvents.createdAt, sql`now() - interval '1 day'`),
      ));
      if (starts.bySender >= 3 || starts.lastHour >= 60) return;
    }

    const [event] = await tx.insert(dmEvents).values({
      channel, externalEventId: eventId, senderId: chatId,
      eventType: existing ? "interview_turn" : "interview_start",
    }).onConflictDoNothing().returning({ id: dmEvents.id });
    if (!event) return;

    if (existing?.messages.at(-1)?.role === "user" &&
        Date.now() - existing.updatedAt.getTime() < BUSY_WINDOW_MS) {
      // Roll back this event so Telegram can redeliver it after the previous reply.
      throw Object.assign(new Error("Interview busy"), { status: 503 });
    }

    const id = existing?.id ?? randomBytes(10).toString("hex");
    const messages: ChatTurn[] = [...(existing?.messages ?? []), { role: "user", content }];
    const turnCount = (existing?.turnCount ?? 0) + 1;
    const fields = { messages, turnCount, updatedAt: new Date() };
    if (existing) {
      await tx.update(dmInterviews).set(fields).where(eq(dmInterviews.id, id));
    } else {
      await tx.insert(dmInterviews).values({
        id, channel, externalChatId: chatId, externalSenderId: chatId, inviteToken, ...fields,
      });
    }
    await tx.update(dmEvents).set({ interviewId: id }).where(eq(dmEvents.id, event.id));
    return { id, eventId: event.id, invite: invite ?? null, messages, turnCount, cvExcerpt: existing?.cvExcerpt };
  });
}

export async function finishTurn(turn: NonNullable<Awaited<ReturnType<typeof claimTurn>>>, token: string | null) {
  if (!mayWrite()) return false;
  // A late answer must never replace the next turn.
  const saved = await getDb()!.update(dmInterviews).set({
    messages: turn.messages,
    cvExcerpt: turn.cvExcerpt,
    resumeTokenHash: token ? hash(token) : null,
    status: token ? "completed" : "active",
    updatedAt: new Date(),
  }).where(and(
    eq(dmInterviews.id, turn.id), eq(dmInterviews.turnCount, turn.turnCount),
    eq(dmInterviews.status, "active"),
  )).returning({ id: dmInterviews.id });
  return saved.length === 1;
}

export async function markDelivery(eventId: string, ok: boolean) {
  if (!mayWrite()) return;
  await getDb()!.update(dmEvents).set({ status: ok ? "sent" : "failed" }).where(eq(dmEvents.id, eventId));
}
