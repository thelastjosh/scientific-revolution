/** Admins give people a role, or take it away. */
import type { Express } from "express";
import { asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { adminEvents, users } from "@shared/schema";
import { isAdminUser, listedAccess, requireRole, roleOf, USER_ROLES, type UserRole } from "../admin-access";
import { recordRead } from "../admin-events";
import { safe } from "../auth-middleware";
import { getDb, mayWrite } from "../db";
import { ForThePerson, logFailure } from "../errors";

const roleChangeSchema = z.object({
  role: z.enum(USER_ROLES),
  /** The role the admin saw when they decided. */
  from: z.enum(USER_ROLES),
});

type Outcome = { status: 200; role: UserRole } | { status: 403 | 404 | 409; message: string };

async function changeRole(actorUserId: string, targetId: string, from: UserRole, to: UserRole): Promise<Outcome> {
  const db = getDb();
  if (!db) throw new ForThePerson("Database is not configured");
  return db.transaction(async (tx): Promise<Outcome> => {
    // Both rows stay locked until we're done, always in the same order. So when two admins take away each
    // other's role at once, the second one waits here and then finds they aren't an admin any more.
    const rows = await tx
      .select({ id: users.id, email: users.email, role: users.role })
      .from(users)
      .where(inArray(users.id, [actorUserId, targetId]))
      .orderBy(asc(users.id))
      .for("no key update");
    const actor = rows.find((r) => r.id === actorUserId);
    const target = rows.find((r) => r.id === targetId);
    if (!actor || !isAdminUser(actor)) return { status: 403, message: "Admin role required" };
    if (!target) return { status: 404, message: "We couldn't find that account." };

    const current = roleOf(target);
    if (current === to) return { status: 200, role: to };
    if (current !== from) {
      return { status: 409, message: `Someone else just changed this role to ${current}. Please look again.` };
    }
    try {
      // In the same transaction as the change, so there is never one without the other.
      await tx.insert(adminEvents).values({
        actorUserId,
        eventType: "member_role_change",
        targetType: "user",
        targetId,
        payload: { from: current, to },
      });
    } catch (e) {
      logFailure("admin-roles/record", e);
      throw new ForThePerson("We couldn't record this change, so we didn't make it. Please try again.");
    }
    await tx.update(users).set({ role: to, updatedAt: new Date() }).where(eq(users.id, targetId));
    return { status: 200, role: to };
  });
}

export function registerRoleRoutes(app: Express): void {
  app.get("/api/admin/roles", requireRole("admin"), safe(async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ message: "Database is not configured" });
    const rows = await db
      .select({
        id: users.id, firstName: users.firstName, lastName: users.lastName, email: users.email, role: users.role,
      })
      .from(users)
      .orderBy(asc(users.firstName), asc(users.lastName), asc(users.id));
    await recordRead(req.userId, "role_list_read");
    res.setHeader("Cache-Control", "private, no-store");
    res.json({
      people: rows.map((u) => ({ ...u, role: roleOf(u), listedAs: listedAccess(u), isYou: u.id === req.userId })),
    });
  }));

  app.put("/api/admin/members/:userId/role", requireRole("admin"), safe(async (req, res) => {
    if (!mayWrite()) return res.status(403).json({ message: "Roles can't be changed on a preview." });
    const parsed = roleChangeSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "Choose member, reviewer or admin." });
    }
    // Every change is made by an admin to someone else, so an admin is always left.
    if (req.params.userId === req.userId) {
      return res.status(403).json({ message: "You can't change your own role. Another admin can." });
    }
    const out = await changeRole(req.userId!, req.params.userId, parsed.data.from, parsed.data.role);
    if (out.status !== 200) return res.status(out.status).json({ message: out.message });
    res.json({ role: out.role });
  }));
}
