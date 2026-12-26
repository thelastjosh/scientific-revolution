import { humanCheckedFetch } from "./human-check";
import type { User } from "@shared/schema";

export type PublicUser = Omit<User, "passwordHash">;

/** `inviteNotice` says why the invite someone came with wasn't added to their account. */
type SignedIn = { user: PublicUser; inviteNotice?: string };

async function jsonMessage(res: Response): Promise<string> {
  try {
    const data: unknown = await res.json();
    if (data && typeof data === "object" && "message" in data) {
      const m = (data as { message: unknown }).message;
      if (typeof m === "string") return m;
      if (m && typeof m === "object") return "Invalid input";
    }
  } catch {
    /* ignore */
  }
  return res.statusText || "Request failed";
}

export async function fetchMe(): Promise<PublicUser | null> {
  const res = await fetch("/api/auth/me", { credentials: "include" });
  if (res.status === 401) return null;
  if (!res.ok) throw new Error(await jsonMessage(res));
  const data = (await res.json()) as { user: PublicUser };
  return data.user;
}

export async function login(
  email: string,
  password: string,
  inviteToken?: string | null,
): Promise<SignedIn> {
  const res = await fetch("/api/auth/login", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, inviteToken: inviteToken ?? null }),
  });
  if (!res.ok) throw new Error(await jsonMessage(res));
  return (await res.json()) as SignedIn;
}

export async function register(payload: {
  email: string;
  firstName: string;
  lastName: string;
  password: string;
  inviteToken?: string | null;
}): Promise<SignedIn> {
  const res = await humanCheckedFetch("/api/auth/register", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await jsonMessage(res));
  return (await res.json()) as SignedIn;
}

export async function logout(): Promise<void> {
  const res = await fetch("/api/auth/logout", {
    method: "POST",
    credentials: "include",
  });
  if (!res.ok) throw new Error(await jsonMessage(res));
}
