import { createHash } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { emailEvents, networkTasks, users, type NetworkTask } from "@shared/schema";
import { getDb } from "../db";
import { logFailure } from "../errors";
import { appendCommunicationEvent } from "../network-communication-service";
import { decodeTaskEmailRouteToken, tokenFromReplyLocalPart } from "../task-email-route-token";
import {
  handoffEmails,
  handoffEmailsToHolder,
  letGoUserIds,
  parseFirstEmailChannel,
  resolveOrganizationIdForTask,
  withMissedHandoffs,
} from "../task-organization";
import { dispatchToOrgAgent } from "../network-dispatch-service";
import { getAgentByOrganizationId } from "../organization-agent-service";
import type { EmailProviderId } from "./email-provider";
import { senderAddress } from "./sender";
import { decodeEntities, storable, withoutLinks } from "./stored-text";

export function parseMailbox(addr: string): string {
  const t = addr.trim();
  const m = t.match(/<([^>]+)>/);
  if (m?.[1]) return m[1].trim();
  return t;
}

export function findRouteTokenInRecipients(addresses: string[]): string | null {
  for (const raw of addresses) {
    const email = parseMailbox(raw);
    const at = email.lastIndexOf("@");
    if (at <= 0) continue;
    const local = email.slice(0, at);
    const tok = tokenFromReplyLocalPart(local.replace(/^reply-/i, "reply-"));
    if (tok) return tok;
  }
  return null;
}

function stripHtml(html: string): string {
  return storable(decodeEntities(html.replace(/<[^<>]+>/g, " "))).replace(/\s+/g, " ").trim();
}

export function inboundBodyText(text: string | null | undefined, html: string | null | undefined): string {
  const words = storable(text ?? "").trim() || stripHtml(html ?? "");
  // Cut it last, so that it can't end in part of a link we'd no longer recognize.
  return storable(withoutLinks(words).slice(0, 100_000));
}

/** One mail service's message, as an ID of a length we choose: theirs can be longer than a column holds. */
const deliveryHash = (input: { provider: EmailProviderId; externalEmailId: string }) =>
  createHash("sha256").update(`${input.provider}:${input.externalEmailId}`).digest("hex");

/**
 * The addresses whose replies count: where our email went for whoever has the task now, and where it went for the
 * notify address, while that is still on the task. The owner chose that contact, so a volunteer doesn't replace them.
 *
 * Someone who was let go is out, also when they are the notify address too. Unless the task is with that address
 * again, because the owner opened it without a volunteer.
 */
async function replyAddresses(task: NetworkTask): Promise<Set<string>> {
  const mailbox = (to: unknown) => (typeof to === "string" && senderAddress(to)) || undefined;
  const emails = handoffEmails(task);
  const holder = mailbox(handoffEmailsToHolder(task).at(-1)?.to);
  const notify = mailbox(parseFirstEmailChannel(task));
  const contact = emails.some((e) => e.holder === null && mailbox(e.to) === notify) ? notify : undefined;

  const letGo = letGoUserIds(task);
  const left = new Set(emails.filter((e) => e.holder && letGo.includes(e.holder)).map((e) => mailbox(e.to)));
  if (letGo.length > 0) {
    const rows = await getDb()!.select({ email: users.email }).from(users).where(inArray(users.id, letGo));
    for (const { email } of rows) left.add(mailbox(email));
  }
  const holderCounts = task.assigneeUserId || task.status !== "draft" || !left.has(holder);
  return new Set([holderCounts ? holder : undefined, left.has(contact) ? undefined : contact].filter((a) => a !== undefined));
}

type Tx = Parameters<Parameters<NonNullable<ReturnType<typeof getDb>>["transaction"]>[0]>[0];

/** Keeps a reply's sender and words in `email_events`, once per delivery. Answers whether they weren't there yet. */
async function keepWords(
  tx: Tx,
  task: NetworkTask,
  input: { provider: EmailProviderId; externalEmailId: string; from: string; subject: string | null | undefined },
  body: string,
  emailType: "task_reply" | "task_reply_unconfirmed",
): Promise<boolean> {
  const rows = await tx.insert(emailEvents).values({
    id: "task-reply:" + deliveryHash(input), emailType, recipient: input.from, subject: input.subject ?? "",
    status: "received", payload: { taskId: task.id, provider: input.provider, emailId: input.externalEmailId, body },
  }).onConflictDoNothing().returning({ id: emailEvents.id });
  return rows.length > 0;
}

/** The name we hold for whoever took the task on, when the handoff went to their own address. */
async function handoffName(task: NetworkTask, address: string): Promise<string | null> {
  if (!task.assigneeUserId) return null;
  const [user] = await getDb()!.select().from(users).where(eq(users.id, task.assigneeUserId)).limit(1);
  if (user?.email.trim().toLowerCase() !== address) return null;
  return `${user.firstName} ${user.lastName}`.trim() || null;
}

/**
 * A reply we can't tie to the person we wrote to. Its words and sender stay with us, in `email_events`,
 * and the task's history says that a reply came, not from whom or what it said.
 */
