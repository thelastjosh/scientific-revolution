import { emailEvents } from "@shared/schema";
import { getDb } from "../db";
import { logFailure } from "../errors";
import { withoutLinks } from "./stored-text";

/**
 * Notes in `email_events` what became of an email. This never throws: whether the email went out and
 * whether we could note it are separate facts, and a missing note must not make anyone send it again.
 * If the note can't be saved, the server log says which kind of email, what became of it and for which
 * task, never to whom or what was in it. Answers whether it was saved.
 */
export async function recordEmail(input: {
  userId?: string | null;
  emailType: string;
  recipient: string;
  subject: string;
  status: "sent" | "failed" | "skipped";
  errorMessage?: string | null;
  payload?: Record<string, unknown> & { taskId?: string };
}): Promise<boolean> {
  try {
    const db = getDb();
    if (!db) return false;
    await db.insert(emailEvents).values({
      userId: input.userId ?? null,
      inviteToken: null,
      emailType: input.emailType,
      recipient: input.recipient,
      subject: input.subject,
      status: input.status,
      // The mail service words this, and may repeat what we sent.
      errorMessage: input.errorMessage ? withoutLinks(input.errorMessage) : null,
      payload: input.payload ?? null,
    });
    return true;
  } catch (e) {
    const task = input.payload?.taskId ? `, task ${input.payload.taskId}` : "";
    logFailure(`email-record/${input.emailType} ${input.status}${task}`, e);
    return false;
  }
}
