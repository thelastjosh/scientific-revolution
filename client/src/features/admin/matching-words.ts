import type { MatchmakingRunRow } from "@/lib/matchmaking-admin-api";

/** A share from the server, such as 0.33. Not for when there is none: say that nothing has happened yet. */
export function percent(share: number): string {
  return `${Math.round(share * 100)}%`;
}

/** "The best score was 0.12 and we ask from 0.12" would look like a mistake. */
function justUnder(score: string, limit: string): string {
  return Number(score) === Number(limit) ? `just under ${score}` : score;
}

/**
 * What the matcher's note on a run means, with its numbers. The notes come from server/matchmaking/modules/. One
 * that we don't know is shown as it was written, because admins are the ones who can look into it.
 * The matcher only compares the people that run could still ask, so each sentence has to say so: someone who turned
 * the task down may fit better.
 */
export function runInWords({ decision, reasons }: Pick<MatchmakingRunRow, "decision" | "reasons">): string {
  const [first = "", second = ""] = reasons;

  if (decision === "propose") {
    const name = /^Selected (.+)$/.exec(first)?.[1];
    const numbers = /^Score (\S+) \(margin (\S+)\)$/.exec(second);
    if (!name) return first || "No reason was saved.";
    const fits = `${name} fits best of the people we could ask.`;
    return numbers ? `${fits} The score is ${numbers[1]}, which is ${numbers[2]} ahead of anyone else we could ask.` : fits;
  }

  const low = /^Top score (\S+) below threshold (\S+)$/.exec(first);
  if (low) {
    const [, best, limit] = low as unknown as [string, string, string];
    return `Nobody we could ask fits well enough. The best score was ${justUnder(best, limit)}, and we ask someone from ${limit}.`;
  }
  const close = /^Margin (\S+) below threshold (\S+)$/.exec(first);
  if (close) {
    const [, margin, limit] = close as unknown as [string, string, string];
    const best = /^Best candidate score: (\S+)$/.exec(second)?.[1];
    return `More than one person we could ask fits about equally well. The best score${best ? `, ${best},` : ""} was ${justUnder(margin, limit)} ahead of the next, and we ask someone from ${limit} ahead.`;
  }
  if (/^No eligible candidates\b/.test(first)) {
    return "There was nobody left to ask. Whoever posted the task doesn't count, nor does anyone who turned it down or had it before.";
  }
  return first || "No reason was saved.";
}
