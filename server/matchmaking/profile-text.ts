/**
 * What someone says about themselves, for the matcher.
 *
 * That is profile.md, where a link or a CV from the interview goes. The bio is usually a copy of its first 6,000
 * characters from the last time they saved it on the dashboard, and then it adds nothing. It counts for people who
 * have no profile.md, and when it says something that profile.md doesn't.
 *
 * Only the matcher gets this. Fewer people can read profile.md than the bio, so don't show it or quote from it.
 */
export function aboutThemselves(user: {
  firstName: string;
  lastName: string;
  bio: string | null;
  profileMarkdown: string | null;
}): string | null {
  const profile = user.profileMarkdown?.trim() ?? "";
  // The copy can end in half an emoji, which the database keeps as this mark.
  const bio = (user.bio ?? "").replace(/\ufffd$/, "").trim();
  const copied = `\n${profile}`.includes(`\n${bio}`);
  const parts = [copied ? "" : bio, withoutOurLines(profile, `${user.firstName} ${user.lastName}`)];
  return parts.filter(Boolean).join("\n") || null;
}

/** The lines around what profile-additions.ts adds. Without this, every CV would fit a task about importing things. */
const ADDED_HEADING = /^## (?:Link-Derived Profile\nSource: .*|CV Import\nSource file: .*)$/gm;

/** Leaves out headings that we wrote, so that nobody is matched on our words, a web address or a name. */
function withoutOurLines(profile: string, name: string): string {
  const top = `# Profile: ${name}\n\n## Summary\n`;
  return (profile.startsWith(top) ? profile.slice(top.length) : profile).replace(ADDED_HEADING, "").trim();
}
