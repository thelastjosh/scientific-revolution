import type { Task } from "@shared/network-feed";

/**
 * What a task's owner reads when an email reply came that we couldn't match to the person we wrote to.
 *
 * We can't vouch for anything in such a reply, so this says only that one came, and when. Anyone who has
 * the task's reply address can send many, so they share one note.
 */
export function unconfirmedReplyText(history: Task["history"]): string | null {
  const times = history
    .filter((h) => h.kind === "email_reply_unconfirmed")
    .map((h) => new Date(String(h.at)))
    .sort((a, b) => a.getTime() - b.getTime());
  const latest = times.at(-1);
  if (!latest) return null;
  const when = Number.isNaN(latest.getTime())
    ? ""
    : ` on ${latest.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}`;
  const came =
    times.length === 1
      ? `An email reply to this task came${when}, but we couldn't confirm who sent it, so we set it aside.`
      : `More than one email reply to this task came that we couldn't confirm, so we set them aside.${when && ` The latest came${when}.`}`;
  return `${came} If you're in touch with the person this task went to, ask them if they wrote. If they did, they can reply again from the address our email went to, or tell you directly.`;
}
