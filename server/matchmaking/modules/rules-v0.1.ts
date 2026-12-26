import type { MatchmakingInput, MatchmakingOutput } from "@shared/matchmaking";

export const RULES_V01_ID = "rules-v0.1";
export const RULES_V01_VERSION = "0.1.4";

const MIN_SCORE = 0.12;
const MIN_MARGIN = 0.03;
const ORG_BOOST = 0.15;

// Sizes are in words that count: each once, without the filler below.
/** A sentence longer than this is cut up, so a CV pasted as one line can still be read in parts. */
const PIECE_WORDS = 8;
/** The most a part of a profile holds, unless it's a single piece. About two or three sentences. */
const PROFILE_PART_WORDS = 16;
/**
 * A shorter part counts as this long. Otherwise one word on a line of its own would look like a perfect fit, and
 * beat someone who says more. See `closestFit` for who is still asked with a shorter one.
 */
const PROFILE_PART_COUNTS_AS = 6;
/** Up to this size a task is about one thing and is read whole. A longer one is also read in parts. */
const TASK_PART_WORDS = 24;
const TASK_PART_COUNTS_AS = 12;
/** A profile longer than the first number starts to lose a little, and loses the most at the second. */
const LONG_PROFILE_WORDS = 60;
const VERY_LONG_PROFILE_WORDS = 200;
const LONG_PROFILE_LOSS = 0.2;
/** With hundreds of words, sharing just one with a task is often chance. */
const LONG_PROFILE_LOSS_ONE_WORD = 0.35;

/**
 * Words that say nothing about what a task needs or what a person can do.
 * Leave out any word that can name a skill or a kind of work, even if it is often
 * filler: "support", "volunteer", "organizing", "running", "writing". Less obvious
 * ones: "minutes" (taking them), "early" (early years), "patient" (patient care), "end"
 * (front end), "lived" (lived experience). A word that only describes a skill can go in:
 * "local history" still matches on "history". Words of one or two letters never count,
 * so they aren't listed.
 */
const FILLER_WORDS = new Set(
  `
  the and but nor for with from into onto upon about above across after again against along
  among around before behind below beside besides between beyond during except near off out
  outside inside over past per since through throughout till toward towards under until via
  within without than then there here

  you your yours yourself they them their theirs themselves she her hers herself him his himself
  its itself our ours ourselves mine myself this that these those who whom whose which what
  when where why how

  are was were been being have has had having does did doing done will would could should may
  might must shall can cannot able

  because while though although unless whether however therefore yet
  not all any both each either every few less lot lots many more most much neither none other
  others another own same several some such only just even still also too very really quite
  rather almost already always never ever often sometimes usually maybe perhaps now soon
  currently together etc

  one two three first last next
  someone somebody anyone anybody everyone everybody nobody people person persons folks
  something anything everything nothing thing things stuff

  need needs needed needing want wants wanted wanting like likes liked love loves enjoy enjoys
  interest interests interested passionate keen happy willing available ready hope hoping
  look looks looking seek seeking find finding try trying know knows known think
  get gets getting got give gives giving take takes taking put keep make makes making made
  come comes coming going let use uses used using run runs please thanks thank

  help helps helped helping helpful work works worked working job jobs task tasks project projects
  role roles team teams skill skills skilled experience experienced experiences background
  year years month months week weeks day days time times

  good great nice best better new old small big large little long short whole different various
  important excited kind bit part way ways else enough actually once ago today start started
  starting include includes including based

  local locally nearby area areas place places somewhere anywhere everywhere wherever remote remotely
  live lives away down far close

  free freely full spare extra flexible hour hours morning mornings afternoon afternoons evening
  evenings tonight tomorrow yesterday weekday weekdays weekend weekends daily weekly monthly
  monday mondays tuesday tuesdays wednesday wednesdays thursday thursdays friday fridays
  saturday saturdays sunday sundays later late recent recently regular regularly whenever

  well easy easily quick quickly simple simply hard difficult especially particular particularly
  mostly mainly general generally certain sure possible half couple plenty additional
  four five six seven eight nine ten dozen

  friendly glad pleased proud grateful curious enthusiastic motivated dedicated committed reliable
  fun lovely wonderful amazing fantastic brilliant perfect useful favorite favourite passion
  hello dear yes

  join joined meet offer offers offered bring brings bringing brought add added adding provide
  provides provided providing share shared learn learned become feel felt say said tell ask asked
  spend spent goes gone went happen happens wish believe
  friend friends idea ideas chance opportunity opportunities whatever whoever anyway
  `
    .trim()
    .split(/\s+/),
);

