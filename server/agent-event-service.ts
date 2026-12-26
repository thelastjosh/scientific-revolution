import { and, eq } from "drizzle-orm";
import { communicationEvents, networkTasks } from "@shared/schema";
import { getDb } from "./db";
import { agentLineKey, appendCommunicationEvent } from "./network-communication-service";
import { resolveOrganizationIdForTask } from "./task-organization";

/** The task, if it belongs to this organization, by itself or through its owner. */
async function taskOfOrganization(taskId: string | null | undefined, organizationId: string): Promise<string | null> {
  const db = getDb();
  if (!db || !taskId) return null;
  const [task] = await db.select().from(networkTasks).where(eq(networkTasks.id, taskId)).limit(1);
  return task && (await resolveOrganizationIdForTask(task)) === organizationId ? task.id : null;
}

/**
 * Saves a line that an organization's agent sent for the message log. The line is kept without its task when
 * that isn't one of the organization's tasks.
 */
export async function appendAgentEvent(input: Omit<Parameters<typeof appendCommunicationEvent>[0], "ownHandoff">) {
  const { organizationId, dedupeKey } = input;
  const db = getDb();
  if (!db) throw new Error("Database is not configured");
  // Lines saved before agents' keys were kept apart have the key as the agent sent it.
  const [earlier] = await db.select().from(communicationEvents).where(and(
    eq(communicationEvents.dedupeKey, dedupeKey),
    eq(communicationEvents.organizationId, organizationId),
  )).limit(1);
  if (earlier) return { event: earlier, duplicate: true as const };
  return appendCommunicationEvent({
    ...input,
    dedupeKey: agentLineKey(organizationId, dedupeKey),
    taskId: await taskOfOrganization(input.taskId, organizationId),
    ownHandoff: undefined,
  });
}