async function setAside(
  task: NetworkTask,
  input: { provider: EmailProviderId; externalEmailId: string; from: string; subject: string | null | undefined },
  body: string,
) {
  const entry = { kind: "email_reply_unconfirmed", at: new Date().toISOString(), provider: input.provider };
  await getDb()!.transaction(async (tx) => {
    if (!(await keepWords(tx, task, input, body, "task_reply_unconfirmed"))) return;
    await tx.update(networkTasks).set({
      history: sql`${networkTasks.history} || ${JSON.stringify([entry])}::jsonb`,
      updatedAt: new Date(),
    }).where(eq(networkTasks.id, task.id));
  });
  console.warn(`[${input.provider}-inbound] set aside a reply to task ${task.id}`);
}

export async function applyInboundTaskEmailReply(received: {
  provider: EmailProviderId;
  externalEmailId: string;
  from: string;
  /** The mail service checked that the message really comes from the domain in `from`. */
  senderConfirmed?: boolean;
  subject: string | null | undefined;
  bodyText: string | null | undefined;
  bodyHtml: string | null | undefined;
  messageIdForThread: string;
  recipientAddresses: string[];
}): Promise<{ routed: boolean; taskId?: string }> {
  const token = findRouteTokenInRecipients(received.recipientAddresses);
  if (!token) return { routed: false };
  const decoded = decodeTaskEmailRouteToken(token);
  if (!decoded) return { routed: false };

  const db = getDb();
  if (!db) {
    throw new Error("Database not configured");
  }

  const taskRows = await db.select().from(networkTasks).where(eq(networkTasks.id, decoded.taskId)).limit(1);
  const task = taskRows[0];
  if (!task || task.ownerUserId !== decoded.ownerUserId) {
    return { routed: false };
  }

  const input = {
    provider: received.provider,
    externalEmailId: storable(received.externalEmailId),
    from: withoutLinks(storable(received.from)),
    subject: received.subject && withoutLinks(storable(received.subject)),
    messageIdForThread: storable(received.messageIdForThread),
  };
  const body = inboundBodyText(received.bodyText, received.bodyHtml);
  const address = senderAddress(received.from);
  // The address as it came: one we had to tidy up first isn't the one we wrote to.
  if (!address || !received.senderConfirmed || !(await replyAddresses(await withMissedHandoffs(task))).has(address)) {
    await setAside(task, input, body);
    return { routed: false };
  }

  const name = await handoffName(task, address);
  const orgId = await resolveOrganizationIdForTask(task);
  const traceId = `inbound-${deliveryHash(input).slice(0, 32)}`;
  const dedupeKey = `${input.provider}:inbound:${input.externalEmailId}`;

  // Claim the provider message once, even when two deliveries race.
  const entry = {
    kind: "email_reply_received", at: new Date().toISOString(), ...(name && { name }),
    subject: input.subject, emailId: input.externalEmailId, provider: input.provider,
  };
  const ref = JSON.stringify([{ system: input.provider, id: `inbound:${input.externalEmailId}` }]);
  const claimed = await db.transaction(async (tx) => {
    const [noted] = await tx.update(networkTasks).set({
      history: sql`${networkTasks.history} || ${JSON.stringify([entry])}::jsonb`,
      externalRefs: sql`${networkTasks.externalRefs} || ${ref}::jsonb`,
      updatedAt: new Date(),
    }).where(and(
      eq(networkTasks.id, task.id),
      sql`NOT (${networkTasks.externalRefs} @> ${ref}::jsonb)`,
    )).returning({ id: networkTasks.id });
    // An organization's message log has the words. Without one, this is the only place that does.
    if (noted && !orgId) await keepWords(tx, task, input, body, "task_reply");
    return !!noted;
  });
  if (!claimed) return { routed: true, taskId: task.id };

  if (orgId) {
    try {
      await appendCommunicationEvent({
        organizationId: orgId,
        traceId,
        dedupeKey,
        direction: "inbound",
        channel: "email",
        threadKey: `email:${input.messageIdForThread}`,
        taskId: task.id,
        actorExternalHandle: name,
        body: body || "(no body)",
        payload: { emailId: input.externalEmailId, subject: input.subject },
      });
    } catch (e) {
      console.error(`[${input.provider}-inbound] appendCommunicationEvent`);
    }

    const agent = await getAgentByOrganizationId(orgId);
    const manifest = agent?.capabilityManifest ?? [];
    if (agent && agent.status === "active" && manifest.includes("email")) {
      const snippet = body.slice(0, 4000);
      void dispatchToOrgAgent(
        orgId,
        {
          traceId: `task-email-${input.externalEmailId}`,
          networkApiLevel: "1",
          dispatchKind: "task_update",
          organizationId: orgId,
          payload: {
            taskId: task.id,
            source: `${input.provider}_inbound`,
            emailId: input.externalEmailId,
            // Their name, never their address. The text below can still hold one they wrote themselves.
            from: name,
            subject: input.subject,
            bodySnippet: snippet,
          },
        },
        agent.signingSecret,
      ).then((r) => {
        if (!r.ok) console.info(`[${input.provider}-inbound] agent dispatch`, r.reason);
      }).catch((e) => logFailure(`${input.provider}-inbound/dispatch`, e));
    }
  }

  return { routed: true, taskId: task.id };
}
