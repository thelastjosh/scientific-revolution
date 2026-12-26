import type { Task } from "@shared/network-feed";
import { EMAIL_NEEDS_ORGANIZATION, unsentEmail } from "@shared/task-email";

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
 * When a volunteer last said yes. That is about one offer, so what we say of it needs its date: the task may
 * have gone back to draft, been offered again or been finished since. We never say who.
 */
function lastYes(history: Task["history"]): Date | null {
  const yes = history.findLast((h) => h.kind === "match_accepted");
  return yes ? new Date(String(yes.at)) : null;
}

/** What a new match means for the person who said yes, or that it happened. */
function afterYes(history: Task["history"]): string {
  const since = history.slice(history.findLastIndex((h) => h.kind === "match_accepted") + 1);
  return since.some((h) => h.kind === "match_released")
    ? "Since then you asked for a new match, so it isn't theirs any more."
    : "If you put the task back to draft for a small edit, set the status to open and save, and it stays theirs. If you submit it for matching instead, we look for someone else, and it's no longer theirs.";
}

/** Whether the volunteer who last said yes still has the task, as far as the history says. */
function yesHolds(history: Task["history"]): boolean {
  return history.findLast((h) => h.kind === "match_accepted" || h.kind === "match_released")?.kind === "match_accepted";
}

/**
 * That the task's email surely didn't go out, when, and what the owner can do. Never to whom or why: how they and
 * the volunteer reach each other isn't settled yet.
 */
function unsentText(history: Task["history"]): string | null {
  const unsent = unsentEmail(history);
  if (!unsent) return null;
  const failed = `Our email with this task didn't go out${onDate(new Date(String(unsent.at)))}.`;
  if (unsent.kind === EMAIL_NEEDS_ORGANIZATION) {
    return `${failed} We only write to a notify email when the task has an organization. Once you've chosen one you belong to, set the status to draft and save, then to open and save, and we'll try again. Finding a volunteer works without an organization: set the status to draft and save, then submit the task for matching.`;
  }
  const stillThere = yesHolds(history) ? " The person who said yes can still read the task on the page where they answered." : "";
  return `${failed}${stillThere} To try again, set the status to draft and save, then to open and save. If it fails again, ask an admin.`;
}

/**
 * What a task's owner reads when the task's email didn't go out, once someone has said yes, or when an email reply
 * came that we filed with the task. The page shows this as one note. The email comes first, because the owner can
 * do something about it.
 */
export function confirmedReplyText(history: Task["history"]): string | null {
  return [unsentText(history), yesAndReplyText(history)].filter(Boolean).join(" ") || null;
}

/**
 * A yes and the replies we filed, in the order they came.
 *
 * Only the volunteer's own reply has a name. One without may be from the task's notify address, so after a yes
 * we say that it may not be the volunteer's.
 */
function yesAndReplyText(history: Task["history"]): string | null {
  const yes = lastYes(history);
  if (!yes) return filedReplyText(history);
  const said = `Someone we offered this task to said yes${onDate(yes)}.`;
  const lastReply = emailReplies(history).filter((r) => r.confirmed).at(-1);
  const unnamed = `${said} This page doesn't show who it was. ${afterYes(history)}`;
  if (!lastReply) return unnamed;
  if (yes > lastReply.at) return `${filedReplyText(history)} ${unnamed}`;
  if (lastReply.name) return `${said} ${afterYes(history)} ${filedReplyText(history)}`;
  return `${unnamed} ${filedReplyText(history, "may not be from the person who said yes")}`;
}

/**
 * That an email reply came, when, and from whom if we hold their name. Replies share one note, about the latest.
 *
 * Replies from before we checked who sent them are in the history too, without a name, so without one we
 * only say that a reply came, and add the caveat we're given, if any.
 */
function filedReplyText(history: Task["history"], caveat = ""): string | null {
  const replies = emailReplies(history).filter((r) => r.confirmed);
  const latest = replies.at(-1);
  if (!latest) return null;
  const { name } = latest;
  const when = onDate(latest.at);
  const latestCame = when && ` The latest came${when}${name && `, from ${name}`}${caveat && `, and ${caveat}`}.`;
  const came =
    replies.length > 1
      ? `More than one email reply to this task came.${latestCame || (caveat && ` The latest ${caveat}.`)}`
      : name
        ? `${name} replied to this task by email${when}.`
        : `An email reply to this task came${when}.${caveat && ` It ${caveat}.`}`;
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
      ? `An email reply to this task came${when}, but we couldn't confirm that it came from the person who had the task then, so we set it aside.`
      : `More than one email reply to this task came that we couldn't confirm came from the person who had the task then, so we set them aside.${when && ` The latest came${when}.`}`;
  return `${came} If you're in touch with the person who has the task now, ask them if they wrote. If they did, they can reply again from the address our email went to, or tell you directly.`;
}

/**
 * The short line in the task list: whichever came last, a reply or a yes, and whether the task's email didn't go
 * out. While that holds, a yes needs no date of its own, because nobody was asked since.
 */
export function replyLine(history: Task["history"]): string | null {
  const news = latestNews(history);
  const unsent = unsentEmail(history);
  if (!unsent) return news;
  const when = onDate(new Date(String(unsent.at)));
  const failed = yesHolds(history)
    ? `Someone said yes, but our email with the task didn't go out${when}`
    : `Our email with this task didn't go out${when}`;
  return news?.startsWith("A reply came") ? `${news}. ${failed}` : failed;
}

/** The yes has its date here too, or an old one would look like the answer to a newer offer. */
function latestNews(history: Task["history"]): string | null {
  const yes = lastYes(history);
  const lastReply = emailReplies(history).at(-1);
  if (yes && (!lastReply || yes > lastReply.at)) {
    const day = Number.isNaN(yes.getTime()) ? "" : ` on ${yes.toLocaleDateString(undefined, { dateStyle: "medium" })}`;
    return `Someone said yes${day}`;
  }
  if (unconfirmedReplyText(history)) return "A reply came that we couldn't confirm";
  return filedReplyText(history) ? "A reply came" : null;
}