/**
 * Words for where a task happens, who it is for or when, and a few that go with any task, such as "certificate".
 * In a profile of a few words they rarely say what the
 * person can do: "Youth club member" shares two words with "Write a grant application for the youth club", and
 * "Grant writing" only one. So a match on nothing else is judged more strictly, but it still counts.
 * Leave out a word that also names a kind of work: "garden", "health", "hospital", "food", "housing", "music".
 */
const SETTING_WORDS = new Set(
  `
  school schools primary secondary nursery college university class classes classroom church
  churches chapel mosque temple synagogue parish village villages town towns city cities street
  neighborhood neighbourhood estate estuary canal river beach park hall centre center building
  buildings library libraries museum museums hospice shelter office shop shops store cafe market
  club clubs charity charities community society group groups committee trustees trustee council
  board

  child children kid kids boy boys girl girls youth young teenager teenagers student students
  pupil pupils parent parents mother mothers father fathers family families carer carers
  pensioner pensioners elderly older adults resident residents neighbor neighbors neighbour
  neighbours member members guest guests visitor visitors customer customers client clients
  donor donors supporter supporters leader leaders worker workers staff volunteer volunteers
  refugee refugees

  spring summer autumn winter january february march april may june july august september
  october november december christmas easter annual yearly season seasonal holiday holidays

  event events meeting meetings session sessions party wedding concert fair festival exhibition
  trip trips visit visits lunch dinner

  certificate certificates certified licence license licensed degree diploma qualified
  qualification

  donated donation donations bank bus page pages
  `
    .trim()
    .split(/\s+/),
);

