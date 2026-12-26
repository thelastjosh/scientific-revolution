/**
 * Gives every form of a word the same key, so that "translator" on a profile meets "translate" in a task.
 * The key is only for comparing. It often isn't a word: "translate", "translation" and "translator" give "transl".
 *
 * The rules are for English. A word in another language goes through them too, which is fine: the same word still
 * gives the same key. Before adding a rule, look at what else it brings together. The words that only look related
 * are in `KEEP`, and `server/word-forms.test.ts` has pairs of both kinds.
 */

/** Forms that no rule finds. The second word is read by the rules like any other. */
const IRREGULAR = new Map(
  `
  men man, women woman, children child, feet foot, teeth tooth, mice mouse, geese goose
  knives knife, wives wife, lives life, shelves shelf, halves half, loaves loaf, wolves wolf, calves calf
  scarves scarf, hooves hoof, thieves thief, leaves leaf, menus menu, buses bus, gases gas, lenses lens
  taught teach, built build, wrote write, written write, drove drive, driven drive, spoke speak, spoken speak
  sang sing, sung sing, rang ring, drew draw, drawn draw, grew grow, grown grow, bought buy, sold sell, held hold, swam swim
  sewn sew, knew know, flew fly, flown fly, rode ride, ridden ride, wove weave, woven weave, fed feed, dug dig
  bred breed, caught catch, fought fight, slept sleep, swept sweep, dealt deal, spun spin, hung hang, sent send
  tester test, harvester harvest, forester forest, coordinator coordinate, payment pay, surveyor survey
  registration register, license licence
  delivery deliver, discovery discover, recovery recover, embroidery embroider, joinery joiner, carpentry carpenter
  pottery potter, boxer boxing, banker banking, marketer marketing
  pianist piano, dentistry dentist, therapist therapy, archivist archive
  artist art, cyclist cycle, typist type, scientist science, journalist journalism, publication publish
  roommate room, teammate team, fabricate fabrication, analysis analyse, analyst analyse, advice advise
  practise practice, maintenance maintain, explanation explain, competition compete, exhibition exhibit
  production produce, introduction introduce
  `
    .trim()
    .split(/\s*[,\n]\s*/)
    .map((pair) => pair.split(" ") as [string, string]),
);

/** Words that look like a form of another word and aren't, or have come to mean something else. */
const KEEP = new Set(
  `
  adder after alter anger answer archer badger banner barber barter batter beaker bitter bladder bower browser bumper
  bunker burger butler butter caper cater center charter chopper cider cinder cleaver clover clutter collier copper
  corner counter cover cower cracker crater critter customer danger dinner drawer elder enter fender finger flatter
  flower flyer former fritter gather glover grater grouper gutter hamburger hammer hanger hinder holler homer hopper
  hover inner jumper ladder latter layer ledger letter limber linger liner litter liver locker manner matter meter
  miller never number offer officer order over pager paper patter pepper pitcher platter poker ponder porter potter
  power proper pucker purser quarter rafter ranger render ringer river router rubber rudder ruler saucer scatter
  server sever sewer shatter shoulder shower shutter skipper slipper spanner spider splinter stagger stranger
  stretcher summer supper sweater tamper tanker taper temper tender tiger toner tower trailer trooper twitter under
  verger wafer wager waiter wander warder water waver whisker wicker wonder zipper
  apartment department statement supplement compliment factor sector tractor section important importance publicist
  fabrication compassion procession profession reaction reactor suite template heroine mousse candidate equator
  physician physical foundation founder
  boxing marketing banking housing parking earring herring pudding wedding
  canvas atlas christmas news
  `
    .trim()
    .split(/\s+/),
);

const CONSONANTS_VOWEL_CONSONANT = /^[^aeiouy]*[aeiouy][^aeiouwxy]$/;

/** Letters that don't come apart into a plain letter and an accent. */
const PLAIN_LETTERS: Record<string, string> = {
  ß: "ss", æ: "ae", œ: "oe", ø: "o", ł: "l", đ: "d", ð: "d", þ: "th", ı: "i", ς: "σ", ى: "ي", "ـ": "",
};

/**
 * Lower case and without accents, so that "Português" and "portugues" are one word. The marks that go are the accents
 * of Latin, Greek and Cyrillic letters and the optional vowels of Arabic and Hebrew. In Hindi, say, the marks after a
 * letter are most of the word, so those stay.
 */
export function foldLetters(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f\u0591-\u05c7\u064b-\u065f\u0670]/g, "")
    .replace(/[ßæœøłđðþıςىـ]/g, (letter) => PLAIN_LETTERS[letter]!)
    .normalize("NFC")
    // A Thai and a Lao vowel that came apart and that NFC leaves in two. The words couldn't be told apart with them so.
    .replace(/\u0e4d\u0e32/g, "\u0e33")
    .replace(/\u0ecd\u0eb2/g, "\u0eb3");
}

