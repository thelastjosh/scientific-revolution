import type { TaskMatchmakingStatus } from "@shared/matchmaking";

/**
 * What a task's owner reads while the task waits for a match.
 *
 * The matcher's own reasons (server/matchmaking/modules/) hold scores and limits, which admins need
 * and owners can't act on. So we never show one here: a reason we don't know gets the general words.
 */
const GENERAL =
  "Waiting for a match. We haven't found the right person yet. To help us look, describe the skills it needs, save the task, and submit it again.";

const WAITING_TEXT: [reason: RegExp, text: string][] = [
  [
    /^Top score\b/,
    "Waiting for a match. Nobody we know is a good fit yet. To help us look, describe the skills it needs, save the task, and submit it again.",
  ],
  [
    /^Margin\b/,
    "Waiting for a match. More than one person fits about equally well, so we haven't picked one. To help us choose, say more about what the task needs, save it, and submit it again.",
  ],
  [
    /^No eligible candidates\b/,
    "Waiting for a match. There's nobody new to ask right now. You can submit it again later, when more people have joined.",
  ],
];

export function waitingText(reason: string | undefined, lastOffer: TaskMatchmakingStatus["lastOffer"]): string {
  const text = WAITING_TEXT.find(([known]) => reason && known.test(reason))?.[1] ?? GENERAL;
  // The person who said no did fit.
  return lastOffer === "declined" ? text.replace("Nobody we know", "Nobody else we know") : text;
}
