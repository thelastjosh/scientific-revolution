import { and, eq, inArray, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { organizationAgents, organizations, type OrganizationAgent } from "@shared/schema";
import { getDb } from "./db";

export type AgentStatus = "pending" | "active" | "degraded" | "disabled";

export async function getAgentByOrganizationId(organizationId: string) {
  const db = getDb();
  if (!db) return null;
  const rows = await db
    .select()
    .from(organizationAgents)
    .where(eq(organizationAgents.organizationId, organizationId))
    .limit(1);
  return rows[0] ?? null;
}

export async function getAgentById(id: string) {
  const db = getDb();
  if (!db) return null;
  const rows = await db.select().from(organizationAgents).where(eq(organizationAgents.id, id)).limit(1);
  return rows[0] ?? null;
}

export async function listAllAgents() {
  const db = getDb();
  if (!db) return [];
  return db.select().from(organizationAgents);
}

type NewAgent = {
  organizationId: string;
  runtimeKind: string;
  baseUrl: string;
  capabilityManifest?: string[];
  managedBy?: "byo" | "sail_managed";
  status?: AgentStatus;
};

/** An organization has one agent. Gives nothing back if it already has one, and leaves that one as it is. */
async function insertAgent(input: NewAgent) {
  const db = getDb();
  if (!db) throw new Error("Database is not configured");
  const org = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.id, input.organizationId))
    .limit(1);
  if (!org[0]) {
    const err = new Error("Organization not found");
    (err as { status?: number }).status = 404;
    throw err;
  }
  const signingSecret = nanoid(48);
  const [row] = await db
    .insert(organizationAgents)
    .values({
      organizationId: input.organizationId,
      runtimeKind: input.runtimeKind.slice(0, 32),
      baseUrl: input.baseUrl.trim(),
      signingSecret,
      capabilityManifest: input.capabilityManifest ?? [],
      managedBy: input.managedBy ?? "byo",
      status: input.status ?? "pending",
    })
    .onConflictDoNothing({ target: organizationAgents.organizationId })
    .returning();
  return row;
}

export async function createOrganizationAgent(input: NewAgent) {
  const row = await insertAgent(input);
  if (!row) {
    const err = new Error(
      "This organization already has an agent. You can switch that one off or give it a new secret, " +
        "and the organization's coordinator can change its other settings.",
    );
    (err as { status?: number }).status = 409;
    throw err;
  }
  return row;
}

type SavedAgent = { agent: OrganizationAgent; signingSecret: string | null };

export async function upsertOrganizationAgent(input: {
  organizationId: string;
  runtimeKind: string;
  baseUrl: string;
  capabilityManifest?: string[];
  managedBy?: "byo" | "sail_managed";
}): Promise<SavedAgent> {
  const existing = await getAgentByOrganizationId(input.organizationId);
  if (existing) {
    const db = getDb();
    if (!db) throw new Error("Database is not configured");
    const [row] = await db
      .update(organizationAgents)
      .set({
        runtimeKind: input.runtimeKind.slice(0, 32),
        baseUrl: input.baseUrl.trim(),
        capabilityManifest: input.capabilityManifest ?? existing.capabilityManifest,
        managedBy: input.managedBy ?? existing.managedBy,
        updatedAt: new Date(),
      })
      .where(eq(organizationAgents.id, existing.id))
      .returning();
    return { agent: row!, signingSecret: null };
  }
  const agent = await insertAgent(input);
  // Someone else registered it a moment ago, so this saves over their settings instead.
  if (!agent) return upsertOrganizationAgent(input);
  return { agent, signingSecret: agent.signingSecret };
}

export async function updateAgentStatus(id: string, status: AgentStatus) {
  const db = getDb();
  if (!db) throw new Error("Database is not configured");
  const [row] = await db
    .update(organizationAgents)
    .set({ status, updatedAt: new Date() })
    .where(eq(organizationAgents.id, id))
    .returning();
  return row ?? null;
}

/** How the last message to a working agent went. Switching agents on and off is an admin's choice, so that stays as it is. */
export async function noteDelivery(id: string, status: "active" | "degraded") {
  const db = getDb();
  if (!db) throw new Error("Database is not configured");
  await db
    .update(organizationAgents)
    .set({ status, updatedAt: new Date() })
    .where(and(eq(organizationAgents.id, id), inArray(organizationAgents.status, ["active", "degraded"])));
}

export async function rotateSigningSecret(organizationId: string) {
  const db = getDb();
  if (!db) throw new Error("Database is not configured");
  const signingSecret = nanoid(48);
  const [row] = await db
    .update(organizationAgents)
    .set({ signingSecret, updatedAt: new Date() })
    .where(eq(organizationAgents.organizationId, organizationId))
    .returning();
  if (!row) {
    const err = new Error("Agent registration not found");
    (err as { status?: number }).status = 404;
    throw err;
  }
  return row;
}

/** A sign of life brings back an agent we had trouble reaching. It doesn't switch one on. */
export async function touchHeartbeat(organizationId: string) {
  const db = getDb();
  if (!db) return;
  await db
    .update(organizationAgents)
    .set({
      lastHeartbeatAt: new Date(),
      status: sql`case when ${organizationAgents.status} = 'degraded' then 'active' else ${organizationAgents.status} end`,
      updatedAt: new Date(),
    })
    .where(eq(organizationAgents.organizationId, organizationId));
}

export function maskSigningSecret(secret: string): string {
  if (secret.length <= 8) return "****";
  return `${secret.slice(0, 4)}…${secret.slice(-4)}`;
}
