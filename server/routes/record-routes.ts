/**
 * The record of what admins and reviewers do, for admins to read. There is no way to change it from here.
 *
 * An entry is told in words we choose. Whatever else a row holds stays in the database.
 */
import type { Express } from "express";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { networkSensitiveApprovals, organizationAgents, organizations, users, type AdminEvent } from "@shared/schema";
import { requireRole } from "../admin-access";
import { listAdminEvents } from "../admin-events";
import { safe } from "../auth-middleware";
import { getDb } from "../db";

const PAGE = 50;

/** What an event is about, in words. */
type Told = {
  person: string;
  organization: string;
  /** The organization an agent, approval or invite belongs to. */
  itsOrganization: string;
  id: string;
  /** Something from the payload, if it's there. */
  detail: (key: string) => string;
};

const READS: Record<string, string> = {
  dashboard_people_read: "opened the dashboard, which shows admins people's details",
  fellowship_list_read: "read the fellowship list",
  member_summary_read: "opened the admin page, which shows members' details",
  user_list_read: "read the list of accounts",
  profile_list_read: "read members' profiles",
  role_list_read: "opened the roles",
  approval_list_read: "read the messages waiting for approval",
  network_events_read: "read an organization's messages",
};

const CHANGES: Record<string, (t: Told) => string> = {
  member_role_change: (t) => `changed the role of ${t.person} from ${t.detail("from")} to ${t.detail("to")}`,
  member_phone_change: (t) =>
    `${t.detail("cleared") === "true" ? "removed" : "saved"} the phone number of ${t.person}`,
  admin_test_email: (t) => `sent a test email to ${t.person}`,
  admin_test_telegram: (t) => `sent a test Telegram message to ${t.person}`,
  admin_test_workspace_message: (t) => `sent a test workspace message to ${t.person}`,
  experiment_change: (t) => {
    const enabled = t.detail("enabled");
    const parts = [
      enabled && `turned ${enabled === "true" ? "on" : "off"}`,
      t.detail("variant") && `set to ${t.detail("variant")}`,
    ].filter(Boolean);
    return `changed the experiment ${t.id}${parts.length ? `: ${parts.join(", ")}` : ""}`;
  },
  agent_create: (t) => `registered an agent for ${t.organization} (${t.detail("runtimeKind")}, ${t.detail("status")})`,
  agent_secret_rotate: (t) => `gave the agent of ${t.organization} a new secret`,
  agent_ping: (t) => `sent a test call to the agent of ${t.organization}`,
  agent_status_change: (t) => `set the agent of ${t.itsOrganization} to ${t.detail("status")}`,
  agent_settings_change: (t) => `saved the agent settings of ${t.organization} (${t.detail("runtimeKind")})`,
  approval_resolve: (t) => `marked a message from ${t.itsOrganization} as ${t.detail("status")}`,
  network_test_event: (t) =>
    `added a test message for ${t.organization} (${t.detail("channel")}, ${t.detail("direction")})`,
  matchmaking_demo_run: (t) => `ran the matchmaking demo on task ${t.id}`,
  invite_create: (t) => `made an invite to ${t.organization}`,
  shared_invite_close: (t) => `closed the shared invite that starts with ${t.id} (${t.itsOrganization})`,
};

/** Enough of an account's ID to tell two people apart. */
const shortId = (id: string) => id.slice(0, 8);

type Named = { id: string; name: string };