// Built from strings, because the type check allows no "u" flag on a literal.
/** Alphabets that don't put spaces between words. */
const UNSPACED = new RegExp(
  ["Han", "Hiragana", "Katakana", "Thai", "Lao", "Khmer", "Myanmar"].map((name) => `\\p{Script=${name}}`).join("|"),
  "u",
);
const HANGUL = new RegExp("\\p{Script=Hangul}", "u");
const WORDS = new RegExp("[\\p{L}\\p{N}\\p{M}]+", "gu");
// "don't" would otherwise leave "don" behind, and "isn't" "isn".
const SHORT_FOR_NOT = new RegExp("n['’]t(?![\\p{L}\\p{N}])", "gu");
/** Arabic writes "the" as part of the word. */
const ARABIC_THE = new RegExp("^ال(?=\\p{Script=Arabic}{3})", "u");
const segmenter = new Intl.Segmenter(undefined, { granularity: "word" });

/** The words of a text in any alphabet, folded. One or two letters say too little, except where words are that short. */
export function splitWords(text: string): string[] {
  const words = foldLetters(text).replace(SHORT_FOR_NOT, " ").match(WORDS);
  return (words ?? []).flatMap((word) => {
    if (UNSPACED.test(word)) return Array.from(segmenter.segment(word), (s) => s.segment).filter((w) => w.length > 1);
    return word.length > (HANGUL.test(word) ? 1 : 2) ? [word] : [];
  });
}

/** No English word is longer. The time the rules take grows with the square of the length. */
const LONGEST_WORD = 40;

export function wordForm(word: string): string {
  if (word.length > LONGEST_WORD) return word;
  if (!/^[a-z]+$/.test(word)) return word.replace(ARABIC_THE, "");
  let base = singular(IRREGULAR.get(word) ?? word);
  base = IRREGULAR.get(base) ?? base;
  if (!KEEP.has(base)) base = withoutVerbEnding(base);
  if (!KEEP.has(base)) base = withoutNounEnding(base);
  return spelling(base);
}

function singular(word: string): string {
  if (word.length < 4 || KEEP.has(word) || !/[^siu]s$/.test(word)) return word;
  if (/..ies$/.test(word)) return `${word.slice(0, -3)}y`;
  if (/(ss|x|z|ch|sh|o)es$/.test(word)) return word.slice(0, -2);
  return word.slice(0, -1);
}

/** "painting" and "painted" to "paint", "baking" to "bake". */
function withoutVerbEnding(word: string): string {
  if (/..ied$/.test(word)) return `${word.slice(0, -3)}y`;
  const [, stem] = word.match(/^(.*[aeiouy].*)(?:ing|(?<!e)ed)$/) ?? [];
  return stem && stem.length > 1 ? withFinalE(stem) : word;
}

/** The endings that turn a verb into a person or a thing, and a few that turn a thing into a person. */
function withoutNounEnding(word: string): string {
  const cut = (ending: RegExp, atLeast: number): string | undefined => {
    const stem = word.replace(ending, "");
    return stem !== word && stem.length >= atLeast && /[aeiouy]/.test(stem) ? stem : undefined;
  };
  return (
    // translate, translation, translator; installation. The next line is for short ones: donate, donation.
    cut(/(?<![eo])at(e|ion|or)$/, 4) ??
    cut(/(?<=at)(ion|or)$/, 5) ??
    cut(/(?<=ct|ss|pt|vis)(ion)$/, 5) ??
    cut(/(?<=ct|ss|pt|it|ll|vis)or$/, 3) ??
    cut(/ment$/, 5) ??
    cut(/an(t|ce|cy)$/, 6) ??
    cut(/(?<!al)ist$/, 5) ??
    cut(/(?<=ic)(ian|al)$/, 4) ??
    cut(/(?<=olog)(y|ist|ical)$/, 5) ??
    cut(/(?<=graph)(y|ic)$/, 5) ??
    (/..ify$/.test(word) ? `${word.slice(0, -1)}ic` : undefined) ??
    er(word)
  );
}

function er(word: string): string {
  if (!/[aeiouy].*(?<!e|th|st)er$/.test(word)) return word;
  const stem = word.slice(0, -2);
  return stem.length < 3 ? word : withFinalE(stem);
}

/** "bak" to "bake" and "translat" to "translate". Without an "e" the last letter would be double: "planning". */
function withFinalE(stem: string): string {
  return CONSONANTS_VOWEL_CONSONANT.test(stem) || /[^eo]at$/.test(stem) ? `${stem}e` : stem;
}

/** Drops a last "e" that forms don't share, double letters and the difference between "organise" and "organize". */
function spelling(word: string): string {
  let key = word;
  if (key.length > 3 && key.endsWith("e") && !CONSONANTS_VOWEL_CONSONANT.test(key.slice(0, -1))) key = key.slice(0, -1);
  if (key.length > 3) key = key.replace(/([^aeiou])\1$/, "$1");
  if (key.length > 3) key = key.replace(/(?<=[^aeiou])y$/, "i");
  return key.replace(/(?<=[iy])s$/, "z");
}
