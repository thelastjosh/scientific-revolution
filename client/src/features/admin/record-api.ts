import { answer } from "./roles-api";

export type RecordEntry = {
  id: string;
  at: string;
  /** Null when the account is gone. */
  who: string | null;
  what: string;
  /** It was recorded and then didn't happen. */
  failed: boolean;
};

export type RecordPage = { entries: RecordEntry[]; older: string | null };

/** The newest entries, or the ones older than the entry with the ID `before`. */
export async function fetchRecord(before: string | null): Promise<RecordPage> {
  const r = await fetch(`/api/admin/record${before ? `?before=${encodeURIComponent(before)}` : ""}`, {
    credentials: "include",
  }).catch(() => {
    throw new Error("We couldn't reach Sourceful. Please check your connection and try again.");
  });
  return answer<RecordPage>(r);
}
