import { randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { communicationEvents, networkTasks, type CommunicationEvent } from "@shared/schema";
import { getDb } from "./db";

/** How the ID of a line starts when the server wrote it about its own handoff. Every other line gets a plain ID. */
export const HANDOFF_LINE = "handoff:";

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
      if (existing[0]) return { event: existing[0], duplicate: true as const };
    }
    throw e;
  }
}

/** What happened, in our own words. */
function summaryOf(e: CommunicationEvent): string {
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

export async function syncTaskExternalRefs(input: {
  organizationId: string;
  taskId: string;
  externalRefs?: { system: string; id: string }[];
}) {
  const db = getDb();
  if (!db) throw new Error("Database is not configured");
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
    if (input.externalRefs && input.externalRefs.length > 0) {
      const merged = [...(task.externalRefs ?? []), ...input.externalRefs];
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
