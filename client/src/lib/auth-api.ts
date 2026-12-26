import { humanCheckedFetch } from "./human-check";
import { reached, whatWentWrong } from "./form-errors";
import type { User } from "@shared/schema";

export type PublicUser = Omit<User, "passwordHash">;

/** Signing in answers 401 for a wrong password, so here its own words are the ones to show. */
async function answer(res: Response, otherwise: string): Promise<unknown> {
  const data: unknown = await res.json().catch(() => null);
  // A Wi-Fi sign-in page answers too, with a page of its own.
  if (!res.ok || !data) throw new Error(whatWentWrong(res.status, data, otherwise));
  return data;
}

export async function fetchMe(): Promise<PublicUser | null> {
  const res = await reached(fetch("/api/auth/me", { credentials: "include" }));
  if (res.status === 401) return null;
  const data = (await answer(res, "We couldn't check who is signed in. Please try again in a moment.")) as { user: PublicUser };
  return data.user;
}

export async function login(
  email: string,
  password: string,
  inviteToken?: string | null,
): Promise<{ user: PublicUser }> {
  const res = await reached(
    fetch("/api/auth/login", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, inviteToken: inviteToken ?? null }),
    }),
  );
  return (await answer(res, "We couldn't sign you in. Please try again in a moment.")) as { user: PublicUser };
}

export async function register(payload: {
  email: string;
  firstName: string;
  lastName: string;
  password: string;
  inviteToken?: string | null;
}): Promise<{ user: PublicUser }> {
  const res = await reached(
    humanCheckedFetch("/api/auth/register", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  );
  return (await answer(res, "We couldn't create your account. Please try again in a moment.")) as { user: PublicUser };
}

export async function logout(): Promise<void> {
  const res = await reached(
    fetch("/api/auth/logout", {
      method: "POST",
      credentials: "include",
    }),
  );
  await answer(res, "We couldn't sign you out. Please try again in a moment.");
}
