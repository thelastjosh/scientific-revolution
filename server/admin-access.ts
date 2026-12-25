import type { NextFunction, Request, Response } from "express";
import type { User } from "@shared/schema";

export const USER_ROLES = ["member", "reviewer", "admin"] as const;
export type UserRole = (typeof USER_ROLES)[number];

const ADMIN_EMAIL_ALLOWLIST = new Set<string>(["joshua.z.tan@gmail.com"]);

/** Accounts from script/seed.ts. Their password is in this repository, so they only work locally. */
const SEEDED_ACCOUNT_EMAILS = new Set<string>([
  "demo@scientific-revolution.test",
  "alice@public-ai.test",
  "marcus@unicef.test",
]);

function normalizeEmail(email: string | null | undefined): string {
  return (email ?? "").trim().toLowerCase();
}

/**
 * Comma-separated addresses that may read the fellowship list. Set
 * this up with the person: they create their account, you check with them that
 * it's theirs, and then you add the address here.
 */
function reviewerEmails(): Set<string> {
  return new Set(
    (process.env.FELLOWSHIP_REVIEWER_EMAILS ?? "").split(",").map(normalizeEmail).filter(Boolean),
  );
}

/** True for a seeded account on a deployed site, where nobody may use it. */
export function isDisabledAccount(email: string | null | undefined): boolean {
  return process.env.NODE_ENV === "production" && SEEDED_ACCOUNT_EMAILS.has(normalizeEmail(email));
}

/** Addresses that carry extra access. New accounts can't be created with them. */
export function isReservedEmail(email: string | null | undefined): boolean {
  const e = normalizeEmail(email);
  return ADMIN_EMAIL_ALLOWLIST.has(e) || reviewerEmails().has(e);
}

export function isAdminUser(user: Pick<User, "role" | "email">): boolean {
  return user.role === "admin" || ADMIN_EMAIL_ALLOWLIST.has(normalizeEmail(user.email));
}

export function isFellowshipReviewer(user: Pick<User, "role" | "email">): boolean {
  return isAdminUser(user) || user.role === "reviewer" || reviewerEmails().has(normalizeEmail(user.email));
}

/** What an account's own role is. Anything that isn't a role we know opens nothing, so it counts as "member". */
export function roleOf(user: Pick<User, "role">): UserRole {
  return USER_ROLES.find((role) => role === user.role) ?? "member";
}

/** The access someone has through the address lists above. Changing their role doesn't take it away. */
export function listedAccess(user: Pick<User, "email">): "admin" | "reviewer" | null {
  const e = normalizeEmail(user.email);
  if (ADMIN_EMAIL_ALLOWLIST.has(e)) return "admin";
  return reviewerEmails().has(e) ? "reviewer" : null;
}

/** What `users.role` can open. Everyone else is a "member". Admins can do what reviewers can. */
const ROLES = {
  admin: { has: isAdminUser, refusal: "Admin role required" },
  reviewer: { has: isFellowshipReviewer, refusal: "Reviewer access required" },
};

/** Put this first on every route that is for admins or reviewers. */
export function requireRole(role: keyof typeof ROLES) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ message: "Sign in required" });
    } else if (!ROLES[role].has(req.user)) {
      res.status(403).json({ message: ROLES[role].refusal });
    } else {
      next();
    }
  };
}
