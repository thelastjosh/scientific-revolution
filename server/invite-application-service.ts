import { and, eq, gt, isNull, lt, or, sql, TransactionRollbackError } from "drizzle-orm";
import {
  inviteRedemptions,
  onboardingInvites,
  onboardingContexts,
  organizationMembers,
  userEdges,
} from "@shared/schema";
import { getDb } from "./db";
import { evaluateInviteValidity } from "./invite-lifecycle-service";
import type { OnboardingInvite } from "@shared/schema";
import {
  FELLOWSHIP_INVITE,
  FELLOWSHIP_MEMBERSHIP,
  FELLOWSHIP_REVIEWERS_READ,
  FELLOWSHIP_REVIEWERS_READ_INTRODUCED,
} from "@shared/fellowship-pilot";
import { isAgentFellowshipInvite, TOLD_WHO_READS } from "./fellowship-pilot/invite";

/** Whether this person came in through this invite, whatever has happened to it since. */
export async function hasUsedInvite(inviteToken: string, userId: string): Promise<boolean> {
  const db = getDb();
  if (!db) throw new Error("Database is not configured");
  const rows = await db
    .select({ id: inviteRedemptions.id })
    .from(inviteRedemptions)
    .where(and(eq(inviteRedemptions.inviteToken, inviteToken), eq(inviteRedemptions.redeemerUserId, userId)))
    .limit(1);
  return Boolean(rows[0]);
}

/** The invite while it works. After that, only for the person signed in who came in through it. */
export async function inviteFor(
  invite: OnboardingInvite | null,
  userId: string | undefined,
): Promise<OnboardingInvite | null> {
  if (!invite || evaluateInviteValidity(invite) === "valid") return invite;
  return userId && (await hasUsedInvite(invite.token, userId)) ? invite : null;
}

/** Joining through one of these puts someone on the fellowship reviewers' list, so they read this first. */
function whoWillRead(invite: OnboardingInvite): string | null {
  const readers = isAgentFellowshipInvite(invite)
    ? FELLOWSHIP_REVIEWERS_READ_INTRODUCED
    : invite.token === FELLOWSHIP_INVITE.token
      ? FELLOWSHIP_REVIEWERS_READ
      : null;
  if (!readers) return null;
  const membership = invite.organizationId === FELLOWSHIP_INVITE.organizationId ? ` ${FELLOWSHIP_MEMBERSHIP}` : "";
  return `If you create an account or log in here, ${readers}${membership}`;
}

/** What the page shows of an invite. Add a field here only when the page needs it. */
export function inviteForPage(invite: OnboardingInvite | null) {
  return {
    inviteFirstName: invite?.firstName?.trim() ?? null,
    inviteProfile: invite && {
      token: invite.token,
      firstName: invite.firstName,
      email: invite.email,
      description: invite.description,
      researchSummary: invite.researchSummary,
      // Not stored with the invite, so links we emailed before have it too.
      whoWillRead: whoWillRead(invite),
    },
  };
}

const OTHER_ADDRESS =
  "This invite was sent to another email address, so we haven't added it to this account. Use the account with that address, or ask for an invite to this one.";

/** An invite sent to one address is for the account with that address. Without an address, it's for whoever has the link. */
function isFor(invite: OnboardingInvite, userEmail: string): boolean {
  const address = invite.email?.trim().toLowerCase();
  return !address || address === userEmail.trim().toLowerCase();
}

type Db = NonNullable<ReturnType<typeof getDb>>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

async function findInvite(db: Db, token: string): Promise<OnboardingInvite | null> {
  const inviteRows = await db
    .select()
    .from(onboardingInvites)
    .where(eq(onboardingInvites.token, token))
    .limit(1)
    .catch(async (e) => {
      const err = e as { code?: string };
      if (err.code !== "42703") throw e;
      const rows = await db
        .select({
          token: onboardingInvites.token,
          firstName: onboardingInvites.firstName,
          email: onboardingInvites.email,
          description: onboardingInvites.description,
          researchSummary: onboardingInvites.researchSummary,
          createdAt: onboardingInvites.createdAt,
        })
        .from(onboardingInvites)
        .where(eq(onboardingInvites.token, token))
        .limit(1);
      return rows.map(
        (row) =>
          ({
            ...row,
            creatorUserId: null,
            organizationId: null,
            inviterRelationshipLabel: null,
            inviterContextSummary: row.description ?? null,
            maxUses: null,
            useCount: 0,
            expiresAt: null,
            revokedAt: null,
            lastUsedAt: null,
          }) as OnboardingInvite,
      );
    });
  return inviteRows[0] ?? null;
}

/**
 * Undefined on a database that hasn't run the migrations and lacks the columns or table.
 * The savepoint keeps that miss from ending the whole transaction.
 */
