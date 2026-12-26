import type { NetworkTask } from "@shared/schema";
import { users } from "@shared/schema";
import { getOutboundFromEmail } from "./from-address";
import { getEmailProvider } from "./email-provider";
import { sendAppEmail, type SendAppEmailResult } from "./send-app-email";
import { escapeHtml, escapeLines } from "./html";
import { recordEmail } from "./email-record";
import { getCommTemplatesForOrg } from "../network-templates-service";
import { appendCommunicationEvent } from "../network-communication-service";
import { getDb } from "../db";
import { logFailure } from "../errors";
import { eq } from "drizzle-orm";
import { encodeTaskEmailRouteToken, replyLocalPartFromToken } from "../task-email-route-token";
import {
  noteHandoff,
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

async function resolveHandoffRecipient(task: NetworkTask): Promise<string | null> {
  if (task.assigneeUserId) {
    const db = getDb();
    if (db) {
      const rows = await db
        .select({ email: users.email })
        .from(users)
        .where(eq(users.id, task.assigneeUserId))
        .limit(1);
      const assigneeEmail = rows[0]?.email?.trim();
      if (assigneeEmail?.includes("@")) return assigneeEmail;
    }
  }
  return parseFirstEmailChannel(task);
}

function messageIdForTask(taskId: string): string {
  const host = taskEmailDomain();
  const stamp = Date.now().toString(36);
  return `<task-${taskId}-${stamp}@${host}>`;
}

/**
 * Send task handoff email when task becomes open, once to each person who has it (taskHandoffAlreadySent).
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
  const to = await resolveHandoffRecipient(task);
  if (!to) {
    return { ok: true, skipped: "no_email_channel" };
  }
  if (taskHandoffAlreadySent(await withMissedHandoffs(task), "email")) {
    return { ok: true, skipped: "already_sent" };
  }

  const orgId = await resolveOrganizationIdForTask(task);
  if (!orgId) {
    await recordEmail({
      userId: task.ownerUserId,
      emailType: "task_handoff",
      recipient: to,
      subject: task.title,
      status: "skipped",
      errorMessage: "no_organization_for_timeline",
      payload: { taskId: task.id },
    });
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
      payload: { taskId: task.id },
    });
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
      payload: { taskId: task.id },
    });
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
  const templates = await getCommTemplatesForOrg(orgId);

  const html = `
    <p>${escapeHtml(templates.firstContactEmail.openingLine)}</p>
    <p><b>${escapeHtml(task.title)}</b></p>
    <p>${escapeLines(task.description)}</p>
    <p>${escapeHtml(templates.firstContactEmail.replyExpectation)}</p>
    <p style="font-size:12px;color:#666">Task ID: ${escapeHtml(task.id)}</p>
  `;

  const logged = { userId: task.ownerUserId, emailType: "task_handoff", recipient: to, subject };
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
    const { reason } = sendResult;
    await recordEmail({ ...logged, status: "failed", errorMessage: reason, payload: { taskId: task.id } });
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
    noted = !!saved;
  } catch (e) {
    logFailure("task-handoff/email-note", e);
  }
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
  const recorded = await recordEmail({
    ...logged, status: "sent", payload: { taskId: task.id, outboundId, provider, assigneeUserId },
  });
  if (!noted && !recorded) warnUnrecordedHandoff(task.id, "email");
  return { ok: true };
}
