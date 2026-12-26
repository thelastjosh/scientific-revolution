import { and, eq } from "drizzle-orm";
import {
  inviteRedemptions,
  onboardingInvites,
  onboardingContexts,
  organizationMembers,
} from "@shared/schema";
import { createUserEdge } from "./graph-service";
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

  const inviteRows = await db
    .select()
    .from(onboardingInvites)
    .where(eq(onboardingInvites.token, input.inviteToken))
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
        .where(eq(onboardingInvites.token, input.inviteToken))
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
  const invite = inviteRows[0] ?? null;
  const validity = evaluateInviteValidity(invite);
  if (!invite || validity !== "valid") {
    return { applied: false as const, validity };
  }
  if (!isFor(invite, input.userEmail)) {
    const joinedBefore = await hasUsedInvite(invite.token, input.userId);
    return {
      applied: false as const,
      validity: "other_address" as const,
      invite: null,
      message: joinedBefore ? undefined : OTHER_ADDRESS,
    };
  }

  let existingRedemption: Array<{ id: string }> = [];
  try {
    existingRedemption = await db
      .select({ id: inviteRedemptions.id })
      .from(inviteRedemptions)
      .where(
        and(
          eq(inviteRedemptions.inviteToken, input.inviteToken),
          eq(inviteRedemptions.redeemerUserId, input.userId),
        ),
      )
      .limit(1);
  } catch (e) {
    const err = e as { code?: string };
    if (err.code !== "42P01" && err.code !== "42703") throw e;
  }

  if (!existingRedemption[0]) {
    try {
      await db.insert(inviteRedemptions).values({
        inviteToken: input.inviteToken,
        redeemerUserId: input.userId,
        redeemerEmail: input.userEmail,
        // The reviewers' list goes by this, so only `toldWhoReads` may set it.
        sessionId: isAgentFellowshipInvite(invite)
          ? (input.toldWhoReads ? TOLD_WHO_READS : null)
          : (input.sessionId ?? null),
      });
    } catch (e) {
      const err = e as { code?: string };
      if (err.code !== "42P01" && err.code !== "42703" && err.code !== "23505") throw e;
    }
    try {
      await db
        .update(onboardingInvites)
        .set({
          useCount: invite.useCount + 1,
          lastUsedAt: new Date(),
        })
        .where(eq(onboardingInvites.token, input.inviteToken));
    } catch (e) {
      const err = e as { code?: string };
      if (err.code !== "42703") throw e;
    }
  }

  if (invite.organizationId) {
    const membership = await db
      .select()
      .from(organizationMembers)
      .where(
        and(
          eq(organizationMembers.organizationId, invite.organizationId),
          eq(organizationMembers.userId, input.userId),
        ),
      )
      .limit(1);
    if (!membership[0]) {
      await db.insert(organizationMembers).values({
        organizationId: invite.organizationId,
        userId: input.userId,
        role: "member",
      });
    }
  }

  if (invite.creatorUserId && invite.creatorUserId !== input.userId) {
    await createUserEdge(
      invite.creatorUserId,
      input.userId,
      "invite",
      invite.inviterRelationshipLabel ?? null,
    );
  }

  await db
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

  return { applied: true as const, validity: "valid" as const };
}

