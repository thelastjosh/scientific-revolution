export const ROLES = ["member", "reviewer", "admin"] as const;
export type Role = (typeof ROLES)[number];

export type PersonWithRole = {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  role: Role;
  /** Access through the address lists in the settings, which a role change doesn't take away. */
  listedAs: "admin" | "reviewer" | null;
  isYou: boolean;
};

export async function answer<T>(r: Response): Promise<T> {
  const data = (await r.json().catch(() => null)) as (T & { message?: unknown }) | null;
  if (!r.ok || !data) {
    throw new Error(
      typeof data?.message === "string" ? data.message : "Something went wrong on our side. Please try again.",
    );
  }
  return data;
}

export async function fetchRoles(): Promise<PersonWithRole[]> {
  const r = await fetch("/api/admin/roles", { credentials: "include" });
  return (await answer<{ people: PersonWithRole[] }>(r)).people;
}

export async function putRole(userId: string, change: { from: Role; role: Role }): Promise<Role> {
  const r = await fetch(`/api/admin/members/${encodeURIComponent(userId)}/role`, {
    method: "PUT",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(change),
  }).catch(() => {
    throw new Error("We couldn't reach Sourceful. Please check your connection and try again.");
  });
  return (await answer<{ role: Role }>(r)).role;
}
