/**
 * Finds the tasks in a pasted document: meeting notes, an email thread, a transcript, a plan.
 *
 * Plain rules, no model and no database, so the same text always gives the same tasks and every task
 * can say which lines it came from and why. It works in three passes:
 *   1. learn who is mentioned (attendees, senders, speakers),
 *   2. put wrapped lines back together and note the heading, speaker and parent bullet of each piece,
 *   3. judge each piece sentence by sentence.
 *
 * The input is whatever someone pastes. Every pattern below is anchored or bounded, and sentences are
 * read word by word, so the work grows in step with the length of the document.
 */
import type { ExtractedTask, TaskDraft } from "@shared/network-feed";

export const MAX_EXTRACTED_TASKS = 50;
const MAX_INPUT_CHARS = 50_000;
const MAX_TITLE_CHARS = 120;
const MAX_CONTEXT_CHARS = 1_500;
const MAX_WRAPPED_LINES = 40;

const words = (list: string) => new Set(list.trim().split(/\s+/));

/** Things people ask each other to do. */
const VERBS = words(`
  accept add address adjust agree align allocate analyse analyze announce answer apply appoint approach approve
  arrange ask assemble assess assign attach audit backfill block book brainstorm brief bring budget build buy
  calculate call cancel capture change chase check choose circulate clarify clean clear close code collate collect
  combine comment commission compare compile complete compose conduct configure confirm connect consolidate consult
  contact convene convert coordinate copy correct cover create cut debug decide define delegate delete deliver demo
  deploy describe design determine develop discuss distribute do document double-check download draft draw
  edit email engage ensure escalate establish estimate evaluate expand explore export extend file fill finalise
  finalize find finish fix flag follow follow-up format forward fund gather generate get give go hand handle hire
  host identify implement import improve include inform install integrate interview introduce investigate invite
  invoice issue label launch lead link list locate log look mail maintain make manage map measure meet merge
  message migrate monitor move negotiate nominate note notify obtain offer onboard open order organise organize
  outline own package pay phone pick pilot ping plan post prepare present print prioritise prioritize process
  procure produce propose provide publish pull purchase push put raise reach read rebuild recap reconcile record
  recruit redesign redo reduce refactor refine refresh register release remind remove rename renew repair replace
  reply report request reschedule research reserve resolve respond restore review revise rewrite run save scan
  schedule scope screen secure select sell send set setup share ship shortlist show sign simplify sketch solicit
  sort source specify speak split sponsor stage start stop store streamline submit suggest summarise summarize
  supply support survey switch sync synthesise synthesize take talk target tell test think tidy track train transcribe
  acknowledge charge cite count credit encourage explain hang load nudge pack paint plant practice practise prototype
  recheck rent repaint rethink retest return ring swap text trim wash water
  archive automate benchmark bump chair collaborate consider contribute decorate enable disable enter fetch formalise formalize
  help inspect insert liaise lock pitch proofread promote quote rebase recommend redraft reorder resend reset
  restart restock revisit
  settle tweak warn
  chat dig grab let pair price rework
  transfer translate triage turn unblock update upgrade upload validate verify visit vote walk work wrap write`);

/** Verbs that are just as often nouns ("Review the plan" is a task, "Review went well" is not). */
const NOUNS_TOO = words(`
  address answer approach audit block book brief budget build call cancel change check code comment contact copy
  cover cut demo design discuss document draft estimate file flag follow-up format fund hand host interview invoice
  issue label launch lead link list log look mail map measure message note offer open order outline package pay phone
  pick pilot plan post present print process produce purchase push record register release repair report request
  research reserve review run scan schedule scope screen secure set setup ship show sign sketch sort source split
  sponsor stage start stop store supply support survey switch target test track train transfer turn update upgrade
  bump chair charge count credit export help import load lock pack paint pitch plant practice prototype quote rent return
  ring swap text trim wash water chat pair price
  visit vote walk work wrap complete clean clear correct double-check email finish`);

/** The word after a verb that shows it really is a verb. */
const AFTER_A_VERB = words(`
  the a an our my your their his her its this that these those all any each every some both with up out back into
  whether if how what who when where new me us them him it more final remaining everyone everybody someone people two
  three four five`);
const ARTICLES = words("the a an our my your their his her its this that these those all any each every whether if how what who");
const AFTER_A_NOUN = words(`
  of from was is were are has had have went will would should can could may might shows showed says said looks went
  ran came remains fails works needs takes gives keeps stays costs starts stops ends and or but`);

/** Words that stop a bullet from being a bare to-do: it is telling us something. */
const STATEMENT = words(`is are was were has had went isn't aren't wasn't weren't hasn't remains became looks seems seemed`);

const FILLERS = words("also then just now still probably first quickly kindly please both definitely again next finally soon either personally");
const NOT_ACTIONS = words(`
  be have has had not never like love want know need miss attend see feel hope enjoy become remain stay keep hear
  understand believe think agree the a an our my your their his her this that these those which who and or work go
  talk speak say live cost start stop show you i we`);
/** "Decision: go with the blue one" is settled. */
const NEWS = words("decision decided agreed risk risks note fyi question q idea example outcome result");
const HEDGES = words("maybe perhaps possibly might if unless");

/** Capitalised words that open sentences or name things, not people. */
const NOT_NAMES = words(`
  monday tuesday wednesday thursday friday saturday sunday january february march april may june july august
  september october november december today tomorrow yesterday tonight q1 q2 q3 q4
  a an the this that these those it he she they we i you there here who which what where when why how if then but
  and so or as in on at by for from with after before while because since until once our your my his her its their
  ai remember reminder try forget docs doc
  all everyone everybody someone somebody anyone anybody nobody no none nothing some most many both each one two
  three four five other others another
  need needs want wants welcome thanks thank due according back reply introduction intro next able ready time happy
  glad sorry great good ok okay yes yeah yep sure right well also please dear hi hello hey
  action actions todo task tasks note notes decision decisions update updates question questions agenda topic topics
  date location venue subject re fwd fw ps cc to attendees present participants apologies summary background
  discussion context goal goals risk risks deadline status owner result results details feedback overview example
  registration applications application phase version website site budget meeting project programme program access
  response guide similar prior tickets doors lunch dinner breakfast coffee office participants members funding
  speakers volunteers people staff visitors guests customers users attendance doors event events workshop session
  report documents document slides deck draft step steps part section chapter item option plan data
  me urgent optional draft wip new blocked high medium low critical note fyi btw nb correction link
  any grateful appreciate appreciated
  zoom slack google email emails invoice invoices payment payments work week month year grant grants`);
/** On that list, but people are called this too. Somebody has to be addressed or listed by it before it counts. */
const ALSO_NAMES = words("april may june august grant");
/** Headings and labels that look like a name before a colon: "Design: choose a typeface". */
const TOPICS = words(`
  accessibility accounts admin api backend bug bugs catering comms communications content design development
  documentation engineering equipment feature finance food frontend fundraising governance health hiring
  infrastructure insurance interview it legal logistics marketing mobile music operations ops outreach partnerships
  policy press print product publicity recruitment research safety sales security social strategy support tech
  technology testing training transport travel`);
const GROUPS = words("team committee board group council secretariat");

// Built with `new RegExp` because the type checker's target doesn't know the `u` flag on a literal.
const WORD_CHAR = new RegExp(String.raw`[\p{L}\p{N}@]`, "u");
const PUNCTUATION = new RegExp(String.raw`[^\p{L}\p{N}]+`, "gu");
const LOWER_WORD = new RegExp(String.raw`^\p{Ll}{2,30}$`, "u");
const LETTER = new RegExp(String.raw`\p{L}`, "u");
const HANDLE = new RegExp(String.raw`^[\p{L}\d][\p{L}\d_.-]{0,30}(?: \p{L}[\p{L}\d_.-]{0,30}){0,2}$`, "u");
const LOWER_START = new RegExp(String.raw`^[\p{Ll}\d(]`, "u");
const CAPITAL_OR_NUMBER = new RegExp(String.raw`^[\p{Lu}\d@]`, "u");
const ALL_CAPS = new RegExp(String.raw`^(?=.{0,80}\p{Lu}{4})[^\p{Ll}]{4,80}$`, "u");
const ONE_NAME = new RegExp(String.raw`^\p{Lu}[\p{L}'’.-]{0,30}$`, "u");
const NAME_ENDS = new RegExp(String.raw`[^\p{L}.'’)]$`, "u");
const NAME_LINE = new RegExp(String.raw`^\p{Lu}[^.!?:]{0,60}$`, "u");
const MENTION = new RegExp(String.raw`^@[\p{L}\d_.-]{2,40}$`, "u");
const HEADING_START = new RegExp(String.raw`^(?:\d{1,2}[.)] ?|[^\p{L}]{1,4})`, "u");
const OWNER_AT_END = new RegExp(String.raw`( [-–—] |\(|\[| @|owner: ?|assigned to )(\p{L}[\p{L}'’ .-]{0,40})[)\]]?[.!]?$`, "iu");
const ABBREVIATION = new RegExp(String.raw`^(?:\p{L}|e\.g|i\.e|a\.m|p\.m|etc|vs|dr|mr|mrs|ms|prof|st|no|approx|inc|ltd)$`, "iu");

const DAY = "(?:mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:rs(?:day)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)";
const MONTH =
  "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const NUMBER_DAY = "\\d{1,2}(?:st|nd|rd|th)?";
const CALENDAR = `(?:\\d{4}-\\d{2}-\\d{2}|\\d{1,2}/\\d{1,2}(?:/\\d{2,4})?|${MONTH} ${NUMBER_DAY}(?:,? \\d{4})?|${NUMBER_DAY} (?:of )?${MONTH}(?: \\d{4})?)`;
const PERIOD = "(?:day|week|month|quarter|year)";
const SOON = `(?:today|tonight|tomorrow(?! (?:morning|afternoon|evening))|asap|(?:eod|eow|cob)(?: (?:on )?${DAY})?|(?:the )?end of (?:the |this |next )?(?:${PERIOD}|${DAY}|${MONTH})|(?:this|next|early next|later this) (?:${PERIOD}|${DAY})|(?:this|tomorrow) (?:morning|afternoon|evening))`;
const TIME = "(?: at)? \\d{1,2}(?::\\d{2})? ?(?:am|pm)|(?: at)? noon";
const WHEN = `(?:(?:the )?${CALENDAR}|${SOON}|(?:close of business )?(?:on )?${DAY}(?:,? ${CALENDAR})?|the \\d{1,2}(?:st|nd|rd|th)|(?:early |mid-|late )?${MONTH}(?: \\d{4})?|noon|\\d{1,2}(?::\\d{2})? ?(?:am|pm)(?: (?:on )?${DAY}| tomorrow| today)?)(?:${TIME})?`;
/** Quick to check, and most sentences have none of these. */
const MAYBE_A_DATE = new RegExp(`\\d|asap|eod|eow|cob|noon|tonight|tomorrow|this |${PERIOD}|${DAY}|${MONTH}`, "i");
const DEADLINE = new RegExp(`\\b(?:by|before|due(?: on| by| date)?:?|no later than|deadline(?: is)?:?) (${WHEN})(?![\\p{L}\\d])`, "iu");
const TIMING = new RegExp(`\\b(?:on (${DAY}(?:,? ${CALENDAR})?|${CALENDAR})|(${SOON}))(?![\\p{L}\\d])`, "giu");

