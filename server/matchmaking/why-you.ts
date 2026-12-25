/**
 * "Why you", for the person who gets an offer. The matcher writes its notes for the admin
 * page, with scores. This says what they mean, in the offer email and on the page it links to.
 * A note that isn't listed here is left out of both.
 */
const REASONS_IN_PLAIN_WORDS = [
  { note: /^skill overlap score \d/, words: "It touches on skills or interests in your profile." },
  { note: /^same organization \(\+/, words: "It comes from an organization you belong to." },
];

export function reasonsForCandidate(notes: string[]): string[] {
  return REASONS_IN_PLAIN_WORDS.filter(({ note }) => notes.some((n) => note.test(n))).map(
    ({ words }) => words,
  );
}
