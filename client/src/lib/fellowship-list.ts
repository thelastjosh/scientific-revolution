/**
 * What the fellowship reviewers' list does with people's texts, names and dates. No React in here, so plain node
 * tests can go through it.
 */
import type { FellowshipPerson } from "@shared/fellowship-pilot";

/** Shorter than this, it can be chance that one text ends the way the other starts. */
const REAL_OVERLAP = 20;

/** Whether `part` is in `text` as whole lines. With `cut`, its last line may stop anywhere. */
const hasLines = (text: string, part: string, cut = false) => `\n${text}\n`.includes(`\n${part}${cut ? "" : "\n"}`);

/**
 * Two texts as one when they really overlap, by whole lines, with nothing left out. Null when they don't, or when
 * we can't be sure. `cut` says that `text` was cut short, so its last line may stop anywhere.
 */
function joined(text: string, more: string, cut: boolean): string | null {
  if (hasLines(text, more)) return text;
  if (hasLines(more, text, cut)) return more;
  // The end of one can be the start of the other: a CV under its heading, cut short, and then the whole CV.
  for (let at = 0; text.length - at >= REAL_OVERLAP; ) {
    const end = text.slice(at);
    if (`${more}\n`.startsWith(cut ? end : `${end}\n`)) return text.slice(0, at) + more;
    const lineBreak = text.indexOf("\n", at);
    if (lineBreak < 0) break;
    at = lineBreak + 1;
  }
  return null;
}

/** Without the spaces that lines end with, which nobody sees and which would hide that two lines are the same. */
const tidy = (text: string | null | undefined) => (text ?? "").split("\n").map((line) => line.trimEnd()).join("\n").trim();

/**
 * Someone's bio and the start of their profile.md, without saying anything twice. The bio is nearly always a copy
 * of a part of profile.md: see the dashboard's save, and client/src/features/onboarding/profile-additions.ts. So
 * this gives one text, or two when they differ, or none.
 */
export function profileTexts(bio: string | null | undefined, profileStart: string | null | undefined): string[] {
  const about = tidy(bio);
  const start = tidy(profileStart);
  if (!about || !start) return [about || start].filter(Boolean);

  // The server puts "…" where it cut profile.md short, after 600 characters. A short text ends in one of its own.
  const cut = start.length > 500 && start.endsWith("…");
  const kept = cut ? start.slice(0, -1).trimEnd() : start;
  const withCut = (text: string) => (cut && text.endsWith(kept) ? `${text}…` : text);

  const whole = joined(kept, about, cut);
  if (whole !== null) return [withCut(whole)];

  // The text from the interview goes below the bio too, where profile.md can have a CV in between.
  const interviewAt = about.search(/^## From the Interview$/m);
  if (interviewAt > 0) {
    const before = joined(kept, about.slice(0, interviewAt).trim(), cut);
    const interview = about.slice(interviewAt);
    if (before !== null) {
      return [joined(before, interview, cut && before.endsWith(kept)) ?? `${withCut(before)}\n\n${interview}`];
    }
  }
  return [about, start];
}

const FOLDED_LINES = 8;
const FOLDED_LENGTH = 500;

/** The start of a long text. A text that would only lose a little stays whole. */
export function folded(text: string): string {
  let start = text.split("\n").slice(0, FOLDED_LINES).join("\n");
  if (start.length > FOLDED_LENGTH) {
    start = start.slice(0, FOLDED_LENGTH);
    // Between two words, unless it's one very long word or a language without spaces.
    const space = start.search(/\s\S*$/);
    if (space > FOLDED_LENGTH - 100) start = start.slice(0, space);
    // Not in the middle of an emoji.
    start = start.replace(/[\uD800-\uDBFF]$/, "");
  }
  const rest = text.slice(start.length);
  return rest.length < 150 && rest.split("\n").length <= 4 ? text : `${start.trimEnd()} …`;
}

/** So that "jose" finds José. Not a literal, because the type check allows no "u" there. */
const ACCENTS = new RegExp("\\p{M}", "gu");
/** These have no accent to take off. */
const LETTERS: Record<string, string> = { ł: "l", ø: "o", đ: "d", ð: "d", ı: "i", ß: "ss", æ: "ae", œ: "oe" };
const plain = (text: string) =>
  text.normalize("NFKD").replace(ACCENTS, "").toLowerCase().replace(/[łøđðıßæœ]/g, (letter) => LETTERS[letter]!);

/** People whose name or email address has all of these words, in any order. */
export function findPeople(people: FellowshipPerson[], search: string): FellowshipPerson[] {
  const words = plain(search).split(/\s+/).filter(Boolean);
  if (!words.length) return people;
  return people.filter((p) => {
    const text = plain(`${p.name} ${p.email}`);
    return words.every((word) => text.includes(word));
  });
}

/** The day someone joined, where the reader is. */
export function joinedDay(joinedAt: string): string {
  return new Date(joinedAt).toLocaleDateString(undefined, { dateStyle: "medium" });
}
