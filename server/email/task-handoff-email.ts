import type { NetworkTask } from "@shared/schema";
import { emailEvents, users } from "@shared/schema";
import { EMAIL_NEEDS_ORGANIZATION, EMAIL_NOT_SENT, type UnsentKind } from "@shared/task-email";
import { getOutboundFromEmail } from "./from-address";
import { getEmailProvider } from "./email-provider";
import { sendAppEmail, type SendAppEmailResult } from "./send-app-email";
import { escapeHtml, escapeLines } from "./html";
import { recordEmail } from "./email-record";
import { senderAddress } from "./sender";
import { getCommTemplatesForOrg, volunteerEmailWithoutOrganization } from "../network-templates-service";
import { appendCommunicationEvent } from "../network-communication-service";
import { getDb } from "../db";
import { logFailure } from "../errors";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { encodeTaskEmailRouteToken, replyLocalPartFromToken } from "../task-email-route-token";
import {
  handoffEmails,
  noteHandoff,
  noteUnsentEmail,
  parseFirstEmailChannel,
  resolveOrganizationIdForTask,
  taskHandoffAlreadySent,
  warnUnrecordedHandoff,
  withMissedHandoffs,
} from "../task-organization";

const HANDOFF_TTL_MS = 90 * 24 * 60 * 60 * 1000;

/** Domain for Message-Id / Reply-To (must match verified sending domain). */
export function taskEmailDomain(): string {
  const explicit = process.env.TASK_EMAIL_DOMAIN?.trim();
  if (explicit) return explicit.replace(/^@+/, "");
  const from = getOutboundFromEmail();
  const m = from.match(/<([^>]+)>/);
  const addr = m ? m[1]!.trim() : from.trim();
  const at = addr.lastIndexOf("@");
  if (at === -1) return "sourceful.org";
  return addr.slice(at + 1);
}

/** Where the task's email goes, and whether that is the own address of a volunteer who said yes. */
async function resolveHandoffRecipient(task: NetworkTask): Promise<{ to: string; saidYes: boolean } | null> {
  if (task.assigneeUserId) {
    const db = getDb();
    if (db) {
      const rows = await db
        .select({ email: users.email })
        .from(users)
        .where(eq(users.id, task.assigneeUserId))
        .limit(1);
      const assigneeEmail = rows[0]?.email?.trim();
      if (assigneeEmail?.includes("@")) return { to: assigneeEmail, saidYes: !!theirYes(task) };
    }
  }
  const contact = parseFirstEmailChannel(task);
  return contact ? { to: contact, saidYes: false } : null;
}

function messageIdForTask(taskId: string): string {
  const host = taskEmailDomain();
  const stamp = Date.now().toString(36);
  return `<task-${taskId}-${stamp}@${host}>`;
}

/** The latest yes of the volunteer who has the task. */
function theirYes(task: NetworkTask) {
  return (task.history ?? []).findLast(
    (h) => h?.kind === "match_accepted" && !!h.candidateUserId && h.candidateUserId === task.assigneeUserId,
  );
}

/** The task's emails to whoever has it now that didn't go out, or that we can't tell about (`unclear`). */
async function unsentEmails(db: Pick<NodePgDatabase, "select">, task: NetworkTask, address: string) {
  const unsent = await db
    .select({ status: emailEvents.status, recipient: emailEvents.recipient, payload: emailEvents.payload })
    .from(emailEvents)
    .where(and(
      eq(emailEvents.emailType, "task_handoff"),
      inArray(emailEvents.status, ["failed", "skipped"]),
      sql`${emailEvents.payload}->>'taskId' = ${task.id}`,
    ));
  return unsent
    .filter((e) => e.payload?.assigneeUserId === task.assigneeUserId || senderAddress(e.recipient) === address)
    .map((e) => ({
      proposalId: e.payload?.proposalId, unclear: e.status === "failed" && e.payload?.neverSent !== true,
    }));
}

/**
 * Whether the task's email went out to the volunteer who has the task now. Undefined when we can't tell: it may
 * still be on its way, the mail service gave no clear answer, or our records don't say. Goes by our records only,
 * so the answer is the same right after the yes and days later. Never throws.
 */
