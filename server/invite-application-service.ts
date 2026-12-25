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
}) {
  const db = getDb();
  if (!db) throw new Error("Database is not configured");

  const invite = await findInvite(db, input.inviteToken);
  const validity = evaluateInviteValidity(invite);
  if (!invite || validity === "revoked") {
    return { applied: false as const, validity, invite: null };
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
            sessionId: input.sessionId ?? null,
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
    return { applied: false as const, validity: closed, invite: null };
  }

  return { applied: true as const, validity: "valid" as const, invite };
}
