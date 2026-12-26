/**
 * The shared onboarding invite behind the fellowship link, and the list of
 * people who came in through it, or through an agent's introduction for it
 * once the page told them who reads their profile.
 *
 * Preview deployments share the production database, so only production (or
 * local dev) creates the invite. Previews read whatever production created.
 */
import { and, desc, eq, isNull, like, min, or, sql } from "drizzle-orm";
import { AGENT_INVITE_LABEL_PREFIX, AGENT_INVITE_TOKEN_PREFIX } from "@shared/agent-intro";
import { FELLOWSHIP_DESCRIPTION_START, FELLOWSHIP_INVITE, type FellowshipPerson } from "@shared/fellowship-pilot";
import { inviteRedemptions, onboardingInvites, organizations, users, type OnboardingInvite } from "@shared/schema";
import { getDb, mayWrite } from "../db";
import { logFailure } from "../errors";

let ensured: Promise<boolean> | null = null;

/** Returns true when the invite exists (creating it if this deployment may). */
export function ensureFellowshipInvite(): Promise<boolean> {
  if (!ensured) {
    ensured = doEnsure().catch((e) => {
      logFailure("fellowship/ensure-invite", e);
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

/**
 * Whether the agent door made this invite, for the fellowship. A member can write any label and description, but
 * can't choose the token. An agent can't fake the description either: the door takes anything that names the
 * policy fellowship as an introduction for it. `madeByAgentDoor` asks the database the same.
 */
export function isAgentFellowshipInvite(invite: OnboardingInvite): boolean {
  return (
    invite.token.startsWith(AGENT_INVITE_TOKEN_PREFIX) &&
    !invite.creatorUserId &&
    Boolean(invite.inviterRelationshipLabel?.startsWith(AGENT_INVITE_LABEL_PREFIX)) &&
    Boolean(invite.description?.includes(FELLOWSHIP_DESCRIPTION_START))
  );
}

const madeByAgentDoor = and(
  like(onboardingInvites.token, `${AGENT_INVITE_TOKEN_PREFIX}%`),
  isNull(onboardingInvites.creatorUserId),
  like(onboardingInvites.inviterRelationshipLabel, `${AGENT_INVITE_LABEL_PREFIX}%`),
  like(onboardingInvites.description, `%${FELLOWSHIP_DESCRIPTION_START}%`),
)!;

/**
 * What a redemption of an agent's fellowship invite keeps in `session_id`, which nothing else uses: the page said who
 * reads a profile before this person joined. Without it, they joined before we said so, and stay off the list until
 * they say yes on the fellowship's page.
 */
export const TOLD_WHO_READS = "told-who-reads";

const introducedAndTold = and(madeByAgentDoor, eq(inviteRedemptions.sessionId, TOLD_WHO_READS))!;

const listed = or(eq(onboardingInvites.token, FELLOWSHIP_INVITE.token), introducedAndTold);

/** Whether the reviewers see this person, whichever way they came in. */
export async function isOnFellowshipList(userId: string): Promise<boolean> {
  const db = getDb();
  if (!db) throw new Error("Database is not configured");
  const rows = await db
    .select({ id: inviteRedemptions.id })
    .from(inviteRedemptions)
    .innerJoin(onboardingInvites, eq(onboardingInvites.token, inviteRedemptions.inviteToken))
    .where(and(eq(inviteRedemptions.redeemerUserId, userId), listed))
    .limit(1);
  return Boolean(rows[0]);
}

/** Everyone once, from the first day they came in either way. */
export async function listFellowshipPeople(): Promise<FellowshipPerson[]> {
  const db = getDb();
  if (!db) return [];
  const joinedAt = min(inviteRedemptions.createdAt);
  const rows = await db
    .select({
      userId: users.id,
      firstName: users.firstName,
      lastName: users.lastName,
      email: users.email,
      bio: users.bio,
      profileMarkdown: users.profileMarkdown,
      joinedAt,
      introducedByAgent: sql<boolean>`coalesce(bool_or(${introducedAndTold}), false)`,
    })
    .from(inviteRedemptions)
    .innerJoin(users, eq(users.id, inviteRedemptions.redeemerUserId))
    .innerJoin(onboardingInvites, eq(onboardingInvites.token, inviteRedemptions.inviteToken))
    .where(listed)
    .groupBy(users.id)
    .orderBy(desc(joinedAt))
    .limit(2000);
  return rows.map((r) => ({
    userId: r.userId,
    name: `${r.firstName} ${r.lastName}`.trim(),
    email: r.email,
    joinedAt: r.joinedAt!.toISOString(),
    bio: r.bio ?? null,
    profileExcerpt: excerpt(r.profileMarkdown),
    introducedByAgent: r.introducedByAgent,
  }));
}