/** The names behind the IDs on one page. Names only, never contact details. */
async function namesFor(db: NonNullable<ReturnType<typeof getDb>>, events: AdminEvent[]) {
  const targets = (type: string) =>
    events.flatMap((e) => (e.targetType === type && e.targetId ? [e.targetId] : []));
  const find = async (idsToFind: string[], query: (some: string[]) => Promise<Named[]>) => {
    const some = Array.from(new Set(idsToFind));
    return new Map(some.length ? (await query(some)).map((r) => [r.id, r.name]) : []);
  };

  const namesake = alias(users, "namesake");
  const nameOf = (u: typeof users | typeof namesake) => sql`lower(trim(${u.firstName} || ' ' || ${u.lastName}))`;
  const [people, agents, approvals] = await Promise.all([
    find([...events.flatMap((e) => e.actorUserId ?? []), ...targets("user")], async (some) => {
      const rows = await db
        .selectDistinctOn([users.id], {
          id: users.id, firstName: users.firstName, lastName: users.lastName, namesakeId: namesake.id,
        })
        .from(users)
        .leftJoin(namesake, and(ne(namesake.id, users.id), eq(nameOf(namesake), nameOf(users))))
        .where(inArray(users.id, some));
      return rows.map((u) => {
        const name = `${u.firstName} ${u.lastName}`.trim();
        // Anyone can sign up under any name, so say which account it was when two share one.
        return { id: u.id, name: name && !u.namesakeId ? name : `${name || "someone"} (account ${shortId(u.id)})` };
      });
    }),
    find(targets("agent"), (some) =>
      db.select({ id: organizationAgents.id, name: organizationAgents.organizationId })
        .from(organizationAgents).where(inArray(organizationAgents.id, some))),
    find(targets("approval"), (some) =>
      db.select({ id: networkSensitiveApprovals.id, name: networkSensitiveApprovals.organizationId })
        .from(networkSensitiveApprovals).where(inArray(networkSensitiveApprovals.id, some))),
  ]);

  const organizationIdOf = (e: AdminEvent): string | undefined => {
    const id = e.targetId ?? "";
    if (e.targetType === "organization") return id;
    if (e.targetType === "agent") return agents.get(id);
    if (e.targetType === "approval") return approvals.get(id);
    const fromInvite = e.payload?.organizationId;
    return typeof fromInvite === "string" ? fromInvite : undefined;
  };
  const orgs = await find(events.flatMap((e) => organizationIdOf(e) ?? []), (some) =>
    db.select({ id: organizations.id, name: organizations.name })
      .from(organizations).where(inArray(organizations.id, some)));
  return { people, orgs, organizationIdOf };
}

function tell(event: AdminEvent, names: Awaited<ReturnType<typeof namesFor>>): string {
  const read = Object.hasOwn(READS, event.eventType) ? READS[event.eventType] : undefined;
  if (read) return read;
  const change = Object.hasOwn(CHANGES, event.eventType) ? CHANGES[event.eventType] : undefined;
  if (!change) return `did something this page has no words for yet (${event.eventType})`;

  const id = (event.targetId ?? "").slice(0, 64);
  const organizationId = names.organizationIdOf(event);
  return change({
    id,
    person: names.people.get(id) ?? `an account we can't find (${shortId(id)})`,
    organization: names.orgs.get(id) ?? `an organization we can't find (${id})`,
    itsOrganization: organizationId ? names.orgs.get(organizationId) ?? organizationId : "no organization we can find",
    detail: (key) => {
      const value = event.payload?.[key];
      return typeof value === "string" || typeof value === "boolean" ? String(value) : "";
    },
  });
}

export function registerRecordRoutes(app: Express): void {
  app.get("/api/admin/record", requireRole("admin"), safe(async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ message: "Database is not configured" });
    const before = z.string().uuid().optional().safeParse(req.query.before);
    const events = before.success ? await listAdminEvents(db, PAGE + 1, before.data) : null;
    if (!events) return res.status(400).json({ message: "We lost your place in the record. Please reload the page." });

    const shown = events.slice(0, PAGE);
    const names = await namesFor(db, shown);
    res.setHeader("Cache-Control", "private, no-store");
    res.json({
      entries: shown.map((e) => ({
        id: e.id,
        at: e.createdAt.toISOString(),
        who: e.actorUserId ? names.people.get(e.actorUserId) ?? null : null,
        what: tell(e, names),
        failed: e.payload?.failed === true,
      })),
      /** Where the older ones start, or null at the end. */
      older: events.length > PAGE ? shown.at(-1)!.id : null,
    });
  }));
}
