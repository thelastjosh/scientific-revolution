/** In a task's history: its email surely didn't go out to whoever has the task. */
export const EMAIL_NOT_SENT = "handoff_email_not_sent";
/** The same, because we only write to a notify address when there is an organization. */
export const EMAIL_NEEDS_ORGANIZATION = "handoff_email_needs_organization";
/** An earlier note like that no longer counts: we're trying again, can't tell any more, or have nobody to write to. */
export const EMAIL_UNSURE = "handoff_email_unsure";

export type UnsentKind = typeof EMAIL_NOT_SENT | typeof EMAIL_NEEDS_ORGANIZATION;

/**
 * The note that the task's email didn't go out, while it holds: until one does, until the task passes to someone
 * else, or until we can't be sure any more.
 */
export function unsentEmail(history: readonly Record<string, unknown>[]): { kind: UnsentKind; at: unknown } | undefined {
  const kinds: unknown[] = [
    EMAIL_NOT_SENT, EMAIL_NEEDS_ORGANIZATION, EMAIL_UNSURE, "handoff_email_sent", "match_accepted", "match_released",
  ];
  const last = history.findLast((h) => kinds.includes(h?.kind));
  return last?.kind === EMAIL_NOT_SENT || last?.kind === EMAIL_NEEDS_ORGANIZATION
    ? { kind: last.kind, at: last.at }
    : undefined;
}
