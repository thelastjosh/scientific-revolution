import { and, asc, eq, like, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { Task } from "@shared/network-feed";
import { EMAIL_NEEDS_ORGANIZATION, EMAIL_NOT_SENT, EMAIL_UNSURE, unsentEmail, type UnsentKind } from "@shared/task-email";
import {
  communicationEvents, emailEvents, networkTasks, organizationMembers, organizations, users, type NetworkTask, type User,
} from "@shared/schema";
import { isAdminUser } from "./admin-access";
import { getDb } from "./db";
import { senderAddress } from "./email/sender";
import { HANDOFF_LINE } from "./network-communication-service";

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
 * Task history as the task's owner sees it: what happened and when, by which mail service, and the name we
 * hold for someone who wrote back. Of the people a task was offered to, only the one who took it on.
 * Once the task is over, an email that didn't go out is left out: trying again would send someone a finished task.
 */
export function visibleTaskHistory(history: unknown, status?: NetworkTask["status"]): Record<string, unknown>[] {
  if (!Array.isArray(history)) return [];
  const over = status === "completed" || status === "archived";
  const unsent: unknown[] = [EMAIL_NOT_SENT, EMAIL_NEEDS_ORGANIZATION];
  return history.filter((h) => !(over && unsent.includes(h?.kind))).map((entry: Record<string, unknown>) => {
    const { kind, at, provider, name, candidateUserId } = entry ?? {};
    return {
      kind,
      at,
      provider,
      name: kind === "email_reply_received" ? name : undefined,
      candidateUserId: kind === "match_accepted" ? candidateUserId : undefined,
    };
  });
}

/** A task as its owner sees it. Every route that answers with a task uses this, so add a field here if the page needs it. */
export function taskForOwner(row: NetworkTask): Task {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    status: row.status,
    organizationId: row.organizationId ?? null,
    ownerUserId: row.ownerUserId,
    assigneeUserId: row.assigneeUserId ?? null,
    sourceSessionId: row.sourceSessionId ?? null,
    rawSourceDoc: row.rawSourceDoc ?? null,
    extractedBy: row.extractedBy ?? null,
    deliveryChannels: row.deliveryChannels ?? [],
    history: visibleTaskHistory(row.history, row.status),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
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

/**
 * Notes that the task's email surely didn't go out, for its owner to read. Without a `kind`, notes that an earlier
 * note like that no longer counts, if there is one. Returns the history as it is now, or nothing when the task has
 * passed to someone else since `task` was read. `mayHaveGoneOut` is asked with the task held, so that a try that
 * ends at the same moment either counts there or takes the note back afterwards.
 */
export async function noteUnsentEmail(
  task: NetworkTask,
  kind?: UnsentKind,
  mayHaveGoneOut: (tx: Pick<NodePgDatabase, "select">) => Promise<boolean> = async () => false,
) {
  const db = getDb();
  if (!db) return undefined;
  return db.transaction(async (tx) => {
    const [now] = await tx.select().from(networkTasks).where(eq(networkTasks.id, task.id)).for("update");
    if (!now || now.assigneeUserId !== task.assigneeUserId) return undefined;
    const { history } = now;
    const holds = kind && !taskHandoffAlreadySent(now, "email") && !(await mayHaveGoneOut(tx));
    if (!holds && !unsentEmail(history)) return { history };
    const entry = { kind: holds ? kind : EMAIL_UNSURE, at: new Date().toISOString() };
    const [saved] = await tx
      .update(networkTasks)
      .set({ history: [...history, entry], updatedAt: new Date() })
      .where(eq(networkTasks.id, task.id))
      .returning({ history: networkTasks.history });
    return saved;
  });
}

/** The task's notify address. */
export function parseFirstEmailChannel(task: NetworkTask): string | null {
  const ch = task.deliveryChannels ?? [];
  const email = ch.find((c) => c.kind === "email" && typeof c.address === "string" && c.address.includes("@"));
  return email?.address.trim() ?? null;
}

/** Nothing says that it went out, so opening the task again sends a second copy. That beats nobody getting the task. */
export function warnUnrecordedHandoff(taskId: string, channel: HandoffChannel): void {
  console.warn(
    `[task-handoff/${channel}-unrecorded] task ${taskId}: the message went out, but nothing about it could be saved. ` +
      "If the task is opened again, that may send a second copy.",
  );
}

/**
 * The task, with a note in its history for each handoff that went out but whose own note couldn't be saved.
 * Two other records tell us: our list of emails (`email_events`), and the lines the server wrote about its own
 * handoffs in the message log. For asking who has had the task. Never save this copy.
 */
export async function withMissedHandoffs(task: NetworkTask): Promise<NetworkTask> {
  const db = getDb();
  if (!db) return task;
  const [recorded, logged] = await Promise.all([
    db.select().from(emailEvents).where(and(
      eq(emailEvents.emailType, "task_handoff"),
      eq(emailEvents.status, "sent"),
      sql`${emailEvents.payload}->>'taskId' = ${task.id}`,
    )).orderBy(asc(emailEvents.createdAt)),
    db.select().from(communicationEvents).where(and(
      eq(communicationEvents.taskId, task.id),
      like(communicationEvents.id, `${HANDOFF_LINE}%`),
    )).orderBy(asc(communicationEvents.createdAt)),
  ]);

  const known = new Set((task.externalRefs ?? []).map((r) => `${r.system}:${r.id}`));
  const isNew = (key: string) => !known.has(key) && !!known.add(key);
  const missed = [
    ...recorded.map((e) => ({
      key: `${e.payload?.provider}:handoff:${e.payload?.outboundId}`, at: e.createdAt, channel: "email",
      to: e.recipient, assigneeUserId: e.payload?.assigneeUserId,
    })),
    ...logged.map((e) => ({
      key: e.dedupeKey, at: e.occurredAt, channel: e.channel,
      to: e.actorExternalHandle ?? "", assigneeUserId: e.payload.assigneeUserId,
    })),
  ].filter((m) => isNew(m.key));
  if (missed.length === 0) return task;

  const [volunteer] = task.assigneeUserId
    ? await db.select({ email: users.email }).from(users).where(eq(users.id, task.assigneeUserId)).limit(1)
    : [];
  const theirs = senderAddress(volunteer?.email ?? "");
  const contact = senderAddress(parseFirstEmailChannel(task) ?? "");

  const notes = missed.flatMap(({ at, channel, to, assigneeUserId }) => {
    const entry = { kind: `handoff_${channel}_sent`, at: at.toISOString() };
    if (channel !== "email") return [entry];
    if (assigneeUserId !== undefined) return [{ ...entry, assigneeUserId, to }];
    // Older records don't say whom it was for, only where it went.
    const address = senderAddress(to);
    if (address && address === theirs) return [{ ...entry, assigneeUserId: task.assigneeUserId, to }];
    if (address && address === contact) return [{ ...entry, assigneeUserId: null, to }];
    return [];
  });
  return { ...task, history: [...notes, ...(task.history ?? [])] };
}

export type HandoffChannel = "email" | import("@shared/connectors/types").ConnectorId;

/** In a task's history: the volunteer who had it no longer does, because the owner asked for a new match. */
export const MATCH_RELEASED = "match_released";

/**
 * The emails that went out with the task, and whom each was for: a volunteer's ID, or null for the notify address.
 * Older notes don't say. That email went to the last person who had said yes by then, or to the notify address if
 * nobody had. When nobody ever did, we can't tell, and `holder` is undefined.
 */
export function handoffEmails(task: NetworkTask): { to: unknown; holder: string | null | undefined }[] {
  const history = task.history ?? [];
  const yesBefore = (i: number) => history.slice(0, i).findLast((h) => h?.kind === "match_accepted");
  const everTaken = !!yesBefore(history.length);
  return history.flatMap((h, i) => {
    if (h?.kind !== "handoff_email_sent") return [];
    const guess = everTaken ? yesBefore(i)?.candidateUserId ?? null : undefined;
    const holder = h.assigneeUserId === undefined ? guess : h.assigneeUserId;
    return [{ to: h.to, holder: holder as string | null | undefined }];
  });
}

/** Those that went to whoever has the task now: the volunteer, or without one the notify address. */
export function handoffEmailsToHolder(task: NetworkTask) {
  return handoffEmails(task).filter(({ holder }) => holder === undefined || holder === task.assigneeUserId);
}

/** The volunteers who had the task and no longer do. */
export function letGoUserIds(task: NetworkTask): string[] {
  return (task.history ?? [])
    .filter((h) => h?.kind === MATCH_RELEASED && h.candidateUserId !== task.assigneeUserId)
    .map((h) => String(h.candidateUserId));
}

export function taskHandoffAlreadySent(
  task: typeof networkTasks.$inferSelect,
  channel: HandoffChannel,
): boolean {
  const history = task.history ?? [];
  const refs = task.externalRefs ?? [];
  if (channel === "email") {
    if (handoffEmailsToHolder(task).length > 0) return true;
    // A reference without a note doesn't say whom it was for, so it counts until the task changes hands.
    if (history.some((h) => h?.kind === "handoff_email_sent" || h?.kind === MATCH_RELEASED)) return false;
    return refs.some(
      (r) => (r.system === "resend" || r.system === "agentmail") && r.id.startsWith("handoff:"),
    );
  }
  // The other channels write to the owner, so once is enough whoever has the task.
  const kind = `handoff_${channel}_sent`;
  if (history.some((h) => h && typeof h === "object" && (h as { kind?: string }).kind === kind)) {
    return true;
  }
  return refs.some((r) => r.system === channel && r.id.startsWith("handoff:"));
}