export async function taskEmailWentOut(task: NetworkTask, volunteerEmail: string): Promise<boolean | undefined> {
  try {
    const db = getDb();
    const theirs = senderAddress(volunteerEmail);
    if (!db || !theirs || !task.assigneeUserId) return undefined;

    const emails = handoffEmails(await withMissedHandoffs(task));
    if (emails.some(({ to }) => typeof to === "string" && senderAddress(to) === theirs)) return true;
    // One was meant for them, but went to an address that isn't theirs now.
    if (emails.some(({ holder }) => holder === undefined || holder === task.assigneeUserId)) return undefined;

    const toThem = await unsentEmails(db, task, theirs);
    if (toThem.some((e) => e.unclear)) return undefined;
    // An earlier yes says nothing about this one, whose email may be on its way.
    const yes = theirYes(task)?.proposalId;
    return yes !== undefined && toThem.some((e) => e.proposalId === yes) ? false : undefined;
  } catch (e) {
    logFailure("task-handoff/email-went-out", e);
    return undefined;
  }
}

/**
 * Notes for the owner that the email didn't go out, if we're sure, or that an earlier note like that no longer
 * counts. Also in `task`, which the page may get back. Never throws: the email itself comes first.
 */
async function tellOwner(task: NetworkTask, kind?: UnsentKind, to = ""): Promise<void> {
  try {
    const saved = await noteUnsentEmail(task, kind, async (tx) =>
      (await unsentEmails(tx, task, senderAddress(to) ?? "")).some((e) => e.unclear));
    if (saved) Object.assign(task, saved);
  } catch (e) {
    logFailure("task-handoff/email-unsent-note", e);
  }
}

/**
 * Send task handoff email when task becomes open, once to each person who has it (taskHandoffAlreadySent).
 * Without an organization it only goes to a volunteer who said yes, at their own address. A notify address needs
 * one, or anyone who signs up could have us write to whomever they like.
 * Returns skip reason or sent result.
 */
