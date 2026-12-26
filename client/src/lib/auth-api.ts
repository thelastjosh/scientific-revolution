import { humanCheckedFetch } from "./human-check";
import { isObject, reached, whatWentWrong } from "./form-errors";
import type { User } from "@shared/schema";

export type PublicUser = Omit<User, "passwordHash">;

/** `inviteNotice` says why the invite someone came with wasn't added to their account. */
type SignedIn = { user: PublicUser; inviteNotice?: string };

/** Signing in answers 401 for a wrong password, so here its own words are the ones to show. */
async function failure(res: Response, otherwise: string): Promise<Error> {
  return new Error(whatWentWrong(res.status, await res.json().catch(() => null), otherwise));
}

async function userFrom(res: Response, otherwise: string): Promise<SignedIn> {
  if (!res.ok) throw await failure(res, otherwise);
  const data: unknown = await res.json().catch(() => null);
  // Something else can answer too, such as a Wi-Fi sign-in page.
  if (!isObject(data) || !isObject(data.user) || typeof data.user.id !== "string") throw new Error(otherwise);
  return data as SignedIn;
}

export async function fetchMe(): Promise<PublicUser | null> {
  const res = await reached(fetch("/api/auth/me", { credentials: "include" }));
  if (res.status === 401) return null;
  return (await userFrom(res, "We couldn't check who is signed in. Please try again in a moment.")).user;
}

/** Whether the person who is signed in came in through this invite before. */
export async function usedInvite(token: string): Promise<boolean> {
  const otherwise = "We couldn't check your invite. Please try again in a moment.";
  const res = await reached(
    fetch(`/api/invites/${encodeURIComponent(token)}/used`, { credentials: "include", cache: "no-store" }),
  );
  if (!res.ok) throw await failure(res, otherwise);
  const data: unknown = await res.json().catch(() => null);
  if (!isObject(data) || typeof data.used !== "boolean") throw new Error(otherwise);
  return data.used;
}

export async function login(
  email: string,
  password: string,
  inviteToken?: string | null,
  toldWhoReads?: boolean,
): Promise<SignedIn> {
  const res = await reached(
    fetch("/api/auth/login", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, inviteToken: inviteToken ?? null, toldWhoReads }),
    }),
  );
  return userFrom(res, "We couldn't sign you in. Please try again in a moment.");
}

export async function register(payload: {
  email: string;
  firstName: string;
  lastName: string;
  password: string;
  inviteToken?: string | null;
  /** The form showed the invite's `whoWillRead`. Never say so if it didn't: it puts them on the reviewers' list. */
  toldWhoReads?: boolean;
}): Promise<SignedIn> {
  const res = await reached(
    humanCheckedFetch("/api/auth/register", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  );
  return userFrom(res, "We couldn't create your account. Please try again in a moment.");
}

export async function logout(): Promise<void> {
  const res = await reached(
    fetch("/api/auth/logout", {
      method: "POST",
      credentials: "include",
    }),
  );
  if (!res.ok) throw await failure(res, "We couldn't sign you out. Please try again in a moment.");
}
