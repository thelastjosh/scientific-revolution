import { and, eq, sql } from "drizzle-orm";
import { networkTasks } from "@shared/schema";
import { getDb } from "../db";
import { logFailure } from "../errors";
import { appendCommunicationEvent } from "../network-communication-service";
import { decodeTaskEmailRouteToken, tokenFromReplyLocalPart } from "../task-email-route-token";
import { resolveOrganizationIdForTask } from "../task-organization";
import { dispatchToOrgAgent } from "../network-dispatch-service";
import { getAgentByOrganizationId } from "../organization-agent-service";
import type { EmailProviderId } from "./email-provider";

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
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

export function inboundBodyText(text: string | null | undefined, html: string | null | undefined): string {
  const t = text?.trim();
  if (t) return t.slice(0, 100_000);
  const h = html?.trim();
  if (h) return stripHtml(h).slice(0, 100_000);
  return "";
}

export async function applyInboundTaskEmailReply(input: {
  provider: EmailProviderId;
  externalEmailId: string;
  from: string;
  subject: string | null | undefined;
  bodyText: string | null | undefined;
  bodyHtml: string | null | undefined;
  messageIdForThread: string;
  recipientAddresses: string[];
}): Promise<{ routed: boolean; taskId?: string }> {
  const token = findRouteTokenInRecipients(input.recipientAddresses);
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

  const orgId = await resolveOrganizationIdForTask(task);
  const body = inboundBodyText(input.bodyText, input.bodyHtml);
  const traceId = `inbound-${input.externalEmailId}`;
  const dedupeKey = `${input.provider}:inbound:${input.externalEmailId}`;

  // Claim the provider message once, even when two deliveries race.
  const entry = {
    kind: "email_reply_received", at: new Date().toISOString(), from: input.from,
    subject: input.subject, emailId: input.externalEmailId, provider: input.provider,
  };
  const ref = JSON.stringify([{ system: input.provider, id: `inbound:${input.externalEmailId}` }]);
  const [claimed] = await db.update(networkTasks).set({
    history: sql`${networkTasks.history} || ${JSON.stringify([entry])}::jsonb`,
    externalRefs: sql`${networkTasks.externalRefs} || ${ref}::jsonb`,
    updatedAt: new Date(),
  }).where(and(
    eq(networkTasks.id, task.id),
    sql`NOT (${networkTasks.externalRefs} @> ${ref}::jsonb)`,
  )).returning({ id: networkTasks.id });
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
        actorExternalHandle: input.from,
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
            from: input.from,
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
