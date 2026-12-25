import type { User } from "@shared/schema";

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
  return isAdminUser(user) || reviewerEmails().has(normalizeEmail(user.email));
}
