/**
 * What someone says about themselves, for the matcher, in two parts: their own words, and what we added from links and
 * CVs they shared. The matcher counts additions a little less. The text from the interview counts as their own words:
 * they read it, could change it, and said yes to it.
 *
 * It comes from profile.md. The bio is usually a copy of its first 6,000 characters from the last time they saved it
 * on the dashboard, and then it adds nothing. It counts for people who have no profile.md, and when it says something
 * that profile.md doesn't.
 *
 * Only the matcher gets this. Fewer people can read profile.md than the bio, so don't show it or quote from it.
 */
type AboutThemselves = { bio: string | null; additions: string | null };

export function aboutThemselves(user: {
  firstName: string;
  lastName: string;
  bio: string | null;
  profileMarkdown: string | null;
}): AboutThemselves {
  const profile = user.profileMarkdown?.trim() ?? "";
  // The copy can end in half an emoji, which the database keeps as this mark.
  const bio = (user.bio ?? "").replace(/\ufffd$/, "").trim();
  // The text from the interview goes below the bio too, where the profile can have a CV in between.
  const copied = bio.split(FROM_THE_INTERVIEW).every((part) => `\n${profile}`.includes(`\n${part.trim()}`));
  const own: string[] = [];
  const added: string[] = [];
  for (const text of copied ? [profile] : [bio, profile]) sortLines(text, `${user.firstName} ${user.lastName}`, own, added);
  return { bio: own.join("\n").trim() || null, additions: added.join("\n").trim() || null };
}

/**
 * What profile-additions.ts writes above an addition, and "CV Summary", which sign-up used to write. People can edit
 * these lines, so any number of # will do.
 */
const ADDED_HEADING = /^#{0,6} ?(?:(Link-Derived Profile)|(From the Interview)|CV Import|CV Summary)$/i;
const FROM_THE_INTERVIEW = /^## From the Interview$/m;
const HEADING = /^#{1,6} /;
/** The dashboard's start for a profile without text of its own. */
const SUMMARY_HEADING = /^#{1,6} ?Summary$/i;
const PLACEHOLDER = "Add your profile summary here.";

/**
 * An addition goes from its heading to the next one. Our own lines are left out, one by one, so that nobody is matched
 * on our words, a web address, a file's name or their name. Without that, every CV would fit a task about importing.
 */
function sortLines(text: string, name: string, own: string[], added: string[]): void {
  let inside: "link" | "cv" | null = null;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    const heading = ADDED_HEADING.exec(line);
    if (heading) {
      inside = heading[1] ? "link" : heading[2] ? null : "cv";
      continue;
    }
    if (HEADING.test(line)) inside = null;
    if (inside === "link" && /^Source: ?https?:\/\//i.test(line)) continue;
    if (inside === "cv" && /^Source file:/i.test(line)) continue;
    if (SUMMARY_HEADING.test(line) || line === PLACEHOLDER) continue;
    if (line.replace(/^#{1,6} ?/, "") === `Profile: ${name}`) continue;
    (inside ? added : own).push(raw);
  }
}
