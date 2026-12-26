export type Answer = "accept" | "decline";

const written = (at: Date) => at.toLocaleString(undefined, { dateStyle: "long", timeStyle: "short" });

/** How long an open offer can still be answered. */
export function openUntilText(expiresAt: string): string {
  return `You can answer until ${written(new Date(expiresAt))}.`;
}

function emailText(sent: boolean | undefined): string[] {
  const noNeedToWait =
    "If it isn't in your inbox or spam folder after a few minutes, you don't need to wait for it. The task is described below, so you can start from there. The link you used opens this page again.";
  if (sent) {
    return [
      "What happens next: we've sent you an email with the task in it. We send it only once, so if you had this task before, look for the one from then.",
      noNeedToWait,
    ];
  }
  if (sent === false) {
    return [
      "We meant to email you the task, but the email didn't go out. Your yes still counts, and you don't need to wait for an email.",
      "The task is described below, so you can start from there. Keep the link you used: it opens this page again.",
    ];
  }
  return [
    "What happens next: you may get an email from us with the task in it. It goes out as soon as you say yes, but we can't always send one.",
    noNeedToWait,
  ];
}

/**
 * What someone reads once their offer is no longer open, one paragraph each.
 *
 * After a yes we send one email with the task. `taskEmailSent` says whether it went out, and is missing when the
 * server can't tell, so those words must be true either way. "Went out" means that the mail service took it, not
 * that it arrived, and it can be from an earlier yes to the same task. We don't message the person who posted the
 * task. Their dashboard says that someone said yes and when, but not who.
 */
export function closedText(status: string, expiresAt: string, taskEmailSent?: boolean): string[] {
  switch (status) {
    case "accepted":
      return [
        "You said yes to this task. Thank you!",
        ...emailText(taskEmailSent),
        "We don't send a message to the person who posted the task. If you know who that is, it helps to tell them you said yes.",
      ];
    case "released":
      return [
        "You said yes to this task, and thank you for that. It has moved on since, so it isn't with you any more.",
        "If we sent you an email with the task, we can't pass on replies to it now. If you know who posted the task, you can talk to them directly. You don't need to do anything else.",
      ];
    case "declined":
      return ["You said no to this task, and that's fine. Thank you for thinking about it. You don't need to do anything else."];
    case "expired": {
      const end = new Date(expiresAt);
      const when = end.getTime() < Date.now() ? ` on ${written(end)}` : "";
      return [`This offer ran out${when}, so it can't be answered any more. You don't need to do anything.`];
    }
    default:
      return ["This offer is closed. You don't need to do anything."];
  }
}

export const LINK_NOT_FOUND =
  "We can't find an offer for this link. Part of the link may be missing, so please try opening it from your email again.";

/** What someone reads when the offer didn't load. `status` is missing when we got no answer at all. */
export function loadErrorText(status?: number): string {
  if (status === undefined) {
    return "We couldn't reach Sourceful. Please check your connection, then open this page again.";
  }
  if (status === 404) return LINK_NOT_FOUND;
  return "Something went wrong on our side, so we can't show this offer right now. Please try again in a few minutes.";
}

/** What someone reads when their answer didn't go through, or may not have. */
export function answerErrorText(status?: number, message?: string): string {
  if (status === undefined) {
    return "We couldn't reach Sourceful, so your answer may not have come in. Please check your connection, then open this page again to see.";
  }
  if (status === 404) return LINK_NOT_FOUND;
  if (status === 400) return "This offer had already been answered, so nothing has changed.";
  // The server words these two for the person reading: the task has moved on, or the offer ran out.
  if ((status === 409 || status === 410) && message) return message;
  return "Something went wrong on our side, so your answer may not have come in. Please open this page again in a few minutes to see.";
}