export async function sendTaskHandoffEmailIfNeeded(input: {
  task: NetworkTask;
  previousStatus: string;
}): Promise<{ ok: true; skipped?: string } | { ok: false; reason: string }> {
  const { task, previousStatus } = input;
  if (task.status !== "open") {
    return { ok: true, skipped: "not_open" };
  }
  if (previousStatus === "open") {
    return { ok: true, skipped: "already_open" };
  }
  if (taskHandoffAlreadySent(task, "email")) {
    return { ok: true, skipped: "already_sent" };
  }
  const recipient = await resolveHandoffRecipient(task);
  if (!recipient) {
    await tellOwner(task);
    return { ok: true, skipped: "no_email_channel" };
  }
  if (taskHandoffAlreadySent(await withMissedHandoffs(task), "email")) {
    return { ok: true, skipped: "already_sent" };
  }

  const { to } = recipient;

  // For `taskEmailWentOut`: whom an email that didn't go out was for, and after which yes.
  const about = { taskId: task.id, assigneeUserId: task.assigneeUserId, proposalId: theirYes(task)?.proposalId };
  const orgId = await resolveOrganizationIdForTask(task);
  if (!orgId && !recipient.saidYes) {
    await recordEmail({
      userId: task.ownerUserId,
      emailType: "task_handoff",
      recipient: to,
      subject: task.title,
      status: "skipped",
      errorMessage: "no_organization_for_timeline",
      payload: about,
    });
    await tellOwner(task, EMAIL_NEEDS_ORGANIZATION, to);
    return { ok: false, reason: "no_organization_for_timeline" };
  }

  const subject = `[Task] ${task.title}`;
  if (!getEmailProvider()) {
    await recordEmail({
      userId: task.ownerUserId,
      emailType: "task_handoff",
      recipient: to,
      subject,
      status: "skipped",
      errorMessage: "EMAIL_PROVIDER not configured",
      payload: about,
    });
    await tellOwner(task, EMAIL_NOT_SENT, to);
    return { ok: false, reason: "email_not_configured" };
  }

  try {
    encodeTaskEmailRouteToken({
      taskId: task.id,
      ownerUserId: task.ownerUserId,
      exp: Date.now() + HANDOFF_TTL_MS,
    }); // throws if no secret
  } catch {
    await recordEmail({
      userId: task.ownerUserId,
      emailType: "task_handoff",
      recipient: to,
      subject,
      status: "skipped",
      errorMessage: "TASK_EMAIL_ROUTE_SECRET not configured",
      payload: about,
    });
    await tellOwner(task, EMAIL_NOT_SENT, to);
    return { ok: false, reason: "route_secret_missing" };
  }

  const token = encodeTaskEmailRouteToken({
    taskId: task.id,
    ownerUserId: task.ownerUserId,
    exp: Date.now() + HANDOFF_TTL_MS,
  });
  const domain = taskEmailDomain();
  const replyLocal = replyLocalPartFromToken(token);
  const replyTo = `${replyLocal}@${domain}`;
  const messageId = messageIdForTask(task.id);
  const words = orgId ? (await getCommTemplatesForOrg(orgId)).firstContactEmail : volunteerEmailWithoutOrganization;

  const html = `
    <p>${escapeHtml(words.openingLine)}</p>
    <p><b>${escapeHtml(task.title)}</b></p>
    <p>${escapeLines(task.description)}</p>
    <p>${escapeHtml(words.replyExpectation)}</p>
    <p style="font-size:12px;color:#666">Task ID: ${escapeHtml(task.id)}</p>
  `;

  const logged = { userId: task.ownerUserId, emailType: "task_handoff", recipient: to, subject };
  // From here on it may go out, so what an earlier try came to no longer says it all.
  await tellOwner(task);
  let sendResult: SendAppEmailResult;
  try {
    sendResult = await sendAppEmail({
      to,
      subject,
      html,
      replyTo: [replyTo],
      headers: {
        "Message-ID": messageId,
      },
    });
  } catch (e) {
    sendResult = { ok: false, provider: null, reason: (e as Error).message ?? "send_failed" };
  }
  if (!sendResult.ok) {
    const { reason, neverSent } = sendResult;
    await recordEmail({
      ...logged, status: "failed", errorMessage: reason, payload: { ...about, neverSent: !!neverSent },
    });
    await tellOwner(task, neverSent ? EMAIL_NOT_SENT : undefined, to);
    return { ok: false, reason };
  }

  // It went out, whatever fails from here on. The task's own note comes first: replies and reopening rely on it.
  const { provider, messageId: outboundId } = sendResult;
  // The task may have changed hands while this was on its way, so each record says whom it was for.
  const { assigneeUserId } = task;
  let noted = false;
  try {
    const saved = await noteHandoff(
      task.id,
      {
        kind: "handoff_email_sent",
        assigneeUserId,
        at: new Date().toISOString(),
        to,
        outboundId,
        provider,
        messageId,
      },
      { system: provider, id: `handoff:${outboundId}` },
    );
    if (saved) Object.assign(task, saved);
    noted = !!saved;
  } catch (e) {
    logFailure("task-handoff/email-note", e);
  }
  // The message log belongs to an organization, so without one the task's note and our list of emails have to do.
  if (orgId) {
    try {
      await appendCommunicationEvent({
        organizationId: orgId,
        traceId: `handoff-${task.id}-${Date.now()}`,
        dedupeKey: `${provider}:handoff:${outboundId}`,
        direction: "outbound",
        channel: "email",
        threadKey: `email:${messageId.replace(/^<|>$/g, "")}`,
        taskId: task.id,
        actorExternalHandle: to,
        body: `Handoff: ${task.title}`,
        payload: { outboundId, provider, messageId, assigneeUserId },
        ownHandoff: true,
      });
      noted = true;
    } catch (e) {
      logFailure("task-handoff/email-log", e);
    }
  }
  const recorded = await recordEmail({
    ...logged, status: "sent", payload: { taskId: task.id, outboundId, provider, assigneeUserId },
  });
  if (!noted && !recorded) warnUnrecordedHandoff(task.id, "email");
  return { ok: true };
}
