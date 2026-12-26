import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { onboardingInvites, slackEvents, slackInterviews } from "@shared/schema";
import { getDb, mayWrite } from "../db";
import { ForThePerson } from "../errors";
import { evaluateInviteValidity } from "../invite-lifecycle-service";
import type { ChatTurn } from "../onboarding-chat";

export async function resumeSlackInterview(token: string, inviteToken: string | null) {
  if (!mayWrite() || !/^slack-[a-f0-9]{64}$/.test(token)) return;
  const [thread] = await getDb()!.select().from(slackInterviews).where(and(
    eq(slackInterviews.resumeToken, token),
    gt(slackInterviews.updatedAt, sql`now() - interval '7 days'`),
  ));
  if (thread && thread.inviteToken === inviteToken) return thread.messages;
}

export const slackStore = {
  async claim(eventId: string, sender: string, content: string, cap: number) {
    if (!mayWrite()) return;
    return getDb()!.transaction(async tx => {
      const [claimed] = await tx.insert(slackEvents).values({ id: eventId })
        .onConflictDoNothing().returning({ id: slackEvents.id });
      if (!claimed) return;

      // Keep thread selection and both start limits atomic. No network calls inside the lock.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('slack-interview'))`);
      const [thread] = await tx.select().from(slackInterviews).where(and(
        eq(slackInterviews.sender, sender), isNull(slackInterviews.resumeToken),
        gt(slackInterviews.updatedAt, sql`now() - interval '7 days'`),
      )).orderBy(desc(slackInterviews.updatedAt)).limit(1);

      const ignore = async () => {
        await tx.update(slackEvents).set({ status: "ignored" }).where(eq(slackEvents.id, eventId));
      };
      const inviteToken = thread ? thread.inviteToken : process.env.SLACK_ONBOARDING_DEFAULT_INVITE_TOKEN?.trim() || null;
      const invite = inviteToken ? await tx.query.onboardingInvites.findFirst({
        where: eq(onboardingInvites.token, inviteToken),
      }) : null;
      if (inviteToken && (evaluateInviteValidity(invite ?? null) !== "valid" || invite?.email)) return ignore();

      if (!thread) {
        const [starts] = await tx.select({
          bySender: sql<number>`count(*) filter (where ${slackInterviews.sender} = ${sender})`.mapWith(Number),
          lastHour: sql<number>`count(*) filter (where ${slackInterviews.createdAt} > now() - interval '1 hour')`.mapWith(Number),
        }).from(slackInterviews).where(gt(slackInterviews.createdAt, sql`now() - interval '1 day'`));
        if (starts.bySender >= 3 || starts.lastHour >= 60) return ignore();
      }

      const id = thread?.id ?? eventId;
      const messages: ChatTurn[] = thread?.messages ?? [];
      if (thread && messages.at(-1)?.role === "user" && Date.now() - thread.updatedAt.getTime() < 60_000) {
        // Roll back this distinct event so Slack can retry after the previous reply.
        throw new ForThePerson("We’re still answering your last message. Please try again shortly.");
      }
      if (messages.filter(m => m.role === "user").length >= cap) return ignore();
      messages.push({ role: "user", content });
      if (thread) {
        await tx.update(slackInterviews).set({ messages, updatedAt: new Date() }).where(eq(slackInterviews.id, id));
      } else {
        await tx.insert(slackInterviews).values({ id, sender, inviteToken, messages });
      }
      return { id, messages, invite: invite ?? null };
    });
  },

  async finish(id: string, messages: ChatTurn[], resumeToken: string | null) {
    if (!mayWrite()) return false;
    const rows = await getDb()!.update(slackInterviews).set({ messages, resumeToken, updatedAt: new Date() })
      .where(and(eq(slackInterviews.id, id), isNull(slackInterviews.resumeToken),
        sql`jsonb_array_length(${slackInterviews.messages}) = ${messages.length - 1}`,
      )).returning({ id: slackInterviews.id });
    return rows.length === 1;
  },

  async sent(eventId: string, ok: boolean) {
    if (!mayWrite()) return;
    await getDb()!.update(slackEvents).set({ status: ok ? "sent" : "failed" }).where(eq(slackEvents.id, eventId));
  },
};
