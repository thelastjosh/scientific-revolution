import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { CONNECTOR_IDS } from "@shared/connectors/types";
import { communicationEvents, networkTasks, type CommunicationEvent } from "@shared/schema";
import { getDb } from "./db";
import type { EmailProviderId } from "./email/email-provider";

/** How the ID of a line starts when the server wrote it about its own handoff. Every other line gets a plain ID. */
export const HANDOFF_LINE = "handoff:";

/** How the saved key of a line starts when an organization's agent sent it. No key of the server's own does. */
const AGENT_KEY = "agent:";

/**
 * The key an agent's line is saved under. Each organization has its own set, and so does the server, so the same
 * key can be used in each.
 */
export const agentLineKey = (organizationId: string, dedupeKey: string) =>
  AGENT_KEY + createHash("sha256").update(JSON.stringify([organizationId, dedupeKey])).digest("hex");

/**
 * Saves a line in the message log, once for each key. Finding this same line there already is fine. Finding
 * another one under its key is an error, because then this line isn't in the log.
 */
export async function appendCommunicationEvent(input: {
  organizationId: string;
  traceId: string;
  dedupeKey: string;
  direction: "inbound" | "outbound";
  channel: string;
  threadKey: string;
  taskId?: string | null;
  actorExternalHandle?: string | null;
  body: string;
  payload?: Record<string, unknown>;
  occurredAt?: Date;
  /** Only for a handoff the server just sent. Never pass this on from a request. */
  ownHandoff?: true;
}) {
  const db = getDb();
  if (!db) throw new Error("Database is not configured");
  const occurredAt = input.occurredAt ?? new Date();
  try {
    const [row] = await db
      .insert(communicationEvents)
      .values({
        ...(input.ownHandoff && { id: HANDOFF_LINE + randomUUID() }),
        organizationId: input.organizationId,
        traceId: input.traceId,
        dedupeKey: input.dedupeKey,
        direction: input.direction,
        channel: input.channel.slice(0, 32),
        threadKey: input.threadKey,
        taskId: input.taskId ?? null,
        actorExternalHandle: input.actorExternalHandle ?? null,
        body: input.body,
        payload: input.payload ?? {},
        occurredAt,
      })
      .returning();
    return { event: row!, duplicate: false as const };
  } catch (e: unknown) {
    const code =
      e && typeof e === "object" && "code" in e ? String((e as { code: unknown }).code) : "";
    if (code === "23505") {
      const existing = await db
        .select()
        .from(communicationEvents)
        .where(eq(communicationEvents.dedupeKey, input.dedupeKey))
        .limit(1);
      if (existing[0] && isSameLine(existing[0], input)) return { event: existing[0], duplicate: true as const };
      if (existing[0]) throw Object.assign(new Error("Another line has this key"), { code: "line_key_taken" });
    }
    throw e;
  }
}

function isSameLine(found: CommunicationEvent, input: Parameters<typeof appendCommunicationEvent>[0]): boolean {
  if (input.dedupeKey.startsWith(AGENT_KEY)) return true;
  return found.organizationId === input.organizationId
    && found.taskId === (input.taskId ?? null)
    && found.threadKey === input.threadKey
    && (!input.ownHandoff || found.id.startsWith(HANDOFF_LINE));
}

/** What happened, in our own words. */
function summaryOf(e: CommunicationEvent): string {
  if (e.dedupeKey.startsWith(AGENT_KEY)) return e.direction === "inbound" ? "Message received" : "Message sent";
  if (e.threadKey.startsWith("match-offer:")) return "Match offer";
  if (e.traceId.startsWith("handoff-")) return "Handoff";
  return e.direction === "inbound" ? "Message received" : "Message sent";
}

export async function listCommunicationEventsForOrg(organizationId: string, limit = 100) {
  const db = getDb();
  if (!db) return [];
  const events = await db
    .select()
    .from(communicationEvents)
    .where(eq(communicationEvents.organizationId, organizationId))
    .orderBy(desc(communicationEvents.occurredAt))
    .limit(limit);
  // The log says what happened, when, how and for which task. What was written, and to whom, stays with
  // the people it was for. The saved keys can name them too, so the row's own id stands in for those.
  return events.map((e) => ({
    ...e,
    traceId: e.id,
    dedupeKey: e.id,
    threadKey: e.taskId ? `task:${e.taskId}` : e.id,
    actorExternalHandle: null,
    body: summaryOf(e),
    payload: {},
  }));
}

const EMAIL_PROVIDERS = ["resend", "agentmail"] satisfies EmailProviderId[];

/**
 * The references the server writes itself, when a message went out (`handoff:`) or a reply came in (`inbound:`).
 * Compared as one text, the way they are read.
 */
const OWN_REFERENCE = new RegExp(`^(${[...EMAIL_PROVIDERS, ...CONNECTOR_IDS].join("|")}):(handoff|inbound):`);

/** Adds an agent's references to a task. Any that look like our own are left out, and the rest are kept. */
export async function syncTaskExternalRefs(input: {
  organizationId: string;
  taskId: string;
  externalRefs?: { system: string; id: string }[];
}) {
  const db = getDb();
  if (!db) throw new Error("Database is not configured");
  const refs = (input.externalRefs ?? []).filter((r) => !OWN_REFERENCE.test(`${r.system}:${r.id}`));
  await db.transaction(async (tx) => {
    // Held until we're done, so a reference added in the meantime isn't lost.
    const [task] = await tx
      .select()
      .from(networkTasks)
      .where(
        and(eq(networkTasks.id, input.taskId), eq(networkTasks.organizationId, input.organizationId)),
      )
      .for("update");
    if (!task) {
      const err = new Error("Task not found for organization");
      (err as { status?: number }).status = 404;
      throw err;
    }
    if (refs.length > 0) {
      const merged = [...(task.externalRefs ?? []), ...refs];
      const seen = new Set<string>();
      const deduped = merged.filter((r) => {
        const k = `${r.system}:${r.id}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
      await tx
        .update(networkTasks)
        .set({ externalRefs: deduped, updatedAt: new Date() })
        .where(eq(networkTasks.id, input.taskId));
    }
  });
  return { ok: true as const, taskId: input.taskId };
}
