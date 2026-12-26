import type { Task } from "@shared/network-feed";

/** The email replies to a task, oldest first. */
function emailReplies(history: Task["history"]) {
  return history
    .filter((h) => h.kind === "email_reply_received" || h.kind === "email_reply_unconfirmed")
    .map((h) => ({
      confirmed: h.kind === "email_reply_received",
      at: new Date(String(h.at)),
      name: typeof h.name === "string" ? h.name : "",
    }))
    .sort((a, b) => a.at.getTime() - b.at.getTime());
}

function onDate(at: Date): string {
  return Number.isNaN(at.getTime())
    ? ""
    : ` on ${at.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}`;
}

/**
 * That a volunteer said yes, and when. It is about that one offer, so it stays true if the task goes back to
 * draft, is offered again or is finished. It never says who.
 */
function yesText(history: Task["history"]): string | null {
  const yes = history.findLast((h) => h.kind === "match_accepted");
  return yes ? `Someone we offered this task to said yes${onDate(new Date(String(yes.at)))}.` : null;
}

/**
 * What a task's owner reads once someone has said yes, or an email reply came that we filed with the task.
 * The page shows this as one note, so with both, the yes comes first.
 */
export function confirmedReplyText(history: Task["history"]): string | null {
  const yes = yesText(history);
  const reply = filedReplyText(history);
  if (yes && !reply) return `${yes} This page doesn't show who it was.`;
  return [yes, reply].filter(Boolean).join(" ") || null;
}

/**
 * That an email reply came, when, and from whom if we hold their name. Replies share one note, about the latest.
 *
 * Replies from before we checked who sent them are in the history too, without a name, so without one we
 * only say that a reply came.
 */
function filedReplyText(history: Task["history"]): string | null {
  const replies = emailReplies(history).filter((r) => r.confirmed);
  const latest = replies.at(-1);
  if (!latest) return null;
  const { name } = latest;
  const when = onDate(latest.at);
  const came =
    replies.length > 1
      ? `More than one email reply to this task came.${when && ` The latest came${when}${name && `, from ${name}`}.`}`
      : name
        ? `${name} replied to this task by email${when}.`
        : `An email reply to this task came${when}.`;
  return `${came} The words aren't shown on this page. If you're in touch with the person who wrote, you can ask them.`;
}

/**
 * What a task's owner reads when an email reply came that we couldn't match to the person we wrote to.
 *
 * We can't vouch for anything in such a reply, so this says only that one came, and when. Anyone who has
 * the task's reply address can send many, so they share one note. Once a confirmed reply comes, the note
 * has done its job, and only later ones bring it back.
 */
export function unconfirmedReplyText(history: Task["history"]): string | null {
  const replies = emailReplies(history);
  const since = replies.slice(replies.findLastIndex((r) => r.confirmed) + 1);
  const latest = since.at(-1);
  if (!latest) return null;
  const when = onDate(latest.at);
  const came =
    since.length === 1
      ? `An email reply to this task came${when}, but we couldn't confirm who sent it, so we set it aside.`
      : `More than one email reply to this task came that we couldn't confirm, so we set them aside.${when && ` The latest came${when}.`}`;
  return `${came} If you're in touch with the person this task went to, ask them if they wrote. If they did, they can reply again from the address our email went to, or tell you directly.`;
}

/** The short line in the task list: about the reply that came last, or else that someone said yes. */
export function replyLine(history: Task["history"]): string | null {
  if (unconfirmedReplyText(history)) return "A reply came that we couldn't confirm";
  if (filedReplyText(history)) return "A reply came";
  return yesText(history) ? "Someone said yes" : null;
}
