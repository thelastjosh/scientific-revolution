/**
 * The shared onboarding invite behind the fellowship link, and the list of
 * people who came in through it.
 *
 * Preview deployments share the production database, so only production (or
 * local dev) creates the invite. Previews read whatever production created.
 */
import { desc, eq } from "drizzle-orm";
import { FELLOWSHIP_INVITE, type FellowshipPerson } from "@shared/fellowship-pilot";
import { inviteRedemptions, onboardingInvites, organizations, users } from "@shared/schema";
import { getDb } from "../db";

function mayWrite(): boolean {
  if (process.env.VERCEL === "1") return process.env.VERCEL_ENV === "production";
  return true;
}

let ensured: Promise<boolean> | null = null;

/** Returns true when the invite exists (creating it if this deployment may). */
export function ensureFellowshipInvite(): Promise<boolean> {
  if (!ensured) {
    ensured = doEnsure().catch((e) => {
      console.error("[fellowship] could not ensure invite", e);
      ensured = null;
      return false;
    });
  }
  return ensured;
}

async function doEnsure(): Promise<boolean> {
  const db = getDb();
  if (!db) return false;
  const existing = await db
    .select({ token: onboardingInvites.token })
    .from(onboardingInvites)
    .where(eq(onboardingInvites.token, FELLOWSHIP_INVITE.token))
    .limit(1);
  if (existing[0]) return true;
  if (!mayWrite()) return false;
  // Only link the organization if it exists, so membership inserts can't fail.
  const org = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.id, FELLOWSHIP_INVITE.organizationId))
    .limit(1);
  await db
    .insert(onboardingInvites)
    .values({
      token: FELLOWSHIP_INVITE.token,
      organizationId: org[0] ? FELLOWSHIP_INVITE.organizationId : null,
      inviterRelationshipLabel: FELLOWSHIP_INVITE.inviterRelationshipLabel,
      description: FELLOWSHIP_INVITE.description,
      maxUses: null,
    })
    .onConflictDoNothing();
  return true;
}

function excerpt(text: string | null, max = 600): string | null {
  const t = text?.trim();
  if (!t) return null;
  return t.length > max ? `${t.slice(0, max).trimEnd()}…` : t;
}

export async function listFellowshipPeople(): Promise<FellowshipPerson[]> {
  const db = getDb();
  if (!db) return [];
  const rows = await db
    .select({
      userId: users.id,
      firstName: users.firstName,
      lastName: users.lastName,
      email: users.email,
      bio: users.bio,
      profileMarkdown: users.profileMarkdown,
      joinedAt: inviteRedemptions.createdAt,
    })
    .from(inviteRedemptions)
    .innerJoin(users, eq(users.id, inviteRedemptions.redeemerUserId))
    .where(eq(inviteRedemptions.inviteToken, FELLOWSHIP_INVITE.token))
    .orderBy(desc(inviteRedemptions.createdAt))
    .limit(2000);
  return rows.map((r) => ({
    userId: r.userId,
    name: `${r.firstName} ${r.lastName}`.trim(),
    email: r.email,
    joinedAt: r.joinedAt.toISOString(),
    bio: r.bio ?? null,
    profileExcerpt: excerpt(r.profileMarkdown),
  }));
}