function tokenize(text: string): Set<string> {
  const tokens = text
    .toLowerCase()
    // "don't" would otherwise leave "don" behind, and "isn't" "isn".
    .replace(/n['’]t\b/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 2 && !FILLER_WORDS.has(t));
  return new Set(tokens);
}

/** The words of each sentence or line, in order. Long ones are cut into pieces. */
function toPieces(text: string): string[][] {
  const pieces: string[][] = [];
  for (const sentence of text.split(/\n+|(?<=[.!?;])\s+/)) {
    const words = Array.from(tokenize(sentence));
    for (let i = 0; i < words.length; i += PIECE_WORDS) pieces.push(words.slice(i, i + PIECE_WORDS));
  }
  return pieces;
}

/**
 * Every run of neighboring pieces that holds at most `maxWords`, and every piece by itself. A run that starts or
 * ends with a piece that isn't `useful` is left out: without that piece it says the same in fewer words.
 */
function toParts(pieces: string[][], maxWords: number, useful = pieces.map(() => true)): Set<string>[] {
  const parts: Set<string>[] = [];
  for (let from = 0; from < pieces.length; from++) {
    if (!useful[from]) continue;
    const words = new Set<string>();
    for (let to = from; to < pieces.length; to++) {
      for (const word of pieces[to]!) words.add(word);
      if (to > from && words.size > maxWords) break;
      if (useful[to]) parts.push(new Set(words));
    }
  }
  return parts;
}

/** `before` is the score before allowing for a long profile. */
type Fit = { score: number; before: number };

type TaskParts = {
  all: Set<string>;
  title: Set<string>;
  /** Read for everyone: the whole task, the task without its document, and for a long task the title alone. */
  main: { words: Set<string>; size: number }[];
  /** For a long task, the size of its title with each part of the rest. */
  sizes: number[];
  /** Which of those parts hold a word that isn't in the title, so that nobody is compared with all of them. */
  partsWith: Map<string, number[]>;
};

/**
 * What a profile is compared with: the whole task, the task without the document it came from, and for a
 * long task its title with each part of the rest. A task can sit in the middle of a long page of notes.
 */
function toTaskParts(task: MatchmakingInput["task"]): TaskParts {
  const source = task.rawSourceDocExcerpt ?? "";
  const all = tokenize([task.title, task.description, source].join(" "));
  const title = tokenize(task.title);
  const main = [all, tokenize(`${task.title} ${task.description}`)].map((words) => ({ words, size: words.size }));
  const sizes: number[] = [];
  const partsWith = new Map<string, number[]>();
  if (all.size > TASK_PART_WORDS) {
    main.push({ words: title, size: Math.max(title.size, TASK_PART_COUNTS_AS) });
    for (const part of toParts(toPieces(`${task.description}\n${source}`), TASK_PART_WORDS)) {
      const rest = Array.from(part).filter((word) => !title.has(word));
      for (const word of rest) {
        const found = partsWith.get(word);
        if (found) found.push(sizes.length);
        else partsWith.set(word, [sizes.length]);
      }
      sizes.push(Math.max(title.size + rest.length, TASK_PART_COUNTS_AS));
    }
  }
  return { all, title, main, sizes, partsWith };
}

/**
 * How well the closest part of a profile fits the closest part of a task: the words they share, out of all the
 * words of both. Looking at parts means that whatever else a profile says can't hide the line that fits.
 *
 * "Arabic translator" shares one word with "Translate a health leaflet into Arabic", and as six words that isn't
 * enough. Judged as the two it is, it would beat people who say more. So a short part that names the work can
 * reach the limit for asking, but not go above it: they are asked when nobody fits better.
 */
function closestFit(task: TaskParts, profilePieces: string[][]): Fit {
  // Parts that touch the task with the same words differ only in size, and the smallest fits best.
  const smallest = new Map<string, { shared: string[]; size: number }>();
  const useful = profilePieces.map((piece) => piece.some((word) => task.all.has(word)));
  for (const part of toParts(profilePieces, PROFILE_PART_WORDS, useful)) {
    const shared = Array.from(part).filter((word) => task.all.has(word)).sort();
    const key = shared.join(" ");
    if (part.size < (smallest.get(key)?.size ?? Infinity)) smallest.set(key, { shared, size: part.size });
  }

  const profileWords = new Set(profilePieces.flat()).size;
  const smallestTask = Math.min(...task.main.map(({ size }) => size));
  const inPart = new Uint16Array(task.sizes.length);
  let best: Fit = { score: 0, before: 0 };
  // The most shared words first, so that most of the others can be skipped.
  for (const { shared, size } of Array.from(smallest.values()).sort((a, b) => b.shared.length - a.shared.length)) {
    const most = shared.length;
    if (most / (Math.max(smallestTask, most) + size - most) <= best.score) continue;

    const namesWork = shared.some((word) => !SETTING_WORDS.has(word));
    const compare = (both: number, taskSize: number) => {
      const asCounted = both / (taskSize + Math.max(size, PROFILE_PART_COUNTS_AS) - both);
      const asWritten = both / (taskSize + size - both);
      const before = namesWork ? Math.max(asCounted, Math.min(asWritten, MIN_SCORE)) : asCounted;
      if (before <= best.score) return;
      const score = afterLength(before, both, profileWords);
      if (score > best.score) best = { score, before };
    };
    for (const { words, size: taskSize } of task.main) {
      compare(shared.filter((word) => words.has(word)).length, taskSize);
    }
    if (task.sizes.length === 0) continue;
    const inTitle = shared.filter((word) => task.title.has(word)).length;
    const touched = shared.flatMap((word) => task.partsWith.get(word) ?? []);
    for (const i of touched) inPart[i]! += 1;
    for (const i of touched) {
      if (inPart[i]! > 0) compare(inTitle + inPart[i]!, task.sizes[i]!);
      inPart[i] = 0;
    }
  }
  return best;
}

/**
 * Someone who mentions a bit of everything has a line for every task, so between two people who fit equally
 * well, the one with the very long profile comes second. If they share more than one word with the task, this
 * never takes them below the limit for asking: a longer profile must not be why nobody is asked.
 */
function afterLength(fit: number, sharedWords: number, profileWords: number): number {
  const long = clamp((profileWords - LONG_PROFILE_WORDS) / (VERY_LONG_PROFILE_WORDS - LONG_PROFILE_WORDS), 0, 1);
  if (sharedWords < 2) return fit * (1 - LONG_PROFILE_LOSS_ONE_WORD * long);
  return Math.max(fit * (1 - LONG_PROFILE_LOSS * long), Math.min(fit, MIN_SCORE));
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

export function runRulesV01(input: MatchmakingInput): MatchmakingOutput {
  const excluded = new Set([...input.excludedUserIds, input.task.ownerUserId]);
  const eligible = input.candidates.filter((c) => !excluded.has(c.userId));

  const taskParts = toTaskParts(input.task);

  const scores: Record<string, number> = {};
  const scoreDetails: Record<string, string[]> = {};

  for (const candidate of eligible) {
    const pieces = toPieces([candidate.bio ?? "", candidate.skillMarkdown ?? ""].join("\n"));
    const fit = closestFit(taskParts, pieces);
    let score = fit.score;
    const reasons: string[] = [];

    // why-you.ts reads these notes by how they begin.
    if (score > 0) {
      const before = score < fit.before ? ` (${fit.before.toFixed(2)} before allowing for a long profile)` : "";
      reasons.push(`skill overlap score ${score.toFixed(2)}${before}`);
    }

    // Sharing an organization strengthens a match but never makes one: on its own
    // the boost is above MIN_SCORE, and would propose someone with a blank profile.
    if (
      score > 0 &&
      input.task.organizationId &&
      candidate.organizationIds.includes(input.task.organizationId)
    ) {
      score += ORG_BOOST;
      reasons.push(`same organization (+${ORG_BOOST})`);
    }

    scores[candidate.userId] = score;
    scoreDetails[candidate.userId] = reasons;
  }

  const ranked = eligible
    .map((c) => ({ userId: c.userId, score: scores[c.userId] ?? 0 }))
    .sort((a, b) => b.score - a.score);

  if (ranked.length === 0) {
    return {
      decision: "wait",
      confidence: 0,
      reasons: ["No eligible candidates after exclusions"],
      scores,
      moduleId: RULES_V01_ID,
      moduleVersion: RULES_V01_VERSION,
    };
  }

  const top = ranked[0]!;
  const second = ranked[1]?.score ?? 0;
  const margin = top.score - second;

  if (top.score < MIN_SCORE || margin < MIN_MARGIN) {
    const reasons = [
      top.score < MIN_SCORE
        ? `Top score ${top.score.toFixed(2)} below threshold ${MIN_SCORE}`
        : `Margin ${margin.toFixed(2)} below threshold ${MIN_MARGIN}`,
    ];
    if (ranked.length > 1) {
      reasons.push(`Best candidate score: ${top.score.toFixed(2)}`);
    }
    return {
      decision: "wait",
      confidence: clamp(top.score, 0, 1),
      reasons,
      scores,
      moduleId: RULES_V01_ID,
      moduleVersion: RULES_V01_VERSION,
    };
  }

  const candidateReasons = scoreDetails[top.userId] ?? [];
  const candidate = eligible.find((c) => c.userId === top.userId);
  const reasons = [
    `Selected ${candidate?.firstName ?? "candidate"} ${candidate?.lastName ?? ""}`.trim(),
    `Score ${top.score.toFixed(2)} (margin ${margin.toFixed(2)})`,
    ...candidateReasons.slice(0, 2),
  ];

  return {
    decision: "propose",
    proposedUserId: top.userId,
    confidence: clamp(top.score, 0, 1),
    reasons,
    scores,
    moduleId: RULES_V01_ID,
    moduleVersion: RULES_V01_VERSION,
  };
}
