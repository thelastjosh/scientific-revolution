import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, sql } from "drizzle-orm";
import { emailEvents, emailInterviews } from "@shared/schema";
import { getDb, mayWrite } from "../db";
import { getInviteByToken } from "../onboarding-invite-service";
import { evaluateInviteValidity } from "../invite-lifecycle-service";
import { interviewConfig, replyAddress } from "./interview-message";

const threadId = () => randomBytes(10).toString("hex");
const week = 7 * 24 * 60 * 60 * 1000;

export async function inviteReplyTo(email: string, inviteToken: string) {
  const config = interviewConfig();
  if (!config || !mayWrite()) return;
  const sender = email.trim().toLowerCase();
  const id = threadId();
  try {
    await getDb()!.insert(emailInterviews).values({ id, sender, inviteToken });
    return replyAddress(config, sender, id);
  } catch {
    // The ordinary web invitation still works during a migration or outage.
    console.warn("[interview] sending a link-only invitation");
    return undefined;
  }
}

export async function resumeInterview(token: string | undefined, inviteToken: string | null) {
  if (!token || !/^[a-f0-9]{64}$/.test(token) || !interviewConfig() || !mayWrite()) return;
  const [thread] = await getDb()!.select().from(emailInterviews).where(and(
    eq(emailInterviews.resumeToken, token),
    gt(emailInterviews.updatedAt, new Date(Date.now() - week)),
  ));
  if (thread && thread.inviteToken === inviteToken) return thread.messages;
}

type Thread = typeof emailInterviews.$inferSelect;

export const interviewStore = {
  async claim(route: { sender: string; id: string | null }, delivery: string, content: string, cap: number) {
    if (!mayWrite()) return;
    const db = getDb()!;
    const { sender } = route;
    const id = route.id ?? threadId();
    const eventId = "interview:" + createHash("sha256").update(delivery).digest("hex");
    const token = process.env.ONBOARDING_EMAIL_DEFAULT_INVITE_TOKEN?.trim() || null;
    const thread = route.id
      ? await db.query.emailInterviews.findFirst({ where: eq(emailInterviews.id, id) })
      : { sender, inviteToken: token };
    if (!thread || thread.sender !== sender) return;
    const invite = await getInviteByToken(thread.inviteToken);
    if (thread.inviteToken && evaluateInviteValidity(invite) !== "valid") return;
    if (invite?.email && (!route.id || invite.email.trim().toLowerCase() !== sender)) return;

    // Commit the inbound turn before calling the model. Never hold a database lock over network I/O.
    return db.transaction(async tx => {
      if (!route.id) {
        // Serialize this short count-and-insert so a burst cannot bypass either limit.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext('email-interview-start'))`);
        const [starts] = await tx.select({
          bySender: sql<number>`count(*) filter (where ${emailEvents.recipient} = ${sender})`.mapWith(Number),
          lastHour: sql<number>`count(*) filter (where ${emailEvents.createdAt} > now() - interval '1 hour')`.mapWith(Number),
        }).from(emailEvents).where(and(
          eq(emailEvents.emailType, "interview_start"),
          gt(emailEvents.createdAt, sql`now() - interval '1 day'`),
        ));
        if (starts.bySender >= 3 || starts.lastHour >= 60) return;
      }
      const [claimed] = await tx.insert(emailEvents).values({
        id: eventId, recipient: sender, inviteToken: thread.inviteToken,
        emailType: route.id ? "interview" : "interview_start", subject: "Sourceful interview", status: "received", payload: { id },
      }).onConflictDoNothing().returning({ id: emailEvents.id });
      if (!claimed) return;
      if (!route.id) {
        await tx.insert(emailInterviews).values({ id, sender, inviteToken: token });
      }
      const [current] = await tx.select().from(emailInterviews).where(eq(emailInterviews.id, id)).for("update");
      const messages = current.messages;
      if (current.resumeToken || messages.filter(m => m.role === "user").length >= cap) {
        await tx.update(emailEvents).set({ status: "ignored" }).where(eq(emailEvents.id, eventId));
        return;
      }
      // A different message arrived during a turn. Roll back this claim for a provider retry.
      if (messages.at(-1)?.role === "user" && Date.now() - current.updatedAt.getTime() < 60_000) {
        throw new Error("Interview busy");
      }
      messages.push({ role: "user", content });
      await tx.update(emailInterviews).set({ messages, updatedAt: new Date() }).where(eq(emailInterviews.id, id));
      return { id, eventId, invite, messages };
    });
  },

  async finish(id: string, messages: Thread["messages"], resumeToken: string | null) {
    if (!mayWrite()) return false;
    const result = await getDb()!.update(emailInterviews).set({ messages, resumeToken, updatedAt: new Date() })
      .where(and(
        eq(emailInterviews.id, id),
        // A slow worker must not overwrite a newer turn after the busy window.
        sql`jsonb_array_length(${emailInterviews.messages}) = ${messages.length - 1}`,
      )).returning({ id: emailInterviews.id });
    return result.length === 1;
  },

  async sent(eventId: string, ok: boolean) {
    if (!mayWrite()) return;
    await getDb()!.update(emailEvents).set({ status: ok ? "sent" : "failed" }).where(eq(emailEvents.id, eventId));
  },
};
