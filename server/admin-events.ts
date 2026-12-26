/** A record of what admins and reviewers do, kept in admin_events. */
import { desc, eq, sql } from "drizzle-orm";
import { adminEvents, type AdminEvent } from "@shared/schema";
import { getDb, mayWrite } from "./db";
import { ForThePerson } from "./errors";

type Db = NonNullable<ReturnType<typeof getDb>>;

/** Who, what and which one. Never contact details, message text, notes or secrets. */
type AdminAction = {
  actorUserId: string | undefined;
  eventType: string;
  targetType?: string;
  targetId?: string;
  payload?: Record<string, string | number | boolean | undefined>;
};

/** Database errors can repeat what was being saved, so the log only gets the kind of error. */
function kindOf(e: unknown): string {
  const err = e as { name?: string; code?: string; cause?: { code?: string } } | null;
  return `${err?.name ?? "Error"} ${err?.code ?? err?.cause?.code ?? ""}`.trim();
}

function didHappen(result: unknown): boolean {
  return Boolean(result) && (result as { ok?: boolean }).ok !== false;
}

/**
 * Records a change, then makes it. If it can't be recorded, it isn't made. If it is recorded
 * and then doesn't happen (`change` throws, or gives nothing or `ok: false`), the record says so.
 */
export async function recordChange<T>(action: AdminAction, change: () => Promise<T>): Promise<T> {
  const db = getDb();
  if (!db) throw new ForThePerson("Database is not configured");
  let id: string;
  try {
    const [row] = await db.insert(adminEvents).values(action).returning({ id: adminEvents.id });
    id = row!.id;
  } catch (e) {
    console.error(`[admin-events] ${action.eventType} not recorded, so not done: ${kindOf(e)}`);
    throw new ForThePerson("We couldn't record this change, so we didn't make it. Please try again.");
  }

  const markFailed = () =>
    db
      .update(adminEvents)
      .set({ payload: { ...action.payload, failed: true } })
      .where(eq(adminEvents.id, id))
      .catch((e) => console.error(`[admin-events] ${id} failed and isn't marked: ${kindOf(e)}`));
  try {
    const result = await change();
    if (!didHappen(result)) await markFailed();
    return result;
  } catch (e) {
    await markFailed();
    throw e;
  }
}

/**
 * Records that someone read people's details. Reading goes on if this fails. Previews share
 * the live database, so there it only reaches the log.
 */
export async function recordRead(actorUserId: string | undefined, eventType: string): Promise<void> {
  if (!mayWrite()) {
    console.log(`[admin-events] ${eventType} by ${actorUserId}, on a preview`);
    return;
  }
  try {
    const db = getDb();
    if (!db) throw new ForThePerson("Database is not configured");
    await db.insert(adminEvents).values({ actorUserId, eventType });
  } catch (e) {
    console.error(`[admin-events] ${eventType} by ${actorUserId} not recorded: ${kindOf(e)}`);
  }
}

/**
 * Newest first, a page at a time: `before` is the ID of the last one already shown. Gives nothing if
 * that one isn't there. The database compares the times, because it keeps them finer than a Date does.
 */
export async function listAdminEvents(db: Db, limit: number, before?: string): Promise<AdminEvent[] | null> {
  if (before) {
    const [last] = await db.select({ id: adminEvents.id }).from(adminEvents).where(eq(adminEvents.id, before));
    if (!last) return null;
  }
  return db
    .select()
    .from(adminEvents)
    .where(before
      ? sql`(${adminEvents.createdAt}, ${adminEvents.id}) <
          (select last.created_at, last.id from ${adminEvents} last where last.id = ${before})`
      : undefined)
    .orderBy(desc(adminEvents.createdAt), desc(adminEvents.id))
    .limit(limit);
}