async function ifMigrated<T>(tx: Tx, run: (tx: Tx) => Promise<T>): Promise<T | undefined> {
  try {
    return await tx.transaction(run);
  } catch (e) {
    const { code } = e as { code?: string };
    if (code === "42P01" || code === "42703") return undefined;
    throw e;
  }
}

/**
 * Takes one use of the invite, unless it has none left. The check is in the update, so two
 * people can't both take the last one. Keep it in step with evaluateInviteValidity.
 */
async function claimUse(tx: Tx, token: string): Promise<boolean> {
  const now = new Date();
  const claimed = await ifMigrated(tx, (t) =>
    t
      .update(onboardingInvites)
      .set({ useCount: sql`${onboardingInvites.useCount} + 1`, lastUsedAt: now })
      .where(
        and(
          eq(onboardingInvites.token, token),
          isNull(onboardingInvites.revokedAt),
          or(isNull(onboardingInvites.expiresAt), gt(onboardingInvites.expiresAt, now)),
          or(
            isNull(onboardingInvites.maxUses),
            lt(onboardingInvites.maxUses, 0),
            lt(onboardingInvites.useCount, onboardingInvites.maxUses),
          ),
        ),
      )
      .returning({ token: onboardingInvites.token }),
  );
  return !claimed || claimed.length > 0;
}

/**
 * Applies the whole invite or none of it. Someone who has used it before can carry on with it
 * once it's used up or expired, but not once it's revoked.
 */
export async function applyInviteContextToUser(input: {
  inviteToken: string;
  userId: string;
  userEmail: string;
  onboardingStep: string;
  sessionId?: string | null;
  /** The page says it showed `whoWillRead` before they pressed the button. An older page doesn't, and can't. */
  toldWhoReads?: boolean;
}) {
  const db = getDb();
  if (!db) throw new Error("Database is not configured");

  const invite = await findInvite(db, input.inviteToken);
  const validity = evaluateInviteValidity(invite);
  if (!invite || validity === "revoked") {
    return { applied: false as const, validity };
  }
  if (!isFor(invite, input.userEmail)) {
    if (validity !== "valid") return { applied: false as const, validity };
    const joinedBefore = await hasUsedInvite(invite.token, input.userId);
    return {
      applied: false as const,
      validity: "other_address" as const,
      message: joinedBefore ? undefined : OTHER_ADDRESS,
    };
  }

  try {
    await db.transaction(async (tx) => {
      // When the same person arrives twice at once, the second waits here for the first.
      const redeemed = await ifMigrated(tx, (t) =>
        t
          .insert(inviteRedemptions)
          .values({
            inviteToken: input.inviteToken,
            redeemerUserId: input.userId,
            redeemerEmail: input.userEmail,
            // The reviewers' list goes by this, so only `toldWhoReads` may set it.
            sessionId: isAgentFellowshipInvite(invite)
              ? (input.toldWhoReads ? TOLD_WHO_READS : null)
              : (input.sessionId ?? null),
          })
          .onConflictDoNothing()
          .returning({ id: inviteRedemptions.id }),
      );
      const firstUse = !redeemed || redeemed.length > 0;
      if (firstUse && !(await claimUse(tx, input.inviteToken))) tx.rollback();

      // A closed invite lets someone finish, but doesn't let them back in to what they've left.
      if (firstUse || validity === "valid") {
        if (invite.organizationId) {
          await tx
            .insert(organizationMembers)
            .values({
              organizationId: invite.organizationId,
              userId: input.userId,
              role: "member",
            })
            .onConflictDoNothing();
        }
        if (invite.creatorUserId && invite.creatorUserId !== input.userId) {
          await tx
            .insert(userEdges)
            .values({
              sourceUserId: invite.creatorUserId,
              targetUserId: input.userId,
              kind: "invite",
              label: invite.inviterRelationshipLabel ?? null,
            })
            .onConflictDoNothing();
        }
      }

      await tx
        .insert(onboardingContexts)
        .values({
          userId: input.userId,
          persona: "invite_link",
          inviteToken: invite.token,
          inviteEmail: invite.email ?? null,
          onboardingStep: input.onboardingStep,
          summary:
            invite.inviterContextSummary ??
            invite.description ??
            "Invite-based onboarding context applied.",
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: onboardingContexts.userId,
          set: {
            persona: "invite_link",
            inviteToken: invite.token,
            inviteEmail: invite.email ?? null,
            onboardingStep: input.onboardingStep,
            summary:
              invite.inviterContextSummary ??
              invite.description ??
              "Invite-based onboarding context applied.",
            updatedAt: new Date(),
          },
        });
    });
  } catch (e) {
    if (!(e instanceof TransactionRollbackError)) throw e;
    // It may have closed since we read it, so look again to say why.
    const closed = evaluateInviteValidity(await findInvite(db, input.inviteToken));
    return { applied: false as const, validity: closed };
  }

  return { applied: true as const, validity: "valid" as const };
}