const NAME = String.raw`\p{Lu}[\p{L}'’.-]{0,30}(?: \p{Lu}[\p{L}'’.-]{0,30}){0,2}`;
const CLOCK = String.raw`\d{1,2}:\d{2}(?::\d{2}(?:[.,]\d{1,3})?)?Z?(?: ?[AaPp][Mm])?`;
const STAMP_DATE = String.raw`(?:(?:${DAY},? )?(?:\d{1,2}[./-]\d{1,2}(?:[./-]\d{2,4})?|${CALENDAR})|${DAY}|[Tt]oday|[Yy]esterday)`;
const STAMP = `(?:${STAMP_DATE},?(?: at)?[ T])?${CLOCK}(?:,? ${STAMP_DATE})?`;
/** "[09:12]", "12/12/2026, 09:14 - ", "[2026-12-12 09:14:22]": how chats and recordings mark a new message. */
const TIMESTAMP = new RegExp(`^[[(]?${STAMP}(?:[\\])]| ?[-–|](?= )|(?= |$)) ?`, "iu");
const SPEAKER = new RegExp(`^(${NAME})(?: \\([^()]{1,30}\\))? ?:(?: |$)`, "u");
/** Straight after a timestamp: "maya: ", "<maya> ", "From Maya to Everyone: ". */
const CHAT_SPEAKER = /^(?:from )?(?:<([^<>]{1,40})>|([^:<>]{1,40}?)(?: to [^:]{1,40})? ?:)(?: |$)/i;
/** "Priya Shah  0:32" or "maya [9:12 AM]" on a line of its own, the way call recorders and chat apps write it. */
const SPEAKER_LINE = new RegExp(`^(${NAME}|\\p{Ll}[\\p{L}\\d_.-]{0,30}),?(?: [-–—|])? [[(]?((?:${STAMP_DATE},?(?: at)? )?${CLOCK})[\\])]?$`, "u");
const ONLY_NAME = new RegExp(`^${NAME}$`, "u");
/** Word and Outlook paste their bullets as "·", a lone "o" or "§", or a sign from a font that isn't there (U+F0B7 and its neighbours). */
const BULLET = /^(?:[•◦▪●‣·∙⁃■○➢►▸→\uF000-\uF0FF] ?|(?:[-*+–—o§]|\(?(?:\d{1,3}|[a-z])[.)])(?: |$))/;
const NUMBERED = /^\(?(?:\d{1,3}|[a-z])[.)](?: |$)/;
const CHECKBOX = /^(?:\[[ xX✓✔]?\](?: |$)|(?:🔲|[☐□◻⬜☑☒✅✔✓]) ?)/;
const UNTICKED = /^(?:\[ ?\]|🔲|[☐□◻⬜])/;
const LABEL_WORDS = String.raw`action(?: items?| points?| needed| required)?|actions|to-?dos?|to do|task|next steps?|follow-?ups?`;
const LABEL = new RegExp(`^(${LABEL_WORDS})(?: ?[([]([^()[\\]]{1,40})[)\\]]| (@?\\p{L}[\\p{L}'’.-]{0,30}(?: \\p{L}[\\p{L}'’.-]{0,30})?))? ?(?::|[-–—] )`, "iu");
/** These name a list rather than one task, so "Next steps: website" above some bullets is their title. */
const LIST_LABEL = /^(?:action (?:items|points)|actions|to-dos|to do|tasks|next steps|follow-?ups)(?: ?:| [-–—]) /i;
const LOUD_LABEL = /^(TODO|ACTION|FOLLOWUP)(?= )/;
const DONE = /^(?:done|completed|cancelled|canceled|dropped)(?: ?[:–—.,;!-]|$)|(?:[([]| [-–—] ?)(?:done|completed|cancelled|canceled)[)\]]?[.!]?$/i;
/** "Order food ✅", "Order food (✅)", "Order food [x]" */
const TICKED_OFF = /(?:[✅☑✔✓]|(?:^| )\[[xX✓✔]\])\)?[.!]?$/;
/** "Order food. ✅" or "Order food. Done ✅": this ticks off the sentence before it. */
const ONLY_A_TICK = /^(?:done )?\(?(?:[✅☑✔✓]|\[[xX✓✔]\])\)?[.!]?$/i;
const NOTHING = /^(?:none|n\/a|nothing|tbd|tbc|no actions?|no tasks?)(?: .{0,30})?[.!]?$/i;
/** Tables, sentences and remarks, among the lines of a to-do list without bullets. */
const NOT_AN_ITEM = /^\||^(?:[Ii]|[Ww]e|[Ii]t|[Tt]hey|[Hh]e|[Ss]he|[Tt]here)['’ ]|[.!?:,;]$/;
/** Under a to-do heading these are still only news: the next meeting, or a date or a web address with nothing else. */
const NEXT_MEETING = /^(?:date of )?next (?:meeting|call|session|catch-?up)\b/i;
const ONLY_DATE_OR_LINK = new RegExp(`^(?:<?(?:https?://|www\\.)\\S+|(?:by )?(?:${WHEN}|${STAMP_DATE})(?:,? (?:at )?(?:${CLOCK}|\\d{1,2} ?[ap]m))?[.!]?)$`, "iu");
const MAIL_HEADER = /^(from|to|cc|bcc|sent|date|subject|reply-to)\s?:/i;
const WROTE = /^On .{1,300} wrote:$/;
const GOODBYE =
  "(?:many thanks|thanks(?: so much| again| a lot)?|thank you|best|all the best|best regards|best wishes|(?:kind|warm|warmest) regards|regards|cheers|sincerely|warmly|yours|talk soon|take care)";
const SIGN_OFF = new RegExp(`^${GOODBYE} ?[,!.]?$`, "i");
/** The end of a message on one line: "Thanks, Hana", "Thanks all!", "Sent from my iPhone". */
const LAST_LINE = new RegExp(`^(?:${GOODBYE}(?:,? (?:all|everyone|team)|, \\p{L}[\\p{L}'’-]{0,30}) ?[,!.]?|sent from my .{1,40})$`, "iu");
/** Where a list of actions is over in most minutes, even without a blank line or a mark that says it's a heading. */
const MINUTES_HEADING =
  /^#{0,6} ?(?:(?:(?:\d{1,2}[.)] )?(?:(?:any )?other business(?: \(aob\))?|a\.?o\.?b\.?|date[a-z, ]{0,25} of (?:the )?next meeting)|apologies(?: for absence)?|attendees|present|participants|absent|in attendance) ?(?::|$)|(?:next meeting|matters arising|discussion) ?:?$)/i;
/** What minutes say about the meeting itself, on one line. Above the first action, it's no part of the list. */
const MEETING_LINE = /^(?:attendees|present|participants|absent|in attendance|apologies(?: for absence)?|date|time|date[a-z, ]{0,25} of (?:the )?next meeting|next meeting) ?: ?\S/i;
const PEOPLE_LINE = /^[*#\s]{0,6}(?:attendees|present|participants|attending|in attendance|on the call)(?: \([^()]{0,30}\))?[*\s]{0,3}(?::|- |$)[*\s]{0,3}/i;
const GREETING = new RegExp(`^(?:hi|hello|hey|dear) (${NAME})[,!:]?$`, "iu");

const TASK_HEADING =
  /^(?:(?:key|our|my|open|immediate|agreed|proposed|remaining|outstanding|still|your) )?(?:actions?(?: items?| points?| steps?)?|next (?:steps?|actions?)|to-?dos?(?: list)?|to do(?: list)?|tasks?(?: list)?|follow-?ups?|things to do|what's next|homework|assignments)(?: (?:and|for|from|before|by|this|next|agreed|required|outstanding|arising|&).{0,80}| \([^()]{0,80}\))?$/;
const CLOSED_HEADING =
  /^(?:attendees|present|participants|apologies|absent|attending|invited|on the call|accomplishments|what we did|references|links|resources|release notes|changelog|fixed|added|changed|removed)(?: (?:this|last|so|since|and|&|in|for|\().{0,40})?$/;
/** Closed too, even as a bullet halfway down a list of actions. */
const FINISHED_HEADING =
  /^(?:done|completed|finished|already done|shipped|out of scope|not doing|parking lot|cancelled|dropped)(?: (?:this|last|so|since|and|&|in|for|\().{0,40})?$/;
const QUIET_HEADING =
  /^(?:agenda|topics|decisions?(?: made)?|background|overview|context|goals?|objectives?|aims|values|principles|(?:open )?questions?|faq|ingredients|risks|strengths|weaknesses|concerns|pros|cons|highlights|(?:about|how to|how we|why|what is|who we are).{0,60})$/;

/** What can follow a date that says when to do it. "Next year's budget" and "end of year report" only name a thing. */
const AFTER_A_DATE = new RegExp(
  String.raw`^(?:\s?[^\p{L}\s'’]|$|\s(?:and|but|or|so|to|for|with|at|in|on|by|before|after|when|while|because|as|if|unless|then|please|from|about|via|using|whether|morning|afternoon|evening|latest|first|(?:i|we|he|she|they|you|\p{Lu}[\p{L}-]{1,30})(?:['’]ll| will| to| can| should))(?!\p{L}))`,
  "u",
);
const NEARBY = String.raw`(?: [^\s,.;:]{1,30}){1,3}`;
/** What stands before a date that says when something else happens. */
const DATE_OF_SOMETHING = [
  // "The meeting with Bo on 12 November". Not "arrange a meeting on 12 November".
  String.raw`(?<!\ban? (?:\p{L}{1,20} )?)\b(?:meeting|workshop|conference|event|party|fair|webinar|session|appointment|agm|ceremony|gala|hearing|exam|concert|exhibition|retreat|summit|seminar|lecture|festival|training|open day)(?: (?:with|at|in|for|about)${NEARBY})?`,
  String.raw`\b(?:the|our|your|my|his|her|their|\p{L}{1,20}['’]s) (?:\p{L}{1,20} )?(?:call|talk|visit|interview|review|launch|show|demo|trip|dinner|lunch)(?: (?:with|at|in|for|about)${NEARBY})?`,
  // "The bug Ana reported on Monday". Not "get it signed on Monday".
  String.raw`(?<!\b(?:be|get|have) (?:[^.;:]{0,40} )?)\b(?:\p{L}{2,20}(?<!e)ed|agreed|sent|made|held|met|found|said|saw|told|broke|went|taken|given|written|bought|seen|done)(?: (?:by|to|in|at|from|with|for)${NEARBY})?`,
  String.raw`\bafter${NEARBY}`,
  String.raw`\b(?:from|of|about|since|until)`,
].map((before) => new RegExp(`${before} $`, "iu"));

const DATE_IN_HEADING = new RegExp(String.raw`[ ,:(–—-]{1,4}(?:(?:the )?week (?:of|commencing|beginning|ending) |w/c )?(?:${WHEN}|q[1-4]|\d{4})(?: \d{4})?\)?$`, "iu");
const TASKS_AT_END = /^(?!(?:closed|completed|done|finished|no|past|previous) ).{1,60}?[ :–—-](actions?(?: items?| points?)?|next steps|to-?dos?|tasks|follow-?ups)$/;

type Confidence = ExtractedTask["confidence"];
const LEVELS: Confidence[] = ["low", "medium", "high"];
const shift = (c: Confidence, by: number) => LEVELS[Math.min(2, Math.max(0, LEVELS.indexOf(c) + by))]!;

interface Token {
  raw: string;
  /** Without the punctuation around it. */
  word: string;
  lower: string;
  start: number;
  /** The "have" of "have a look at": together they're something to do. */
  haveALook?: true;
}

/** A bullet or a run of prose, with its wrapped lines joined back together. */
interface Block {
  text: string;
  /** Where each source line starts inside `text`. */
  starts: Array<{ at: number; line: number }>;
  item: boolean;
  /** A line in a to-do list without bullets. */
  listLine: boolean;
  indent: number;
  checkbox: boolean;
  done: boolean;
  section: Section;
  under: string[];
  owner: string | null;
  speaker: string | null;
  parent: Block | null;
  hasChildren: boolean;
  task: Found | null;
}

interface Section {
  kind: "task" | "closed" | "quiet" | "neutral";
  name: string | null;
  level: number;
  hasItems: boolean;
  /** Has lines without bullets that belong to it. */
  hasLines: boolean;
  /** Those lines have a blank line between them. */
  spaced: boolean;
  /** Something else came after those lines. */
  ended: boolean;
  grouped: boolean;
}

interface Signal {
  title: string;
  who: string | null;
  confidence: Confidence;
  reason: string;
  /** Someone said they would do it, or it is labelled. Counts even under an agenda or a list of decisions. */
  firm: boolean;
  /** Not for whoever is away, even in their own list. */
  nobody?: boolean;
  away?: string | null;
}

interface Found extends Signal {
  due: string | null;
  lines: number[];
  context: string;
  under: string[];
  speaker: string | null;
  notes: string[];
  item: boolean;
}

interface People {
  known: Set<string>;
  /** Exactly as written in front of what they say: "Maya Lopes", or "maya" in a chat. */
  speakers: Set<string>;
  /** Words that also appear in lower case, so a capital at the start of a sentence says little. */
  ordinary: Set<string>;
}

// ---------------------------------------------------------------------------------------------
// Reading words

const isWordChar = (c: string) => WORD_CHAR.test(c);

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  for (const match of Array.from(text.matchAll(/\S+/g))) {
    const raw = match[0];
    let from = 0;
    let to = Math.min(raw.length, 60);
    while (from < to && !isWordChar(raw[from]!)) from += 1;
    while (to > from && !isWordChar(raw[to - 1]!)) to -= 1;
    const word = raw.slice(from, to).replace(/’/g, "'");
    const start = match.index + from;
    const contraction = /^(.{1,40})'(ll|m|re)$/i.exec(word);
    if (contraction) {
      const second = { ll: "will", m: "am", re: "are" }[contraction[2]!.toLowerCase()]!;
      tokens.push({ raw: contraction[1]!, word: contraction[1]!, lower: contraction[1]!.toLowerCase(), start });
      tokens.push({ raw: second + raw.slice(to), word: second, lower: second, start });
    } else {
      tokens.push({ raw, word, lower: word.toLowerCase(), start });
    }
  }
  tokens.forEach((token, i) => {
    if (token.lower !== "have" || !["a", "another"].includes(tokens[i + 1]?.lower ?? "")) return;
    // "Have a look at", "have a quick look through".
    const look = tokens[i + 2]?.lower === "look" ? i + 2 : i + 3;
    if (tokens[look]?.lower === "look" && ["at", "into", "over", "through"].includes(tokens[look + 1]?.lower ?? "")) token.haveALook = true;
  });
  return tokens;
}

const looksLikeName = (word: string) => ONE_NAME.test(word);

function isName(word: string, people: People): boolean {
  const lower = word.toLowerCase();
  if (!looksLikeName(word)) return people.speakers.has(word) && word !== "will" && !ALSO_NAMES.has(word);
  if (people.known.has(lower)) return true;
  if (word.length > 3 && word === word.toUpperCase()) return false;
  return !NOT_NAMES.has(lower) && !VERBS.has(lower) && !people.ordinary.has(lower);
}

function addPeople(people: People, list: string) {
  for (const piece of list.replace(/\([^()]{0,60}\)|<[^<>]{0,120}>/g, " ").split(/[,;&/]| and | - | – /)) {
    const parts = piece.trim().split(/\s+/);
    if (!parts[0] || parts.length > 3 || !parts.every(looksLikeName)) continue;
    const first = parts[0].toLowerCase();
    if (NOT_NAMES.has(first) && !ALSO_NAMES.has(first)) continue;
    people.known.add(parts[0].toLowerCase());
  }
}

/** A name before a colon or a time that can't be anything else we know. */
function couldBeSpeaker(name: string): boolean {
  const first = name.split(" ")[0]!.toLowerCase();
  return !TOPICS.has(first) && !VERBS.has(first) && (!NOT_NAMES.has(first) || ALSO_NAMES.has(first));
}

interface Turn {
  name: string | null;
  /** The words, without the time and the name. */
  rest: string;
  /** Without the time only, in case the name turns out not to be one. */
  said: string;
  stamped: boolean;
  /** "[09:12] ..." or a phone number, which only a chat or a recording would have. Agendas write "09:12 ...". */
  chat: boolean;
}

/** Splits "[09:12] maya: can you ...", "Maya: can you ..." or "Maya Lopes  9:12 AM" into who and what. */
function readTurn(text: string, previous: string): Turn {
  const alone = SPEAKER_LINE.exec(text);
  if (alone && couldBeSpeaker(alone[1]!)) return { name: alone[1]!, rest: "", said: text, stamped: true, chat: /[[(]| [-–—] (?:today|yesterday) at /i.test(text) };
  // "<maya> ..." has no time, but nothing else looks like it.
  // In subtitles the time is on the line before.
  const stamp = TIMESTAMP.exec(text) ?? /^(?=<[^<>\s]{1,30}> )/.exec(text) ?? (TIMESTAMP.test(previous) && !LETTER.test(previous) ? /^/.exec(text) : null);
  const said = stamp ? text.slice(stamp[0].length) : text;
  const turn = { name: null, rest: said, said, stamped: stamp !== null, chat: /^[[(<]/.test(text) };
  if (LABEL.test(said) || LOUD_LABEL.test(said)) return turn;
  if (!stamp) {
    const speaker = SPEAKER.exec(said);
    return speaker ? { ...turn, name: speaker[1]!, rest: said.slice(speaker[0].length).trim() } : turn;
  }
  // The name can also be on the line above the time, or on a line with the time in front.
  if (!said && ONLY_NAME.test(previous) && couldBeSpeaker(previous)) return { ...turn, name: previous };
  if (turn.chat && said.includes(" ") && ONLY_NAME.test(said) && couldBeSpeaker(said)) return { ...turn, name: said, rest: "" };
  const speaker = CHAT_SPEAKER.exec(said);
  const name = (speaker?.[1] ?? speaker?.[2] ?? "").replace(/^[@~ ]{1,3}| ?\([^()]{0,30}\)$/g, "");
  const rest = speaker ? said.slice(speaker[0].length).trim() : said;
  if (/^\+?\d[\d ()-]{6,20}$/.test(name)) return { ...turn, rest, said: rest, chat: true };
  return (ONLY_NAME.test(name) || HANDLE.test(name)) && couldBeSpeaker(name) ? { ...turn, name, rest } : turn;
}

/** First pass: who is in this document? */
function findPeople(lines: string[]): People {
  const people: People = { known: new Set(), speakers: new Set(), ordinary: new Set() };
  const speakers = new Map<string, number>();
  let listing: "names" | "more" | null = null;
  lines.forEach((line, i) => {
    for (const token of line.split(/\s+/)) {
      const word = token.replace(/^["'(]|[.,;:!?"')]$/g, "");
      if (LOWER_WORD.test(word)) people.ordinary.add(word);
    }
    const text = line.trim();
    const attendees = PEOPLE_LINE.exec(text);
    const bullet = BULLET.exec(text);
    if (attendees) {
      const names = text.slice(attendees[0].length);
      addPeople(people, names);
      // Without names here, they're in a list below. Otherwise they may still go on, on the next line.
      listing = names.trim() ? "more" : "names";
      return;
    }
    if (listing === "names" && bullet) addPeople(people, text.slice(bullet[0].length));
    else if (listing && text) {
      if (!bullet && text.includes(",") && text.length < 300) addPeople(people, text);
      listing = null;
    }
    const mail = /^(?:from|to|cc) ?: ?(.{1,300})$/i.exec(text);
    if (mail) addPeople(people, mail[1]!);
    const wrote = /^On .{1,200}, (.{1,60}) wrote:$/.exec(text);
    if (wrote) addPeople(people, wrote[1]!);
    const hello = GREETING.exec(text);
    if (hello) addPeople(people, hello[1]!);
    if (SIGN_OFF.test(text) && lines[i + 1]) addPeople(people, lines[i + 1]!.trim());

    const body = bullet ? text.slice(bullet[0].length).replace(/\*\*/g, "") : text;
    const turn = readTurn(body, lines[i - 1]?.trim() ?? "");
    const words = tokenize((turn.stamped ? turn.rest : body).slice(0, 200));
    const first = words[0];
    const toDo = words[1]?.lower === "to" ? 2 : 1;
    // "Ana to send", "Ana: send", "[Ana] send". "May: send" is more likely a plan for the month.
    const inFront = toDo === 2 || (first && /:$|^\[.*\]$/.test(first.raw) && !TOPICS.has(first.lower) && !ALSO_NAMES.has(first.lower));
    if (first && inFront && isVerb(words[toDo])) addPeople(people, first.word);
    if (!turn.name || !couldBeSpeaker(turn.name) || (!turn.stamped && ALSO_NAMES.has(turn.name.toLowerCase()))) return;
    // A name with a time beside it, or a "TODO:" after it, is a speaker. Anything looser has to come up twice.
    const plain = turn.stamped && (ONLY_NAME.test(turn.name) || (turn.chat && turn.said === body) || ((turn.said !== body || turn.rest !== "") && !turn.name.includes(" ")));
    const labelled = LABEL.test(turn.rest) || LOUD_LABEL.test(turn.rest);
    speakers.set(turn.name, (speakers.get(turn.name) ?? 0) + (plain || labelled ? 2 : 1));
  });
  speakers.forEach((times, name) => {
    if (times < 2) return;
    const first = name.split(" ")[0]!;
    people.speakers.add(name).add(first);
    people.known.add(first.toLowerCase());
  });
  return people;
}

/** Reads "Priya", "Priya Shah", "Priya and Sam", "@sam", "the design team" starting at token `i`. */
function readOwner(tokens: Token[], i: number, people: People): { who: string; next: number; known: boolean } | null {
  const first = tokens[i];
  if (!first) return null;
  if (MENTION.test(first.word)) return { who: first.word.slice(1), next: i + 1, known: true };
  if (first.lower === "the") {
    for (let j = i + 1; j <= i + 3 && tokens[j]; j += 1) {
      if (GROUPS.has(tokens[j]!.lower)) {
        return { who: tokens.slice(i, j + 1).map((t) => t.word).join(" "), next: j + 1, known: false };
      }
    }
    return null;
  }
  // "Marta/Pim"
  const pair = first.word.split(/[/&+]/);
  if (pair.length > 1 && pair.length < 5 && pair.every((name) => isName(name, people) && name !== name.toUpperCase())) {
    return { who: pair.join(" and "), next: i + 1, known: pair.some((name) => people.known.has(name.toLowerCase())) };
  }
  const names: string[] = [];
  let known = false;
  let j = i;
  for (let count = 0; count < 4; count += 1) {
    if (!tokens[j] || !isName(tokens[j]!.word, people)) break;
    let name = tokens[j]!.word;
    known ||= people.known.has(name.toLowerCase());
    let ends = NAME_ENDS.test(tokens[j]!.raw);
    j += 1;
    while (!ends && tokens[j] && looksLikeName(tokens[j]!.word) && name.split(" ").length < 3) {
      name += ` ${tokens[j]!.word}`;
      ends = NAME_ENDS.test(tokens[j]!.raw);
      j += 1;
    }
    names.push(name);
    const joiner = tokens[j]?.lower === "and" || /^[&+/]$/.test(tokens[j]?.raw ?? "");
    const comma = tokens[j - 1]!.raw.endsWith(",");
    if (joiner && tokens[j + 1] && isName(tokens[j + 1]!.word, people)) j += 1;
    else if (!comma) break;
  }
  return names.length > 0 ? { who: names.join(" and "), next: j, known } : null;
}

function skipFillers(tokens: Token[], i: number): number {
  let j = i;
  for (let steps = 0; steps < 5; steps += 1) {
    const here = tokens[j]?.lower ?? "";
    if (FILLERS.has(here)) j += 1;
    else if (["need", "try", "have", "going"].includes(here) && tokens[j + 1]?.lower === "to") j += 2;
    else if (here === "go" && tokens[j + 1]?.lower === "ahead" && tokens[j + 2]?.lower === "and") j += 3;
    else break;
  }
  return j;
}

/** "will", "is going to", "agreed to", "to": returns where the verb should be. */
function readPromise(tokens: Token[], i: number): { verb: number; kind: "will" | "to" | "should" | "can" } | null {
  const at = (n: number) => tokens[i + n]?.lower ?? "";
  let next: number;
  let kind: "will" | "to" | "should" | "can" = "will";
  if (["will", "shall", "must"].includes(at(0))) next = i + 1;
  else if (at(0) === "to") [next, kind] = [i + 1, "to"];
  else if (["is", "are", "am"].includes(at(0)) && at(1) === "going" && at(2) === "to") next = i + 3;
  else if (at(0) === "gonna") next = i + 1;
  else if (["is", "are", "agreed", "offered", "volunteered", "promised", "committed", "has", "have", "needs", "need"].includes(at(0)) && at(1) === "to")
    next = i + 2;
  else if (at(0) === "would" && tokens.slice(0, i).some((t) => ["agreed", "decided"].includes(t.lower))) next = i + 1;
  else if (at(0) === "should") [next, kind] = [i + 1, "should"];
  else if (at(0) === "can") [next, kind] = [i + 1, "can"];
  else return null;
  return { verb: skipFillers(tokens, next), kind };
}

const isVerb = (token: Token | undefined) =>
  token !== undefined && (VERBS.has(token.lower) || token.haveALook === true) && token.word !== token.word.toUpperCase();

const CLAUSE_OPENERS = words(`
  that so and but then or because while think guess reckon - – — asked ask need needs for want wants ok okay great please
  also hi hey today tomorrow tonight week month monday tuesday wednesday thursday friday saturday sunday`);

function startsClause(tokens: Token[], i: number): boolean {
  if (i === 0) return true;
  const before = tokens[i - 1]!;
  if (i === 1 && /^\d{1,2}:\d{2}/.test(before.word)) return true;
  return /[,:;)]$/.test(before.raw) || CLAUSE_OPENERS.has(before.lower || before.raw);
}

// ---------------------------------------------------------------------------------------------
// Judging one sentence

const PRONOUNS = words("he she they");
const PRONOUNS_OR_I = words("he she they i");

const SAID = words("said says mentioned confirmed promised agreed told");
/** "Go home", "start in May", "meet the conditions": what will happen or has to be true, not a job. */
const NOT_A_JOB =
  /^(?:go (?!through\b|over\b|and\b)|(?:start|stop|finish|move|run|walk|return|close|open) (?:in|on|at|to|late|later|early|soon|home|back|again|next|this|from|around)\b|meet (?!with\b)|turn \d)/i;
/** What can come after time off. "Take the day off the rota" and "take the holiday rota" are jobs. */
const NOT_A_THING = String.raw`(?=[^\p{L}\d\s'’-]|$|[-–—]{2}| [-–—] | \(| (?:and|but|or|so|then|soon|again|early|late|later|today|tomorrow|in|on|at|by|before|after|until|once|when|while|with|without|for|because|since|as|if|during|over|around|together|instead|(?:this|next) (?:\p{L}{1,20} )?(?:day|week|weekend|month|term|year|time|spring|summer|autumn|winter|${DAY}|${MONTH}))(?![\p{L}\d])| to (?!(?:the|a|an|our|my|your|his|her|their) ))`;
const A_FEW = String.raw`(?:a|an|the|some|any|his|her|their|my|our|this|next|another|few|couple|lot|bit|rest|all|most|much|more|of|whole|entire|full|half|extra|long|first|last|one|two|three|four|five|six|ten|\d{1,2}|nice|well|earned|deserved|much-needed|well-earned|well-deserved|unpaid)`;
const DAYS = String.raw`(?:time|hours?|mornings?|afternoons?|evenings?|nights?|days?|weeks?|weekends?|months?|terms?|semesters?|years?|(?:${CALENDAR}|${DAY}|${MONTH})(?: (?:and|to|or) (?:${CALENDAR}|${DAY}|${MONTH}))?(?: (?:morning|afternoon|evening))?|the \d{1,2}(?:st|nd|rd|th))`;
/** "Take some time off to rest", "take Friday off", but not "take Friday off the rota". */
const TIME_OFF = String.raw`take (?:${A_FEW} ){0,5}${DAYS} off(?:(?= (?:work|school|college|sick)(?![\p{L}\d'’-]))|(?= from (?!(?:the|our|your|this|that) \p{L}))|${NOT_A_THING})`;
/** "Take a holiday", "take two weeks' leave", but not "take the holiday rota". */
const HOLIDAY = String.raw`take (?:(?:a|an|some|the|her|his|their|my|our) )?(?:(?:\S{1,12} )?(?:days?|weeks?|months?)['’]?s?(?: of)? )?(?:(?:nice|well|short|long) ){0,2}(?:(?!(?:over|on|up|out|down|off) )[^\s,;:]{1,30} )?(?:holidays?|break|leave|sabbatical|gap year)(?:(?= from (?!\d))|${NOT_A_THING})`;
/** Personal news, not a job: time off, or something that happens in someone's life. "Get better quotes" is a job. */
const PERSONAL_NEWS = new RegExp(
  `^(?:${TIME_OFF}|${HOLIDAY}|(?:get (?:married|engaged(?! (?:with|in))|divorced|better|home|there)|move (?:house|home))(?:(?= from )|${NOT_A_THING}))`,
  "iu",
);
/** "Start work", "finish school", "start her new job". What comes after says whether it's news. */
const WORK_OR_SCHOOL =
  /^(?:start|finish) (?:work|school|college|uni|university|(?:(?:a|the|his|her|their|my) )?(?:new (?:job|role|school)|(?<=(?:his|her|their|my) )new course|(?:maternity|paternity|parental) leave))(?![\w'’-])/i;
const A_DATE = String.raw`(?:${WHEN}|${DAY} (?:the )?\d{1,2}(?:st|nd|rd|th)|(?:the )?(?:first|second|third) of ${MONTH}|time)(?=$| (?:and|but|or|so|to|at|in|on|with|for|from|after|before|because|as|if|when|while|then|again|morning|afternoon|evening|night)(?!\p{L}))`;
/** "Start work next week on the posters". Not "start work on the 3rd of May". */
const ON_SOMETHING = new RegExp(String.raw`(?<!\p{L})on (?!${A_DATE})`, "iu");
const SOME_DAY = new RegExp(
  String.raw`^(?:(?:again|early|earlier|late|later|soon|properly) ?){0,2}(?:$|(?:(?:on|in|at|by|from|before|after|until) )?(?:${A_DATE}|\d|(?:the )?(?:new year|spring|summer|autumn|winter|easter|christmas|holidays)(?!\p{L})|(?:a|\p{L}{1,10}|\d{1,2}) (?:days|weeks?|months?)(?:$| time))|(?:and|but) )`,
  "iu",
);
const MAYBE_SOME_DAY = /^(?:in|at|by|from|before|after|until|when|with|this|next)\b/i;

/** Is this someone's own news? "Maybe" when it could as well be a job: "start work in the garden". */
function readNews(text: string): "yes" | "maybe" | "no" {
  if (PERSONAL_NEWS.test(text)) return "yes";
  const start = WORK_OR_SCHOOL.exec(text);
  // For a group that runs courses, "start the new course in May" is work.
  if (!start) return /^(?:start|finish) (?:(?:a|the) )?new course (?:on|in|at|this|next|from|before|after)\b/i.test(text) ? "maybe" : "no";
  const after = text.slice(start[0].length).replace(", on ", " on ").split(/[.,;:!?()]/, 1)[0]!;
  if (after && !after.startsWith(" ")) return "no";
  const when = after.trim();
  if (ON_SOMETHING.test(when)) return "no";
  return SOME_DAY.test(when) ? "yes" : MAYBE_SOME_DAY.test(when) ? "maybe" : "no";
}

/** What people do in their own time, or what tells us more about it: "and be back on Monday", "to see family". */
const OWN_TIME = words(`
  back rest relax recover recharge sleep travel fly spend celebrate study camp ski care come return stay visit walk run train
  move think look talk practice practise take`);
/** Words after a comma or "and" that don't start a job: "and the week after", "off, sadly". */
const TELLS_MORE = words(`
  maybe possibly perhaps probably hopefully thanks thank sorry not only even half most week weeks day days month months
  morning afternoon evening on in at by from for with without after before until during because since as if when while though although
  unless which where who she they it's someone somebody everyone everybody all his her their our your starting including returning leaving likely sometime somewhere early late`);
const GET_REST = /^get (?:(?:some|a bit of|more|enough|plenty of|a little) )?(?:rest|sleep|(?:fresh )?air|sun|better|well|away|home|back|married)(?![\w'’-])/i;
const OWN = words("his her their my");

const mayBeAJob = (token: Token | undefined) =>
  token !== undefined && (isVerb(token) || (token.word.length > 2 && LOWER_WORD.test(token.word) && !NOT_ACTIONS.has(token.lower) && !OWN_TIME.has(token.lower)));

/** Who, when and why, beside someone's own news. With only these, there is nothing to do in the line. */
const PLAIN = words(`
  a an the some any this that these those next last first second third all most rest more much few couple lot bit of whole half other
  one two three four five six ten both every each same again too also only just then so and or but plus
  on in at by from to for with without after before until till during over around since as when while because if though although once about
  he she they i it it's he's she's is are was be been being will would can could should has have had having need needs wants want
  not back off out away home here there abroad together alone early earlier late later soon now ago long least
  day days week weeks weekend weekends month months year years hour hours morning mornings afternoon afternoons evening evenings night
  nights noon midnight term terms semester time date today tomorrow tonight yesterday spring summer autumn winter easter christmas new
  holiday holidays break leave maybe possibly perhaps probably likely hopefully sadly unfortunately finally thanks thank you sorry everyone
  go going come coming get getting take taking return returning stay staying see seeing visit visiting look looking spend spending move
  moving rest resting relax recover recharge sleep travel travelling fly flying hiking camping skiing swimming celebrate study studying care caring attend start finish
  end good better well tired ill sick unwell poorly busy exhausted nice little
  work school college uni university house family friend friends kids children baby parents mum mom dad mother father sister brother
  partner wife husband son daughter grandma grandad doctor dentist hospital appointment surgery operation wedding funeral birthday
  anniversary honeymoon exam exams revision health personal reasons sun sea beach air fresh sabbatical course job
  ok okay right alright fine that's must`);
/** "Her best friend's wedding": these have another word behind them. */
const HER_BIG = words("best old big older younger little final own new dear next first last whole");
const A_DAY = new RegExp(`^(?:${DAY}|${MONTH})s?$`, "i");
/** "But will attend the course", "and her sister will look after the house": everyday words, but it may be a job. */
const EVERYDAY_JOB = /^(?:attend|visit|see|start|finish|take|get|look after|care for) (?:the|our) (?:\S{1,20} )?(?:courses?|jobs?|work|house|school|college|university|uni)(?![\w'’-])/i;
/** What someone will do, unless it's only the reason: "so she can finish the course", "because she will". */
const WILL_DO = words("will can should must shall");
const REASONS = words("because since as if when until");
/** "Don't worry", "don't know when she's back": no one has to do anything. */
const NO_MATTER = words("worry panic mind know think ask");

/** "And won't send the slides" says what doesn't happen. "Don't forget the slides" and "never let them slip" ask for something. */
function refuses(tokens: Token[], i: number): boolean {
  const { lower } = tokens[i]!;
  if (!/^(?:not|never|cannot)$|n't$/.test(lower)) return false;
  const after = skipFillers(tokens, i + 1);
  const next = tokens[tokens[after]?.lower === "to" ? after + 1 : after]?.lower ?? "";
  if (/^(?:forget|forgetting|let|letting)$/.test(next)) return false;
  // "We mustn't leave the desk empty", "we should not leave it". "She mustn't travel" is about her.
  const must = ["must", "should"].includes(tokens[i - 1]?.lower ?? "") ? i - 1 : /^(?:mustn't|shouldn't)$/.test(lower) ? i : -1;
  if (must >= 0) return ["he", "she"].includes(tokens[must - 1]?.lower ?? "");
  // "Don't leave the desk empty" is an order. In "they don't work on Fridays", someone comes first.
  const order = (["don't", "never"].includes(lower) && startsClause(tokens, i)) || (lower === "not" && tokens[i - 1]?.lower === "do" && startsClause(tokens, i - 1));
  return !order || NO_MATTER.has(next);
}

/** Is this only about when and why, from one token to another? Names of people we know never are. */
function isPlain(tokens: Token[], from: number, to: number, people: People): boolean {
  let refused = false;
  let reason = false;
  for (let i = from; i < to; i += 1) {
    const { word, lower, raw } = tokens[i]!;
    const before = tokens[i - 1]?.lower ?? "";
    const mine = OWN.has(before) || (OWN.has(tokens[i - 2]?.lower ?? "") && (HER_BIG.has(before) || before.endsWith("'s")));
    // "To Spain", "at Hillside".
    const place = looksLikeName(word) && ["to", "in", "at", "from", "around", "near"].includes(before);
    const unpaid = before === "without" && ["pay", "notice"].includes(lower);
    const plain = !word || unpaid || (lower === "do" && tokens[i + 1]?.lower === "not") || PLAIN.has(lower) || OWN.has(lower) || /^\d/.test(word) || A_DAY.test(word) || mine || place;
    if (refuses(tokens, i)) refused = true;
    if (REASONS.has(lower) || (lower === "so" && PRONOUNS_OR_I.has(tokens[i + 1]?.lower ?? "") && ["can", "could"].includes(tokens[i + 2]?.lower ?? ""))) reason = true;
    const does = WILL_DO.has(lower) || (lower === "to" && ["needs", "need", "has", "have"].includes(before));
    if (does && !reason && !refused) {
      const verb = skipFillers(tokens, i + 1);
      const what = tokens.slice(verb, Math.min(verb + 6, to)).map((t) => t.raw).join(" ");
      if (EVERYDAY_JOB.test(what) && readNews(what) !== "yes") return false;
    }
    if (!refused && !plain) return false;
    if (people.known.has(lower)) return false;
    if (/[,;:.!?–—]$/.test(raw) || ["and", "but", "so", "then"].includes(lower)) refused = false;
    if (/[,;:.!?–—]$/.test(raw) || ["and", "but", "then"].includes(lower)) reason = false;
  }
  return true;
}

interface Job {
  verb: number;
  sure: boolean;
  /** Someone's news, and we read no job of theirs. What comes from this token on may still hold one. */
  after?: number;
  /** We can't tell whose job it is, and the person who is away shouldn't get it by mistake. */
  nobody?: true;
}

/**
 * Where the job starts. "Take Friday off and send the slides on Monday" still has a job in it. If there may be one
 * we can't read ("and bake the cakes"), the whole line stays. If neither, `after` says where the news ends, and
 * `readCommitments` looks at what is left once every other job is known. With `plan`, starting work may be the plan
 * rather than news: "the painters will start work on Monday". The caller checks NOT_A_JOB, because "I'll go to the shop" does count.
 */
function readJob(text: string, tokens: Token[], verb: number, people: People, plan = false): Job {
  const from = tokens[verb]!.start;
  const rest = text.slice(from, from + 200);
  const news = readNews(rest);
  if (news === "no") return { verb, sure: true };
  if (news === "maybe" || (plan && WORK_OR_SCHOOL.test(rest))) return { verb, sure: false };
  const whole: Job = { verb, sure: false, nobody: true };
  const end = from + (PERSONAL_NEWS.exec(rest) ?? WORK_OR_SCHOOL.exec(rest))![0].length;
  const joins = (n: number) => /[,;:–—-]$/.test(tokens[n - 1]!.raw) || ["and", "then", "but", "so", "plus"].includes(tokens[n]!.lower);
  let tail = verb + 1;
  while (tokens[tail] && tokens[tail]!.start < end) tail += 1;
  let first = true;
  for (let j = tail; j < tokens.length && j < verb + 40; j += 1) {
    if (["because", "since", "as", "if", "when", "until"].includes(tokens[j]!.lower)) first = false;
    // "With Bo to run the stall" is for Bo.
    const purpose = first && tokens[j]!.lower === "to" && isPlain(tokens, tail, j, people);
    if (!purpose && !joins(j)) continue;
    // Once something else has been said, "and send the slides" may be for someone else.
    if (!isPlain(tokens, tail, j, people)) break;
    if (!purpose) first = false;
    let next = j;
    while (["and", "then", "but", "so", "plus", "to", ""].includes(tokens[next]?.lower ?? "x")) next += 1;
    // "Off, please cover the desk" asks someone else.
    if (tokens[next]?.lower === "please" && isVerb(tokens[next + 1])) break;
    // So does "off, do not forget the bins".
    if (tokens[next]?.lower === "do" && tokens[next + 1]?.lower === "not") break;
    next = skipFillers(tokens, next);
    const promised = readPromise(tokens, next);
    if (promised) next = promised.verb;
    const word = tokens[next];
    if (!word) break;
    const more = text.slice(word.start, word.start + 200);
    const object = tokens[next + 1]?.lower;
    const ends = object === undefined || /[.,;:!?]$/.test(word.raw);
    if (mayBeAJob(word) && !(!promised && !isVerb(word) && (TELLS_MORE.has(word.lower) || word.lower.endsWith("ly") || ends))) {
      // "To visit family", "to finish her thesis", "and get some rest". Not "to run the stall".
      const own = OWN_TIME.has(word.lower) && !["the", "our"].some((w) => w === object || w === tokens[next + 2]?.lower);
      if (GET_REST.test(more) || NOT_A_JOB.test(more) || readNews(more) !== "no" || (purpose && (ends || own || OWN.has(object)))) continue;
      return isVerb(word) && !ends ? { verb: next, sure: promised?.kind === "will" } : whole;
    }
  }
  // "And the volunteers will bake", "while Bo covers the desk", "the slides to be sent by Bo".
  return { ...whole, after: tail };
}

/** Words that only lead up to the next job: "so we agreed that" Bo will cover the desk. */
const LEADS_UP = words(`
  and but so then or plus also while for with that we i you all everyone it he she they need needs want wants have has had ask asked agreed decided
  think guess reckon hope hopefully said please can could will okay ok`);

/** Is there more between someone's news and the next job than when, why, and the words that lead up to that job? */
function saysMore(tokens: Token[], from: number, to: number, people: People, atEnd: boolean): boolean {
  let end = Math.min(to, from + 60);
  if (!atEnd && end === to) {
    while (end > from && (!tokens[end - 1]!.word || LEADS_UP.has(tokens[end - 1]!.lower) || people.known.has(tokens[end - 1]!.lower))) end -= 1;
  }
  return !isPlain(tokens, from, end, people);
}

/** "You must find it hard" and "you must think we're slow" are guesses about someone. */
const MUST_BE_SO = /^(?:think (?!of\b|about\b|up\b|through\b)|find (?:it|this|that|them|us|me) (?:(?:so|very|really|quite|all|a bit|pretty) )?(?:hard|easy|difficult|strange|odd|funny|boring|confusing|frustrating|tiring|exhausting|annoying|useful|helpful|interesting)\b|get (?:very |so |really )?(?:tired|bored|lonely|cold|hungry|busy)(?=[^\w\s'’-]|$| (?:of|in|at|on|by|out|with|when|if|after|sometimes|too|and|waiting|sitting|standing|doing)\b))/i;

/** "Ana said she", "Bo told us that he": returns where "will" should be. */
function readSaid(tokens: Token[], i: number): { next: number; pronoun: string } | null {
  let j = i;
  if (["has", "have"].includes(tokens[j]?.lower ?? "")) j += 1;
  j = skipFillers(tokens, j);
  const said = tokens[j]?.lower ?? "";
  if (!SAID.has(said)) return null;
  j += 1;
  if (said === "told") {
    if (!["me", "us", "everyone"].includes(tokens[j]?.lower ?? "")) return null;
    j += 1;
  }
  if (tokens[j]?.lower === "that") j += 1;
  const pronoun = tokens[j]?.lower ?? "";
  return PRONOUNS.has(pronoun) ? { next: j + 1, pronoun } : null;
}

/** "Unfortunately, you need to ...", "first you need to ...": these open a sentence, and aren't people. */
const OPENERS = words(`
  so and but then also now next today tomorrow tonight first second third fourth fifth last however otherwise instead anyway
  besides meanwhile therefore overall plus sometimes often always usually later still afterwards afterward beforehand
  indeed listen look oh ah hmm sorry again thus hence perhaps maybe soon once twice thereafter furthermore moreover
  nevertheless nonetheless though although alternatively apparently remember note yes no ok okay right well sure
  honestly welcome congratulations congrats`);
/** Openers only with a comma: "Folks, you need to ...", not "folks you need to call". */
const CALLS_OUT = words("folks guys friends team everyone everybody all");
const NAMES_IN_LY = words("ally beverly billy carly cicely elly emily holly kelly kimberly lily milly molly nelly polly reilly sally tilly willy");
const opensSentence = (word: string) => OPENERS.has(word) || (word.endsWith("ly") && !NAMES_IN_LY.has(word));
/** "Send me the form", "send the form to us". */
const FOR_ME = /^\S+ (?:\S+ ){0,4}(?:me|us)(?![\w'’])/i;
/** "To join, you need to pay" and "when you arrive, you need to sign in" are rules, not tasks. */
const RULE_FOR = words("to if when whenever once unless where wherever");

/** "You need to send me the form", "Pia, you'll need to choose a part", "you must sign it by Friday". */
function readYouNeed(text: string, tokens: Token[], people: People, i: number, addressed: { who: string; next: number; known: boolean } | null): { job: Job; signal: Omit<Signal, "title"> } | null {
  const before = tokens[i - 1];
  const comma = before !== undefined && /[,:;)–—-]$/.test(before.raw);
  const opener = !before || comma || /^(?:so|and|but|then|also|now|today|tomorrow)$/.test(before.lower) || (i === 1 && opensSentence(before.lower));
  // Without a comma it has to be someone we know: "everything you need to bring" is about things.
  const named = addressed?.next === i && (addressed.known || (comma && !opensSentence(addressed.who.toLowerCase()) && !CALLS_OUT.has(addressed.who.toLowerCase())));
  if ((!opener && !named) || RULE_FOR.has(tokens[0]!.lower) || text.endsWith("?")) return null;
  let need = i + 1;
  if (tokens[need]?.lower === "will") need += 1;
  while (FILLERS.has(tokens[need]?.lower ?? "")) need += 1;
  const must = tokens[need]?.lower === "must";
  if (!must && (tokens[need]?.lower !== "need" || tokens[need + 1]?.lower !== "to")) return null;
  const first = skipFillers(tokens, need + (must ? 1 : 2));
  if (!isVerb(tokens[first]) || (must && MUST_BE_SO.test(text.slice(tokens[first]!.start, tokens[first]!.start + 60)))) return null;
  if (NOT_A_JOB.test(text.slice(tokens[first]!.start, tokens[first]!.start + 60))) return null;
  const job = readJob(text, tokens, first, people);
  const { verb } = job;
  const rest = text.slice(tokens[verb]!.start, tokens[verb]!.start + 200);
  const who = named ? addressed.who : null;
  // Without a name, a deadline or "send me", it may be advice for anyone who reads it.
  const meant = who !== null || FOR_ME.test(rest) || DEADLINE.test(rest);
  return {
    job,
    signal: {
      who,
      confidence: meant && job.sure ? "medium" : "low",
      reason: who ? `It says ${who} needs to do it.` : meant ? "It says you need to do it." : "It says you need to do it, but it could be general advice.",
      firm: false,
    },
  };
}

const BESIDE_NEWS = "It says someone is away, and there may be something to do beside that.";

/** "Priya to send the deck", "we agreed that Sam will book a room and I'll email the speakers". */
function readCommitments(text: string, tokens: Token[], people: People, speaker: string | null): Signal[] {
  let hits: Array<{ from: number; verb: number; signal: Omit<Signal, "title">; title?: string }> = [];
  /** Someone's news, and where it ends. What comes after it may be a job too. */
  const news: Array<{ hit: (typeof hits)[number]; after: number }> = [];
  const add = (job: Job, hit: (typeof hits)[number]) => {
    const signal = job.nobody
      ? { ...hit.signal, who: null, away: hit.signal.who, nobody: true, reason: BESIDE_NEWS }
      : hit.signal;
    if (job.after !== undefined) news.push({ hit: { ...hit, signal }, after: job.after });
    else hits.push({ ...hit, signal });
  };
  const topic = tokens.slice(0, 4).findIndex((t) => t.raw.endsWith(":"));
  const subject = readOwner(tokens, topic + 1, people);
  for (let i = 0; i < tokens.length; i += 1) {
    const lower = tokens[i]!.lower;
    // "@pia you need to" has no comma.
    const named = lower === "you" && subject?.next === i;
    if (!(named || startsClause(tokens, i)) || (i > 0 && hits[hits.length - 1]?.verb === i - 1)) continue;
    const asked = i > 0 && ["asked", "ask", "need", "needs", "for", "want", "wants"].includes(tokens[i - 1]!.lower);

    if (lower === "you") {
      const need = readYouNeed(text, tokens, people, i, subject);
      if (!need) continue;
      add(need.job, { from: i, verb: need.job.verb, signal: need.signal });
      i = need.job.verb;
      continue;
    }

    const me = lower === "i" || (lower === "me" && !asked);
    if (me || lower === "we" || PRONOUNS.has(lower)) {
      const promise = readPromise(tokens, i + 1);
      if (!promise || (promise.kind === "to") !== (lower === "me") || !isVerb(tokens[promise.verb])) continue;
      if (PRONOUNS.has(lower) && (hits.length > 0 || promise.kind !== "will")) continue;
      const job: Job = promise.kind === "to" ? { verb: promise.verb, sure: true } : readJob(text, tokens, promise.verb, people, !me);
      const who = me ? speaker : null;
      const soft = promise.kind === "should" || promise.kind === "can";
      const confidence = soft || !job.sure || PRONOUNS.has(lower) ? "low" : who ? "high" : "medium";
      const reason = soft
        ? promise.kind === "can" ? "Someone offers to do it, but it isn't settled." : "Someone suggests doing it, but it isn't settled."
        : who ? `${who} says they will do it.`
        : me ? "Someone says they will do it."
        : lower === "we" ? "The group says it will do it, but not who." : "It says someone will do it, but not who.";
      add(job, { from: i, verb: job.verb, signal: { who, confidence, reason, firm: me && !soft && job.sure } });
      i = job.verb;
      continue;
    }

    if (["someone", "somebody", "everyone", "everybody", "all"].includes(lower)) {
      // "All to read the plan", "all trustees to read the plan".
      const promise = readPromise(tokens, lower === "all" && tokens[i + 2]?.lower === "to" ? i + 2 : i + 1);
      if (!promise || promise.kind === "can" || !isVerb(tokens[promise.verb]) || tokens[i - 1]?.lower === "for") continue;
      hits.push({ from: i, verb: promise.verb, signal: { who: null, confidence: "medium", reason: "It asks for someone to do it, but not who.", firm: false } });
      i = promise.verb;
      continue;
    }

    // "Joel is comparing quotes and will pick one": the name comes earlier.
    // Not after their time off: "Ana will take Friday off, Bo is on the desk and will open up".
    const carried = lower === "will" && news.length === 0 && tokens[i - 1]?.lower === "and" && !people.known.has("will") && subject;
    const owner = carried ? { ...subject, next: i } : readOwner(tokens, i, people);
    if (!owner || (asked && lower === "the")) continue;
    // "Ana said she will chase them".
    const said = readSaid(tokens, owner.next);
    if (said) {
      const would = tokens[said.next]?.lower === "would";
      const promise = would ? { verb: skipFillers(tokens, said.next + 1), kind: "will" } : readPromise(tokens, said.next);
      const verb = promise?.kind === "will" ? tokens[promise.verb] : undefined;
      const job = verb && isVerb(verb) && !NOT_A_JOB.test(text.slice(verb.start, verb.start + 60)) ? readJob(text, tokens, promise!.verb, people) : null;
      // "Has Ana said she will send them?" asks for nothing, but "she will take Friday off, who will cover the desk?" may.
      if (job && (job.after !== undefined || !text.endsWith("?"))) {
        // One person and "they" could be about someone else.
        const sure = owner.known && !would && (said.pronoun !== "they" || / and |^the /.test(owner.who));
        add(job, { from: i, verb: job.verb, signal: { who: owner.who, confidence: !job.sure ? "low" : sure ? "high" : "medium", reason: `It says ${owner.who} will do it.`, firm: job.sure } });
      }
      // Either way, "she will" has been read.
      i = job?.verb ?? promise?.verb ?? said.next;
      continue;
    }
    const promise = readPromise(tokens, owner.next);
    const verb = promise ? tokens[promise.verb] : undefined;
    // For someone we know is a person, any verb will do. Otherwise it has to be one people hand out.
    const anyVerb = owner.known && !asked && promise?.kind !== "can";
    const fits = isVerb(verb) || (anyVerb && verb !== undefined && verb.word.length > 2 && LOWER_WORD.test(verb.word) && !NOT_ACTIONS.has(verb.lower));
    if (!promise || !fits) continue;
    // "Ana to take Friday off" was written down as something to do.
    const job: Job = promise.kind === "to" ? { verb: promise.verb, sure: true } : readJob(text, tokens, promise.verb, people, true);
    const soft = promise.kind === "should" || promise.kind === "can";
    add(job, {
      from: i,
      verb: job.verb,
      signal: {
        who: owner.who,
        confidence: soft || !job.sure ? "low" : owner.known || promise.kind === "to" ? "high" : "medium",
        reason: soft ? `It suggests ${owner.who} could do it, but it isn't settled.` : `It says ${owner.who} will do it.`,
        firm: !soft && job.sure,
      },
    });
    i = job.verb;
  }
  if (news.length > 0) {
    // "Ana will take Friday off, please cover the desk".
    const request = hits.length === 0 ? readRequest(text, tokens, people) : null;
    if (request) hits.push({ from: request.from, verb: request.verb, signal: request.signal, title: request.signal.title });
    // Each job runs on to the next one, so only what stands between the news and the next job can get lost.
    const starts = [...hits, ...news.map((n) => n.hit)].map((hit) => hit.from).sort((a, b) => a - b);
    let next = 0;
    for (const { hit, after } of news) {
      while (next < starts.length && starts[next]! < after) next += 1;
      if (saysMore(tokens, after, starts[next] ?? tokens.length, people, next === starts.length)) hits.push(hit);
    }
    hits = hits.sort((a, b) => a.from - b.from);
  }
  return hits
    .map(({ verb, signal, title }, n) => ({
      ...signal,
      // "Ana said she will send the slides, and that Bo will print them".
      title: title ?? (n + 1 < hits.length ? text.slice(tokens[verb]!.start, tokens[hits[n + 1]!.from]!.start).replace(/ (?:and|but) that $/, "") : text.slice(tokens[verb]!.start)),
    }))
    // "I need to call the printer, I'll do that today" is one task. "We will meet again in May" is none.
    .filter((signal) => !/^(?:do|get) (?:it|that|this|so)\b(?! (?:from|to|into|with)\b).{0,30}$|^meet (?:again|on|at|in|next)\b/i.test(signal.title));
}

/** "Let the kitchen know" is something to do. "Let me know" and "let the games begin" aren't, unless they're given to someone. */
const LET_BE = /^let (?:(?:me|us|you)\b|(?!.{0,80}\bknow\b))/i;
const NOT_REQUESTS = words("see find note do contact visit get keep go accept");
const YOU = words("you someone somebody anyone everyone everybody");
/** "Let's get started", "let's move on". "Can we get a quote" is more than that. */
const SMALL_TALK = /^(?:(?:go|have|start|move|see|take|talk|stop|wrap)\b|get (?:started|going|moving|back|into|to|on|this|it|that)\b)/i;

/** "sending" to "send", "making" to "make", "booking" to "book", when it's something people ask for. */
function plainVerb(token: Token | undefined): string | null {
  const stem = /^([a-z]{2,20})ing$/.exec(token?.lower ?? "")?.[1];
  return stem ? [stem, `${stem}e`, stem.slice(0, -1)].find((verb) => VERBS.has(verb)) ?? null : null;
}

/** "Can you send the file?", "Please review", "Don't forget to book the room", "Let's". */
function readRequest(text: string, tokens: Token[], people: People): { from: number; verb: number; signal: Signal } | null {
  for (let i = 0; i < tokens.length; i += 1) {
    if (!startsClause(tokens, i) && !["please", "if", "any"].includes(tokens[i]!.lower)) continue;
    let j = i;
    let who: string | null = null;
    const addressed = readOwner(tokens, i, people);
    if (addressed && (/[,:–—-]$/.test(tokens[addressed.next - 1]!.raw) || tokens[i]!.raw.startsWith("@") || tokens[addressed.next + 1]?.lower === "you")) {
      who = addressed.who;
      j = addressed.next;
    }
    const at = (n: number) => tokens[j + n]?.lower ?? "";
    let verb = -1;
    const asked = readOwner(tokens, j + 1, people);
    let suggestion = false;
    let reason = "";
    let plain: string | null = null;
    if (i === 0 && at(0) === "need" && at(1) === "to") [verb, reason] = [skipFillers(tokens, j + 2), "It says this needs doing, but not who will do it."];
    else if (["can", "could", "would", "will"].includes(at(0)) && YOU.has(at(1))) {
      const ask = skipFillers(tokens, j + 2);
      const able = tokens[ask]?.lower === "be" && tokens[ask + 1]?.lower === "able";
      verb = able ? skipFillers(tokens, ask + 3) : ask;
      if (tokens[ask]?.lower === "mind") {
        verb = skipFillers(tokens, ask + 1);
        plain = plainVerb(tokens[verb]);
      }
    } else if (["can", "could"].includes(at(0)) && asked?.known) [verb, who] = [skipFillers(tokens, asked.next), asked.who];
    // "Please could the finance team check ...", "I'd be grateful if you could check ...".
    else if (["can", "could"].includes(at(0)) && tokens[j - 1]?.lower === "please" && at(1) !== "i") verb = [2, 3, 4, 5].map((n) => j + n).find((n) => isVerb(tokens[n])) ?? -1;
    else if (at(0) === "if" && YOU.has(at(1)) && at(2) === "could") verb = skipFillers(tokens, j + 3);
    else if (at(0) === "any" && at(1) === "chance" && YOU.has(at(2)) && ["can", "could"].includes(at(3))) verb = skipFillers(tokens, j + 4);
    else if (at(0) === "please" && !NOT_REQUESTS.has(tokens[skipFillers(tokens, j)]?.lower ?? "")) verb = skipFillers(tokens, j);
    else if (["remember", "reminder"].includes(at(0)) && at(1) === "to") verb = skipFillers(tokens, j + 2);
    else if (["don't", "dont"].includes(at(0)) && at(1) === "forget" && at(2) === "to") verb = skipFillers(tokens, j + 3);
    else if (["make", "be"].includes(at(0)) && at(1) === "sure" && ["to", "you"].includes(at(2))) verb = skipFillers(tokens, j + 3);
    else if (at(0) === "let's" || at(0) === "lets") [verb, suggestion] = [skipFillers(tokens, j + 1), true];
    else if (at(0) === "can" && at(1) === "we" && tokens[skipFillers(tokens, j + 2) + 1]) [verb, suggestion] = [skipFillers(tokens, j + 2), true];
    if (verb < 0 || !(plain || isVerb(tokens[verb])) || (suggestion && SMALL_TALK.test(text.slice(tokens[verb]!.start, tokens[verb]!.start + 40)))) continue;
    const signal: Signal = {
      title: plain ? plain + text.slice(tokens[verb]!.start + tokens[verb]!.word.length) : text.slice(tokens[verb]!.start),
      who,
      confidence: suggestion ? "low" : "medium",
      reason: reason || (suggestion ? "Someone suggests doing it, but it isn't settled." : who ? `It asks ${who} to do it.` : "It asks someone to do it."),
      firm: false,
    };
    return { from: i, verb, signal };
  }
  return null;
}

/** "Priya: ", "Priya - ", "[Priya] ", "@priya " or "All: " at the start of a line in a list. */
function readOwnerInFront(tokens: Token[], people: People): { who: string | null; next: number; known: boolean } | null {
  if (/^(?:all|everyone|everybody|team):$/i.test(tokens[0]?.raw ?? "")) return { who: null, next: 1, known: true };
  const owner = TOPICS.has(tokens[0]?.lower ?? "") ? null : readOwner(tokens, 0, people);
  if (!owner) return null;
  const last = tokens[owner.next - 1]!.raw;
  if (/[:–—-]$/.test(last) || tokens[0]!.raw.startsWith("@") || (tokens[0]!.raw.startsWith("[") && /\]:?$/.test(last))) return owner;
  return /^[-–—:]$/.test(tokens[owner.next]?.raw ?? "") ? { ...owner, next: owner.next + 1 } : null;
}

/** "Send the report", or "Priya: send the report" in a list. */
function readInstruction(text: string, tokens: Token[], people: People, inList: boolean): Signal | null {
  if (tokens[0]?.lower === "please") return null;
  const owner = inList ? readOwnerInFront(tokens, people) : null;
  const who = owner?.who ?? null;
  // "Design: choose the poster colour": the first word says what it's about.
  const about = !owner && tokens[0]?.raw.endsWith(":") ? 1 : 0;
  if (about && NEWS.has(tokens[0]!.lower)) return null;
  let i = skipFillers(tokens, owner?.next ?? about);
  // "Will send comments", in someone's own list.
  if (inList && ["will", "to"].includes(tokens[i]?.lower ?? "")) i = skipFillers(tokens, i + 1);
  const verb = tokens[i];
  const next = tokens[i + 1];
  if (!isVerb(verb) || !next || /[:.,–—]$/.test(verb!.raw)) return null;
  // "Do you need to book?" is a question.
  if (verb!.lower === "do" && ["i", "we", "you", "they"].includes(next.lower)) return null;
  if (AFTER_A_NOUN.has(next.lower) && (next.lower !== "from" || NOUNS_TOO.has(verb!.lower))) return null;
  if (NOUNS_TOO.has(verb!.lower) && verb!.lower !== "look" && (next.lower === "for" || (next.lower === "with" && !inList))) return null;
  // "Call with the funder went well" tells us something. "Call the funder" asks for something.
  const statement = tokens.some((t) => STATEMENT.has(t.lower));
  const clear = !NOUNS_TOO.has(verb!.lower) || ARTICLES.has(next.lower) ||
    (!statement && (AFTER_A_VERB.has(next.lower) || CAPITAL_OR_NUMBER.test(next.word)));
  if (!clear && (!inList || statement || next.raw.endsWith(":"))) return null;
  const title = text.slice(verb!.start);
  // "Have a look at the photos, they're lovely" is only a remark. A date, or "and tell me", makes it more.
  if (verb!.haveALook && !inList && !DEADLINE.test(title.slice(0, 2_000)) &&
    !tokens.some((t, n) => t.lower === "and" && isVerb(tokens[n + 1]) && !NOUNS_TOO.has(tokens[n + 1]!.lower))) return null;
  if (who) return { title, who, confidence: "high", reason: `It gives this to ${who}.`, firm: true };
  if (!inList) return { title, who, confidence: "low", reason: "It reads like an instruction, but it's in the middle of the text.", firm: false };
  return clear
    ? { title, who, confidence: "medium", reason: "It reads like something to do, but it isn't under a to-do heading.", firm: false }
    : { title, who, confidence: "low", reason: "It could be something to do, or just a note.", firm: false };
}

const PARTICIPLES = words("written sent done made built redone rewritten chosen drawn taken given set cut put found paid bought");

/** "The budget still needs to be approved." */
function readNeed(text: string, tokens: Token[]): Signal | null {
  for (let i = 1; i + 2 < tokens.length; i += 1) {
    if (!["needs", "need", "has", "have"].includes(tokens[i]!.lower) || tokens[i + 1]!.lower !== "to" || tokens[i + 2]!.lower !== "be") continue;
    const word = tokens[skipFillers(tokens, i + 3)]?.lower ?? "";
    if (word.endsWith("ed") || PARTICIPLES.has(word)) {
      return { title: text, who: null, confidence: readDue(text) ? "medium" : "low", reason: "It says this needs doing, but not who will do it.", firm: false };
    }
  }
  return null;
}

/** With `early`, a date without "by" only counts at the very start: "Tomorrow I'll ...". */
function readDue(text: string, early = false): string | null {
  const window = text.slice(0, 2_000);
  if (!MAYBE_A_DATE.test(window)) return null;
  const deadline = DEADLINE.exec(window);
  if (deadline) return deadline[1]!.replace(/^(?:on|the) /i, "");
  for (const timing of Array.from(window.matchAll(TIMING))) {
    const before = window.slice(Math.max(0, timing.index - 80), timing.index);
    if (early && timing.index > 0) break;
    // "The rota for next week" is due sooner than that.
    const theme = /\bfor $/i.test(before) && /^(?:this|next)/i.test(timing[0]);
    // "Before the meeting on 12 November" is a deadline after all.
    const deadline = /\bbefore [^.;]{1,60}$/i.test(before);
    if (!theme && AFTER_A_DATE.test(window.slice(timing.index + timing[0].length)) && (deadline || !DATE_OF_SOMETHING.some((pattern) => pattern.test(before)))) return timing[1] ?? timing[2]!;
  }
  return null;
}

/** "Deadline is 18 December." on its own, right after a task. */
const ONLY_A_DEADLINE = new RegExp(`^(?:the )?deadline(?: is|:)? (?:on )?(${WHEN})[.!]?$`, "iu");

/** Cuts text into sentences. Each keeps its place, so we can say which lines it came from. */
function sentences(text: string): Array<{ text: string; at: number }> {
  const out: Array<{ text: string; at: number }> = [];
  let from = 0;
  let bracket = -1;
  const push = (to: number) => {
    const part = text.slice(from, to);
    const trimmed = part.trim();
    if (trimmed) out.push({ text: trimmed, at: from + part.length - part.trimStart().length });
    from = to;
    bracket = -1;
  };
  for (let i = 0; i < text.length - 1; i += 1) {
    const c = text[i]!;
    if (c === "(") bracket = i;
    if (c === ")") bracket = -1;
    if (text[i + 1] !== " " || !".!?;".includes(c)) continue;
    // Not in the middle of an aside, unless the bracket was never closed.
    if (bracket >= 0 && i - bracket < 200) continue;
    const lastWord = text.slice(Math.max(from, i - 8), i).split(/[ (]/).pop()!;
    // "3. Hiring", but not "the demo is Thursday at 3. Can someone ..."
    const listNumber = /^\d{1,2}$/.test(lastWord) && text.slice(from, i).trim() === lastWord;
    if (c === "." && (listNumber || ABBREVIATION.test(lastWord))) continue;
    push(i + 1);
  }
  push(text.length);
  return out;
}

/** Which sentences are ticked off? A tick says nothing about the sentences before its own. */
function ticks(parts: Array<{ text: string }>): boolean[] {
  const ticked: boolean[] = [];
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    const { text } = parts[i]!;
    // "Book the band; pay the drummer ✅" is one sentence.
    ticked[i] = TICKED_OFF.test(text) || ONLY_A_TICK.test(parts[i + 1]?.text ?? "") || (text.endsWith(";") && ticked[i + 1] === true);
  }
  return ticked;
}

const sameWords = (s: string) => s.toLowerCase().replace(PUNCTUATION, " ").trim();
const cut = (s: string, max: number) => {
  if (s.length <= max) return s;
  const head = s.slice(0, max - 1);
  const space = head.lastIndexOf(" ");
  return `${head.slice(0, space > max / 2 ? space : max - 1).trimEnd()}…`;
};

function tidyTitle(text: string): string {
  let title = text
    .slice(0, 1_000)
    .replace(/\[([^[\]]{1,200})\]\([^()\s]{1,500}\)/g, "$1")
    .trim()
    .replace(/^["“'(]/, "");
  for (;;) {
    const shorter = title.replace(/(?:[.,;:!?"”–—-]| and| but| or)$/i, "").trimEnd();
    if (shorter === title) break;
    title = shorter;
  }
  return cut(title.charAt(0).toUpperCase() + title.slice(1), MAX_TITLE_CHARS);
}

// ---------------------------------------------------------------------------------------------
// Second pass: from lines to blocks

function headingKind(text: string, sure = false): Section["kind"] {
  const name = text.slice(0, 200).toLowerCase().replace(/’/g, "'").replace(HEADING_START, "").replace(/[ :.!]{1,3}$/, "");
  // "Next steps - January", "Action items: 12 Dec".
  const tries = [name, name.replace(DATE_IN_HEADING, "")];
  // "Action items: website", "Website: next steps", once we know it's a heading.
  if (sure) tries.push(name.split(/ ?[:(–—,]| - /)[0]!, TASKS_AT_END.exec(name)?.[1] ?? "");
  for (const part of tries) {
    if (TASK_HEADING.test(part)) return "task";
    if (CLOSED_HEADING.test(part) || FINISHED_HEADING.test(part)) return "closed";
    if (QUIET_HEADING.test(part)) return "quiet";
  }
  return "neutral";
}

/** "Next steps: website" with a list below it is that list's title. "TODO: website" is a task. */
function titlesList(text: string, people: People): boolean {
  const label = LIST_LABEL.exec(text);
  return label !== null && text.length <= 80 && readSignals(text.slice(label[0].length), people, null, true).length === 0;
}

/** Returns the heading's text and how deep it sits, or null. Lists and prose come back as null. */
function readHeading(text: string, next: string): { name: string; level: number } | null {
  const hashes = /^(#{1,6}) /.exec(text);
  if (hashes) {
    let name = text.slice(hashes[0].length, 200).trim();
    while (name.endsWith("#")) name = name.slice(0, -1);
    return { name: name.trim(), level: hashes[1]!.length };
  }
  if (text.length > 100) return null;
  const count = text.split(" ").length;
  if (/^(?:={3,}|-{3,})$/.test(next)) return { name: text, level: text ? 2 : 0 };
  if (text.length > 4 && text.startsWith("**") && /\*\*:?$/.test(text)) return { name: text.replace(/\*\*/g, ""), level: 6 };
  if (count <= 6 && headingKind(text) !== "neutral" && !/[.!?]$/.test(text)) return { name: text, level: 7 };
  if (ALL_CAPS.test(text) && !/[.!?]$/.test(text)) return { name: text, level: 6 };
  if (text.endsWith(":") && count <= 10) return { name: text, level: 8 };
  return null;
}

const CONNECTORS = words("the a an to of and or with for in on at by from that which our your their his her will is are be");

/**
 * Does this line carry on from the one before it? `wrapped` says the one before was full. `loose` means
 * people put one thing on each line here: a chat, or a list without bullets. `own` finds a task in this line alone.
 */
function carriesOn(previous: string, line: string, wrapped: boolean, loose: boolean, own: () => boolean): boolean {
  const last = previous.slice(previous.lastIndexOf(" ") + 1).toLowerCase();
  if (LOWER_START.test(line)) {
    return wrapped || !loose || last.endsWith(",") || (CONNECTORS.has(last) && !own()) || (CONNECTORS.has(line.split(" ", 1)[0]!) && !/^(?:the|an?) /.test(line));
  }
  if (/[.!?:;]$/.test(previous)) return false;
  return (CONNECTORS.has(last) && !(loose && own())) || (wrapped && !own());
}

const allTicked = (text: string) => TICKED_OFF.test(text) && ticks(sentences(text)).every(Boolean);

const withoutMarks = (line: string) => line.replace(/\*\*|`/g, "");

function toBlocks(lines: string[], people: People): Block[] {
  const blocks: Block[] = [];
  const plain = (): Section => ({ kind: "neutral", name: null, level: 0, hasItems: false, hasLines: false, spaced: false, ended: false, grouped: false });
  let section = plain();
  let group: string | null = null;
  let owner: string | null = null;
  let speaker: string | null = null;
  let parents: Block[] = [];
  let current: Block | null = null;
  let lastLine = "";
  let afterBlank = true;
  let signature = false;
  let inChat = false;
  const width = lines.reduce((widest, line) => Math.max(widest, Math.min(line.length, 100)), 0);
  /** Was this line full, so that the first word of the next one wouldn't have fitted? */
  const isFull = (line: string, next: string) => line.length >= 50 && line.length + next.trimStart().split(" ", 1)[0]!.length >= width;
  // The longest line always looks full. Only lines that carry on in small letters show the text was really wrapped.
  const wrapsOften = lines.filter((line, i) => LOWER_START.test((lines[i + 1] ?? "").trimStart()) && isFull(line, lines[i + 1]!)).length > 1;
  /** A bullet such as "2. Next steps" that works as a heading, until the next bullet of its kind. */
  let bulletHeading: { numbered: boolean; indent: number; before: Section } | null = null;

  const personIn = (name: string): string | null => {
    const clean = name.replace(/[: ]{1,3}$/, "");
    const tokens = tokenize(clean);
    const found = tokens.length <= 4 ? readOwner(tokens, 0, people) : null;
    return found?.known && found.next === tokens.length ? found.who : null;
  };
  const enter = (name: string, level: number, kind = headingKind(name, level <= 6 || name.endsWith(":"))) => {
    const person = personIn(name);
    owner = person;
    const inside =
      kind === "neutral" && section.kind !== "neutral" &&
      (person !== null || (level > section.level && (section.level < 7 || !section.hasItems || section.grouped)));
    const label = name.replace(/[: ]{1,3}$/, "");
    if (inside) {
      section.grouped = true;
      group = label;
    } else {
      section = { kind, name: label, level, hasItems: false, hasLines: false, spaced: false, ended: false, grouped: false };
      group = null;
    }
    current = null;
    parents = [];
  };
  const start = (text: string, line: number, extra: Partial<Block> = {}) => {
    current = {
      text, starts: [{ at: 0, line }], item: false, listLine: false, indent: 0, checkbox: false, done: false, section,
      under: [section.name, group].filter((s): s is string => Boolean(s)),
      owner, speaker, parent: null, hasChildren: false, task: null, ...extra,
    };
    blocks.push(current);
    lastLine = text;
  };

  /** The next line with anything on it, for each line. */
  const following: string[] = new Array(lines.length);
  let ahead = "";
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    following[i] = ahead;
    if (lines[i]!.trim()) ahead = lines[i]!;
  }
  const isItem = (line: string) => BULLET.test(line.trim()) || CHECKBOX.test(line.trim());

  for (let i = 0; i < lines.length; i += 1) {
    const full = lines[i]!;
    const text = withoutMarks(full.trim());
    if (!text) {
      current = null;
      afterBlank = true;
      signature = false;
      continue;
    }
    const blankBefore = afterBlank;
    afterBlank = false;

    if (section.kind === "task" && !section.hasItems && !section.hasLines && MEETING_LINE.test(text) &&
      judgeSentence(text, people, null, true).length === 0) { current = null; continue; }
    // Someone else's words, mail headers and sign-offs.
    if (text.startsWith(">")) { current = null; continue; }
    const mail = MAIL_HEADER.exec(text);
    if (mail || WROTE.test(text) || /^-{2,} ?(?:original|forwarded) /i.test(text)) {
      if (/^from$/i.test(mail?.[1] ?? "")) speaker = personIn(text.slice(mail![0].length).replace(/<[^<>]{0,120}>/g, "").trim());
      if (!mail) speaker = null;
      if (section.level >= 7) { section = plain(); group = null; owner = null; }
      current = null;
      continue;
    }
    const turn = readTurn(text, (lines[i - 1] ?? "").trim());
    if (signature && !turn.stamped) continue;
    signature = false;
    // These end a to-do list too, even when its lines have blank lines between them. "Thanks!" between two bullets doesn't.
    const newPart = section.kind === "task" && MINUTES_HEADING.test(text);
    const goodbye = section.kind === "task" && (SIGN_OFF.test(text) || LAST_LINE.test(text)) && !isItem(following[i]!);
    if (newPart || goodbye) {
      section = plain();
      group = null;
      owner = null;
      bulletHeading = null;
      current = null;
      if (LAST_LINE.test(text)) continue;
    }
    if (SIGN_OFF.test(text) || text === "--") {
      const name = (lines[i + 1] ?? "").trim();
      signature = text === "--" ? !BULLET.test(name) : NAME_LINE.test(name);
      current = null;
      if (signature || text !== "--") continue;
    }
    if (!WORD_CHAR.test(text)) { current = null; continue; }

    const bullet = BULLET.exec(text);
    // "✅ Action items" is a title with some decoration.
    const decorated = !bullet && /^[✅☑✔✓] /.test(text) && headingKind(text) === "task" && following[i]!.trim()[0] !== text[0];
    const box = decorated ? null : CHECKBOX.exec(bullet ? text.slice(bullet[0].length).trimStart() : text);
    if (bullet || box) {
      const indent = full.length - full.trimStart().length;
      let body = bullet ? text.slice(bullet[0].length).trimStart() : text;
      if (box) body = body.slice(box[0].length).trimStart();
      const numbered = NUMBERED.test(text);
      if (bulletHeading && bulletHeading.numbered === numbered && indent <= bulletHeading.indent) {
        section = bulletHeading.before;
        group = null;
        owner = null;
        bulletHeading = null;
      }
      const next = following[i]!;
      const opens = isItem(next)
        ? next.length - next.trimStart().length > indent || (numbered && !NUMBERED.test(next.trim()))
        : numbered && next !== "" && section.kind !== "task";
      const kind = titlesList(body, people) ? "task" : headingKind(body, body.endsWith(":"));
      // Under "Next steps", "Agenda" is something to write. Only "Done" and the like end the list.
      const title = section.kind === "task" ? kind === "task" || (kind === "closed" && FINISHED_HEADING.test(body.toLowerCase().replace(/ ?:$/, ""))) : kind !== "neutral";
      if (!box && body.length <= 80 && title && (opens || body.endsWith(":"))) {
        const before = section;
        enter(body, 7, kind);
        bulletHeading = { numbered, indent, before };
        continue;
      }
      while (parents.length > 0 && parents[parents.length - 1]!.indent >= indent) parents.pop();
      const parent = parents[parents.length - 1] ?? null;
      if (parent) parent.hasChildren = true;
      const ticked = box !== null && !UNTICKED.test(box[0]);
      const struck = body.startsWith("~~") && body.endsWith("~~");
      start(body, i + 1, {
        item: true, indent, parent,
        checkbox: box !== null,
        done: ticked || struck || DONE.test(body) || allTicked(body) || (box === null && (parent?.done ?? false)),
      });
      // Someone ticking lines off in a list without bullets leaves the rest of the lines as they were.
      if (!bullet && ticked && section.kind === "task") section.hasLines = true;
      else section.hasItems = true;
      parents.push(current!);
      continue;
    }

    const { name, said } = turn;
    if (name && (turn.stamped ? people.speakers.has(name) : section.kind !== "task" && people.known.has(name.split(" ")[0]!.toLowerCase()))) {
      if (turn.stamped && section.level >= 7) { section = plain(); group = null; owner = null; }
      inChat = turn.stamped;
      speaker = name;
      current = null;
      if (headingKind(turn.rest) === "task") enter(turn.rest, 7);
      else if (turn.rest) start(turn.rest.replace(BULLET, ""), i + 1, { item: BULLET.test(turn.rest) });
      continue;
    }
    if (turn.stamped) {
      // Someone we can't name, or a line of subtitles.
      current = null;
      if (!LETTER.test(said)) continue;
      speaker = null;
    }

    const labelled = LABEL.test(said) || LOUD_LABEL.test(said);
    // Typescript can't see that `start` sets `current`.
    const open = current as Block | null;
    const listed = section.kind === "task" && !(section.hasItems && open?.item);
    const before = lines[i - 1] ?? "";
    // In a to-do list, a line that starts the way its items do is probably the next item.
    const wrapped = isFull(before, text) && (!listed || (LOWER_START.test(text) ? !LOWER_START.test(open?.text ?? "") : wrapsOften));
    const loose = listed || inChat || (open !== null && LABEL.test(open.text));
    const own = () => judgeSentence(text, people, speaker, listed).length > 0;
    const indented = open !== null && open.item && /^\s/.test(full);
    if (open && !labelled && !name && open.starts.length < MAX_WRAPPED_LINES && (indented || carriesOn(lastLine, text, wrapped, loose, own)) && !/^#{1,6} /.test(text)) {
      // An indented remark under a finished bullet is a sentence of its own.
      const joint = carriesOn(lastLine, text, before.length >= 50, false, () => false) || /[.!?:;,]$/.test(lastLine) ? " " : ". ";
      open.starts.push({ at: open.text.length + joint.length, line: i + 1 });
      open.text += joint + text;
      lastLine = text;
      continue;
    }
    if (titlesList(text, people) && (full.trim().startsWith("**") || isItem(following[i]!))) {
      bulletHeading = null;
      enter(text, 8, "task");
      continue;
    }
    const heading = labelled && !text.endsWith(":") && headingKind(text) === "neutral" ? null
      : readHeading(full.trim(), (lines[i + 1] ?? "").trim()) ?? (newPart && !text.includes(":") ? { name: text, level: 7 } : null);
    if (heading) {
      bulletHeading = null;
      enter(withoutMarks(heading.name), heading.level);
      if (heading.level < 7) speaker = null;
      continue;
    }
    // A short line on its own above a list is that list's title.
    if (blankBefore && text.length <= 80 && !/[.!?,]$/.test(text) && isItem(following[i]!) && judgeSentence(text, people, null, false).length === 0) {
      bulletHeading = null;
      enter(text, 8);
      continue;
    }
    // With a blank line between the items, the next item stands alone too.
    const nextInList = !section.ended && (!blankBefore || !section.hasLines || (section.spaced && !lines[i + 1]?.trim()));
    if (!nextInList) section.ended = true;
    // Prose after a finished list means we have moved on, unless it's one more next step.
    if (blankBefore && section.level >= 7 && (section.hasItems || !nextInList) &&
      (section.kind !== "task" || judgeSentence(text, people, speaker, false).length === 0)) {
      section = plain();
      group = null;
      owner = null;
    }
    const listLine = section.kind === "task" && !section.hasItems && nextInList && !NOT_AN_ITEM.test(text);
    if (listLine && !section.hasLines) section.spaced = !lines[i + 1]?.trim();
    if (listLine || section.kind === "closed") section.hasLines = true;
    start(labelled || turn.chat ? said : text, i + 1, { listLine, done: listLine && DONE.test(text), speaker: name ? null : speaker });
    parents = [];
  }
  return blocks;
}

// ---------------------------------------------------------------------------------------------
// Third pass: from blocks to tasks

function judgeSentence(text: string, people: People, speaker: string | null, inList: boolean): Signal[] {
  const label = LABEL.exec(text) ?? LOUD_LABEL.exec(text);
  const named = label?.[2] ?? label?.[3];
  const owner = named ? readOwner(tokenize(named), 0, people) : null;
  // "Task force - meets Mondays" starts with a label word, but isn't one.
  if (label && !(label[3] && !owner)) {
    const rest = text.slice(label[0].length).trim();
    if (!rest || NOTHING.test(rest)) return [];
    const inside = readSignals(rest, people, speaker, true);
    const reason = `It's marked “${label[1]}”.`;
    if (inside.length === 0) {
      const tokens = tokenize(rest);
      const front = owner ? null : readOwnerInFront(tokens, people);
      const title = front && tokens[front.next] ? rest.slice(tokens[front.next]!.start) : rest;
      return [{ title, who: owner?.who ?? front?.who ?? null, confidence: "high", reason, firm: true }];
    }
    return inside.map((s) => ({ ...s, who: s.who ?? owner?.who ?? null, confidence: "high", reason, firm: true }));
  }
  return readSignals(text, people, speaker, inList);
}

function readSignals(text: string, people: People, speaker: string | null, inList: boolean): Signal[] {
  const tokens = tokenize(text);
  const commitments = readCommitments(text, tokens, people, speaker);
  const single = commitments.length > 0
    ? null
    : readRequest(text, tokens, people)?.signal ?? readInstruction(text, tokens, people, inList) ?? readNeed(text, tokens);
  const found = (single ? [single] : commitments).filter((s) => (s.who && s.who !== speaker) || !LET_BE.test(s.title));
  const unsure = tokens.some((t) => HEDGES.has(t.lower));
  return unsure
    ? found.map((s) => ({ ...s, confidence: shift(s.confidence, -1), reason: `${s.reason} It may depend on something else.` }))
    : found;
}

/** Someone named at the end: "Book the venue (Sam)". Only people we know, so "(Zoom)" stays put. */
function ownerAtEnd(text: string, people: People): string | null {
  const end = OWNER_AT_END.exec(text.slice(-80));
  if (!end) return null;
  const spelledOut = /@|owner|assigned/i.test(end[1]!);
  if (spelledOut) return end[2]!.split(" ").length <= 3 ? end[2]! : null;
  const tokens = tokenize(end[2]!);
  const owner = readOwner(tokens, 0, people);
  return owner && owner.known && owner.next === tokens.length ? owner.who : null;
}

/** Keeps the signals that are clear enough. What we couldn't read beside one of them stays too, so it isn't lost. */
const clearOnes = (signals: Signal[], clear: (s: Signal) => boolean) =>
  signals.some(clear) ? signals.filter((s) => clear(s) || s.nobody) : [];

function judgeBlock(block: Block, people: People): Found[] {
  const { section } = block;
  if (block.done || section.kind === "closed") return [];
  if (NOTHING.test(block.text)) return [];
  const listed = section.kind === "task";
  const out: Found[] = [];
  let lineAt = 0;

  const parts = sentences(block.text);
  const ticked = ticks(parts);
  parts.forEach((sentence, n) => {
    if (ticked[n]) return;
    const { text } = sentence;
    const endAt = sentence.at + text.length;
    while (block.starts[lineAt + 1] && block.starts[lineAt + 1]!.at <= sentence.at) lineAt += 1;
    const lines: number[] = [];
    for (let k = lineAt; k < block.starts.length && block.starts[k]!.at < endAt; k += 1) lines.push(block.starts[k]!.line);

    // Later sentences in a bullet usually explain the first one, so they have to be plain about it.
    let signals = block.item && n > 0
      ? clearOnes(judgeSentence(text, people, block.speaker, false), (s) => s.confidence !== "low")
      : judgeSentence(text, people, block.speaker, block.item || listed);
    if (listed && n === 0 && signals.length === 0) {
      const tokens = tokenize(text);
      const owner = readOwnerInFront(tokens, people);
      if (owner?.known && tokens[owner.next]) {
        signals = [{ title: text.slice(tokens[owner.next]!.start), who: owner.who, confidence: "high", reason: `It's listed under “${section.name}”.`, firm: true }];
      }
    }
    if (section.kind === "quiet" && !block.checkbox) signals = clearOnes(signals, (s) => s.firm);
    if (block.item && n === 0) {
      const isGroup = block.hasChildren && (signals.length === 0 || block.text.endsWith(":"));
      if (block.checkbox) {
        if (signals.length === 0) signals = [{ title: text, who: null, confidence: "high", reason: "", firm: true }];
        signals = signals.map((s) => ({ ...s, confidence: "high", reason: "It's an unticked checkbox." }));
      } else if (isGroup) {
        signals = [];
      } else if (signals.length === 0 && !block.parent?.task && section.kind !== "quiet" && !NEXT_MEETING.test(text) && !ONLY_DATE_OR_LINK.test(text)) {
        // "The site is down", "Booked the hall".
        const tokens = tokenize(text);
        const statement = tokens.some((t) => STATEMENT.has(t.lower)) || (/[^e]ed$/.test(tokens[0]?.lower ?? "") && (ARTICLES.has(tokens[1]?.lower ?? "") || tokens[1]?.lower.endsWith("ing")));
        if (listed) {
          signals = [statement
            ? { title: text, who: null, confidence: "low", reason: `It's listed under “${section.name}”, but it reads like news.`, firm: false }
            : { title: text, who: null, confidence: "medium", reason: `It's listed under “${section.name}”.`, firm: false }];
        } else if (!statement && DEADLINE.test(text.slice(0, 2_000))) signals = [{ title: text, who: null, confidence: "low", reason: "It has a deadline, but doesn't say what to do.", firm: false }];
      } else if (listed) {
        signals = signals.map((s) => ({ ...s, confidence: "high", reason: s.who ? s.reason : `It's listed under “${section.name}”.` }));
      }
    } else if (block.listLine && n === 0 && signals.length === 0 && !NEXT_MEETING.test(block.text) && !ONLY_DATE_OR_LINK.test(text)) {
      signals = [{ title: text, who: null, confidence: "low", reason: `It's listed under “${section.name}”, but it could be a note.`, firm: false }];
    } else if (listed && !block.item) {
      signals = signals.map((s) => ({
        ...s,
        confidence: shift(s.confidence, 1),
        reason: s.who ? s.reason : `It's listed under “${section.name}”.`,
      }));
    }

    for (const signal of signals) {
      const title = tidyTitle(signal.title);
      if (title.length < 3 || NOTHING.test(title)) continue;
      // "By Friday, Sam to ..." and "Call the printer, I'll do that today" say it outside the title.
      const after = text.slice(Math.max(0, text.indexOf(signal.title)));
      const due = readDue(signal.title) ?? (signals.length === 1 ? readDue(after) ?? readDue(text, true) ?? ONLY_A_DEADLINE.exec(parts[n + 1]?.text.slice(0, 80) ?? "")?.[1] ?? null : null);
      const atEnd = ownerAtEnd(text, people);
      out.push({
        ...signal,
        // Beside a job we could read, this is only a maybe, even in a to-do list.
        ...(signal.nobody && signals.length > 1 ? { confidence: "low" as const, reason: BESIDE_NEWS } : {}),
        title,
        who: signal.who ?? (signal.nobody ? atEnd === signal.away || signal !== signals[signals.length - 1] ? null : atEnd : block.owner ?? atEnd),
        due,
        lines: [...lines],
        context: block.text.length <= 400 ? block.text : text,
        under: block.parent ? [...block.under, block.parent.text.replace(/[:.]$/, "")] : block.under,
        speaker: block.speaker,
        notes: [],
        item: block.item,
      });
    }
  });

  if (out.length > 0) block.task = out[0]!;
  // A bullet with nothing to do in it, under one that has, is there to explain it.
  else if (block.item && block.parent?.task && block.parent.task.notes.length < 10) {
    block.parent.task.notes.push(cut(block.text, 200));
    block.parent.task.lines.push(...block.starts.map((s) => s.line));
  }
  return out;
}

/** The same task said twice (in the discussion and again in the recap) is one task. */
function mergeRepeats(found: Found[]): Found[] {
  const skip = words("the a an to by on for please our my your this that it");
  const byKey = new Map<string, Found[]>();
  const out: Found[] = [];
  for (const task of found) {
    const dueWords = words(sameWords(task.due ?? "") || "-");
    const key = sameWords(task.title).split(" ").filter((w) => !skip.has(w) && !dueWords.has(w)).join(" ");
    const seen = byKey.get(key) ?? [];
    const twin = seen.find((other) => {
      const sameOwner = !task.who || !other.who || task.who.split(" ")[0] === other.who.split(" ")[0];
      // "Write tests" under "Website" and again under "API" are two pieces of work.
      const apart = task.item && other.item && !!task.under.length && !!other.under.length &&
        task.under.join() !== other.under.join() && headingKind(task.under[0]!) === headingKind(other.under[0]!);
      const sameDue = !task.due || !other.due || task.due.toLowerCase() === other.due.toLowerCase();
      return sameOwner && sameDue && !apart;
    });
    if (!twin) {
      if (seen.length < 20) byKey.set(key, [...seen, task]);
      out.push(task);
      continue;
    }
    if (LEVELS.indexOf(task.confidence) > LEVELS.indexOf(twin.confidence)) {
      twin.confidence = task.confidence;
      twin.reason = task.reason;
    }
    twin.who ??= task.who;
    twin.due ??= task.due;
    if (twin.lines.length < 200) twin.lines.push(...task.lines);
    if (twin.notes.length < 10) twin.notes.push(...task.notes);
  }
  return out;
}

function describeLines(lines: number[]): string {
  const runs: string[] = [];
  for (let i = 0; i < lines.length && runs.length < 6; ) {
    let j = i;
    while (lines[j + 1] === lines[j]! + 1) j += 1;
    runs.push(j > i ? `${lines[i]} to ${lines[j]}` : `${lines[i]}`);
    i = j + 1;
  }
  return `From ${lines.length > 1 ? "lines" : "line"} ${runs.join(", ")} of the document.`;
}

function describe(task: Found, lines: number[]): string {
  const parts: string[] = [];
  if (sameWords(task.title) !== sameWords(task.context)) parts.push(cut(task.context, MAX_CONTEXT_CHARS));
  if (task.notes.length > 0) parts.push(task.notes.slice(0, 10).map((note) => `- ${note}`).join("\n"));
  if (task.under.length > 0) parts.push(`Under: ${task.under.map((name) => cut(name, 120)).join(" > ")}`);
  if (task.who) parts.push(`Who: ${task.who}`);
  if (task.due) parts.push(`By when: ${task.due}`);
  if (task.speaker && task.speaker !== task.who) parts.push(`Said by: ${task.speaker}`);
  parts.push(describeLines(lines));
  return parts.join("\n");
}

/** Finds the tasks in a document, in document order. Keeps the clearest ones when there are too many. */
export function extractTasks(raw: string): { tasks: ExtractedTask[]; totalFound: number } {
  const lines = raw
    .slice(0, MAX_INPUT_CHARS)
    // Characters you can't see, such as the one that turns ✔ into an emoji.
    .replace(/[\u200B\u2060\uFE0E\uFE0F\uFEFF]/g, "")
    .replace(/\u00A0/g, " ")
    .split(/\r\n?|\n/)
    .map((line) => {
      const text = line.trim();
      if (!text) return "";
      const indent = line.slice(0, line.length - line.trimStart().length).replace(/\t/g, "    ").length;
      return " ".repeat(Math.min(indent, 200)) + text.replace(/\s+/g, " ");
    });
  const people = findPeople(lines);
  const found = mergeRepeats(toBlocks(lines, people).flatMap((block) => judgeBlock(block, people)));

  const kept = new Set(
    [...found]
      .sort((a, b) => LEVELS.indexOf(b.confidence) - LEVELS.indexOf(a.confidence))
      .slice(0, MAX_EXTRACTED_TASKS),
  );
  const tasks = found
    .filter((task) => kept.has(task))
    .map((task): ExtractedTask => {
      const sourceLines = Array.from(new Set(task.lines)).sort((a, b) => a - b);
      return {
        title: task.title,
        description: describe(task, sourceLines),
        sourceLines,
        confidence: task.confidence,
        reason: task.reason,
        assignee: task.who,
        due: task.due,
      };
    });
  return { tasks, totalFound: found.length };
}

/** What `/api/tasks/extract` answers. The title and description are the clearest task's, ready to edit. */
export function draftFromDocument(raw: string): TaskDraft {
  const { tasks, totalFound } = extractTasks(raw);
  const truncated = totalFound > tasks.length;
  if (tasks.length === 0) {
    const notice = "We read it all and didn't spot anything to do. If there is a task in there, put it on its own line starting with “TODO:” and try again.";
    return { title: "No tasks found", description: notice, extractedTasks: [], totalFound, truncated, notice };
  }
  const best = [...LEVELS].reverse().flatMap((level) => tasks.filter((t) => t.confidence === level))[0]!;
  return {
    title: best.title,
    description: best.description,
    extractedTasks: tasks,
    totalFound,
    truncated,
    notice: truncated ? `We found ${totalFound} tasks and kept the ${tasks.length} clearest. Paste a shorter part to see the rest.` : null,
  };
}
