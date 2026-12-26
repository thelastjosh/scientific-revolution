import { isObject, reached } from "./form-errors";

/** Whether the fellowship's reviewers see the person who is signed in, with whose account the answer is about. */
export async function fellowshipStanding(): Promise<{ id: string; onList: boolean } | null> {
  const r = await reached(fetch("/api/fellowship/pilot", { credentials: "include", cache: "no-store" }));
  const data: unknown = await r.json().catch(() => null);
  const you = r.ok && isObject(data) && isObject(data.you) ? data.you : null;
  return you && typeof you.id === "string" && typeof you.onList === "boolean"
    ? { id: you.id, onList: you.onList }
    : null;
}
