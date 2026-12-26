import { and, asc, eq, sql } from "drizzle-orm";
import { networkTasks, organizationMembers, organizations, type User } from "@shared/schema";
import { isAdminUser } from "./admin-access";
import { getDb } from "./db";

export async function isOrganizationMember(userId: string, organizationId: string): Promise<boolean> {
  const db = getDb();
  if (!db) throw new Error("Database is not configured");
  const rows = await db
    .select({ one: organizationMembers.userId })
    .from(organizationMembers)
    .where(
      and(eq(organizationMembers.organizationId, organizationId), eq(organizationMembers.userId, userId)),
    )
    .limit(1);
  return rows.length > 0;
}

export async function assertUserOrganizationMember(userId: string, organizationId: string): Promise<void> {
  if (!(await isOrganizationMember(userId, organizationId))) {
    const err = new Error("Not a member of this organization");
    (err as { status?: number }).status = 403;
    throw err;
  }
}

/** The organizations someone may invite people into: their own, or every one for an admin. */
export async function invitableOrganizationIds(user: User): Promise<string[]> {
  const db = getDb();
  if (!db) return [];
  const rows = isAdminUser(user)
    ? await db.select({ id: organizations.id }).from(organizations)
    : await db
        .select({ id: organizationMembers.organizationId })
        .from(organizationMembers)
        .where(eq(organizationMembers.userId, user.id));
  return rows.map((r) => r.id);
}

export async function mayInviteInto(user: User, organizationId: string): Promise<boolean> {
  return (await invitableOrganizationIds(user)).includes(organizationId);
}

export async function resolveOrganizationIdForTask(task: typeof networkTasks.$inferSelect): Promise<string | null> {
  if (task.organizationId) return task.organizationId;
  const db = getDb();
  if (!db) return null;
  const rows = await db
    .select({ organizationId: organizationMembers.organizationId })
    .from(organizationMembers)
    .where(eq(organizationMembers.userId, task.ownerUserId))
    .orderBy(asc(organizationMembers.createdAt))
    .limit(1);
  return rows[0]?.organizationId ?? null;
}

/**
 * Task history as the task's owner sees it: what happened, with no addresses, and only the person who took it on.
 * Of an email reply, that is when it came and the name we hold, and nothing the sender wrote.
 */
export function visibleTaskHistory(history: unknown): Record<string, unknown>[] {
  if (!Array.isArray(history)) return [];
  return history.map((entry: Record<string, unknown>) => {
    const { to: _to, from: _from, candidateUserId, ...rest } = entry ?? {};
    if (rest.kind === "email_reply_received") {
      const { kind, at, name, provider } = rest;
      return { kind, at, name, provider };
    }
    return rest.kind === "match_accepted" ? { ...rest, candidateUserId } : rest;
  });
}

/**
 * Notes in the database that a handoff went out, and returns the task's lists as they are now. It adds to
 * what is there: a copy read before sending may have missed something.
 */
export async function noteHandoff(
  taskId: string,
  entry: Record<string, unknown>,
  ref: { system: string; id: string },
) {
  const db = getDb();
  if (!db) return undefined;
  const [saved] = await db
    .update(networkTasks)
    .set({
      history: sql`${networkTasks.history} || ${JSON.stringify([entry])}::jsonb`,
      externalRefs: sql`${networkTasks.externalRefs} || ${JSON.stringify([ref])}::jsonb`,
      updatedAt: new Date(),
    })
    .where(eq(networkTasks.id, taskId))
    .returning({ history: networkTasks.history, externalRefs: networkTasks.externalRefs });
  return saved;
}

export type HandoffChannel = "email" | import("@shared/connectors/types").ConnectorId;

export function taskHandoffAlreadySent(
  task: typeof networkTasks.$inferSelect,
  channel: HandoffChannel,
): boolean {
  const history = task.history ?? [];
  if (channel === "email") {
    if (history.some((h) => h && typeof h === "object" && (h as { kind?: string }).kind === "handoff_email_sent")) {
      return true;
    }
    const refs = task.externalRefs ?? [];
    return refs.some(
      (r) => (r.system === "resend" || r.system === "agentmail") && r.id.startsWith("handoff:"),
    );
  }
  const kind = `handoff_${channel}_sent`;
  if (history.some((h) => h && typeof h === "object" && (h as { kind?: string }).kind === kind)) {
    return true;
  }
  const refs = task.externalRefs ?? [];
  return refs.some((r) => r.system === channel && r.id.startsWith("handoff:"));
}
