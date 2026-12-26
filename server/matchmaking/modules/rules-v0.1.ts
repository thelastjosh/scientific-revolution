import type { MatchmakingInput, MatchmakingOutput } from "@shared/matchmaking";
import { foldLetters, splitWords, wordForm } from "../word-forms";

export const RULES_V01_ID = "rules-v0.1";
export const RULES_V01_VERSION = "0.1.6";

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
 * beat someone who says more. A few words can be all there is, though: see `shortPartLimit`.
 */
const PROFILE_PART_COUNTS_AS = 6;
/** A line of a profile adds at least this much to its length. */
const LINE_COUNTS_AS = 2;
/** The most a shorter part can score at its real length, in a profile that is just as short. */
const SHORT_PART_LIMIT = 0.2;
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
 * What a match loses when it takes the text of a link or a CV to find it. There are many words in a CV, and one that
 * fits by chance shouldn't come before what someone says about themselves.
 */
const ADDITIONS_LOSS = 0.02;
/** Lines that say nothing new, in one part. Nobody needs more, and the same line over and over would take very long. */
const REPEATS_IN_A_PART = 50;

/**
 * Words that say nothing about what a task needs or what a person can do.
 * Leave out any word that can name a skill or a kind of work, even if it is often
 * filler: "support", "volunteer", "organizing", "running", "writing". Less obvious
 * ones: "minutes" (taking them), "early" (early years), "patient" (patient care), "end"
 * (front end), "lived" (lived experience). A word that only describes a skill can go in:
 * "local history" still matches on "history". Words of one or two letters never count,
 * so they aren't listed.
 *
 * A word is looked up here as it was written, before its form is taken. So "meet" is filler and "meeting" isn't, and
 * each form that should go has to be listed. The last lines are small words in other alphabets.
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

  tries tried loved loving looked shares sharing joins joining hoped hopes thinks thinking enjoyed enjoying keeps
  keeping knows asks asked asking feels feeling says adds wishes believes seeks

  для что как это или при над под без чтобы если когда где кто все всех наш наша наше наши нас нам вас вам ваш
  мой моя мои мне меня его она они оно был была были есть быть нет так уже еще очень только также тоже могу может
  можно нужно нужен нужна нужны надо хочу люблю помощь помочь помогу помогать
  або щоб якщо коли він вона вони наші ваші мені мене дуже тільки також можу може можна потрібно потрібен потрібна
  допомога допомогти допомогою

  και για από στο στη στην στον στις στους στα του της των τον την τους τις που πως πώς ότι είναι έχω έχει έχουμε
  είμαι ένα ένας μια μία μας σας μου σου αυτό αυτή αυτά όλα όλοι πολύ μόνο επίσης όταν αλλά ούτε μπορώ μπορεί
  θέλω χρειάζεται χρειαζόμαστε βοήθεια βοηθήσω

  من في إلى على عن مع هذا هذه ذلك التي الذي الذين هو هي هم نحن أنا أنت كان كانت يكون ليس لكن كل بعض بين قبل بعد
  عند حتى إذا كما أيضا جدا فقط أو ثم قد لقد لدي لدينا أحب أريد يمكن يمكنني نحتاج مساعدة المساعدة

  我们 你们 他们 需要 帮助 可以 一个 喜欢 希望 以及 です ます こと ため から まで 手伝い

  और लिए के में है हैं हूँ हूं नहीं साथ यह वह मैं हम हमें मुझे आप आपके हमारे हमारी मेरे मेरा मेरी अपने अपनी कोई कुछ बहुत
  लेकिन पसंद मदद चाहिए ज़रूरत जरूरत करना करने करता करती किया करें सकते सकता सकती होना लोग

  ที่ และ ใน ของ เป็น มี ให้ ได้ จะ ไม่ กับ จาก เรา ฉัน ผม คุณ เขา การ ความ นี้ นั้น หรือ แต่ ว่า ต้อง ต้องการ ช่วย ชอบ อยู่ ไป มา
  ทำ คน แล้ว เพื่อ สำหรับ โดย ด้วย ครับ ค่ะ อยาก สามารถ
  `
    .trim()
    .split(/\s+/)
    .map(foldLetters),
);

/**
 * Small words that are only small with their accent. "Für" is "for" in German, and "fur" is fur. Without the accent
 * they would all be taken for another word, so they are left out before accents are dropped.
 */
const SMALL_WITH_ACCENT = new RegExp(
  `(?<![\\p{L}\\p{M}\\p{N}])(?:${`
  für über können möchte möchten würde würden wäre hätte müssen während später natürlich
  não até são está estão também você vocês nós já só há às três então mês será além após porém
  más también sí qué cómo cuándo dónde quién aquí así tú él mí día días están estás estoy además después año años
  été être très près même mêmes déjà après où là dès ça voilà à côté était étaient grâce
  già può più perché così però sarà
  för när där här från är på så också når får gå også være
  się są też już być żeby więc może który która które
  için çok şey değil çünkü
  `
    .trim()
    .split(/\s+/)
    .join("|")})(?![\\p{L}\\p{M}\\p{N}])`,
  "giu",
);

/** A word as someone wrote it, and the form it shares with its other forms. */
type Word = { written: string; form: string };

function wordsThatCount(text: string, isProfile = false): Word[] {
  const words = splitWords(text.normalize("NFC").replace(SMALL_WITH_ACCENT, " ").replace(/\bdriver['’]s(?= licen[cs]e)/gi, "driving"));
  // Nearly every CV mentions a driving licence. That isn't the same as offering to drive. In a task it stays two
  // words, because "Help someone get a driving licence" is for a driving instructor.
  const isLicence = (i: number) => isProfile && /^(driving|drivers)$/.test(words[i] ?? "") && /^licen[cs]e$/.test(words[i + 1] ?? "");
  return words.flatMap((written, i) => {
    if (FILLER_WORDS.has(written)) return [];
    return [{ written, form: isLicence(i) || isLicence(i - 1) ? "driving licence" : wordForm(written) }];
  });
}

/** The words that count, each once. */
function tokenize(text: string): Set<string> {
  return new Set(wordsThatCount(text).map(({ form }) => form));
}

const NOT_NEEDED = new RegExp(
  "\\bno (?:(?!(?:and|but|so|help|one|yet) )[\\p{L}\\p{N}'’-]+ ){1,3}(?:needed|required|necessary)\\b", "giu",
);

/** "No developer needed" doesn't ask for a developer. */
function withoutWhatIsNotNeeded(text: string): string {
  return text.replace(NOT_NEEDED, " ");
}

const SENTENCE_END = /\n+|(?<=[.!?;؟؛।])\s+|(?<=[。！？])/;

/** The words of each sentence or line, in order. Long ones are cut into pieces. */
function toPieces(text: string): string[][] {
  return text.split(SENTENCE_END).flatMap((sentence) => cutUp(wordsThatCount(sentence)));
}

function cutUp(sentence: Word[]): string[][] {
  const words = Array.from(new Set(sentence.map(({ form }) => form)));
  const pieces: string[][] = [];
  for (let i = 0; i < words.length; i += PIECE_WORDS) pieces.push(words.slice(i, i + PIECE_WORDS));
  return pieces;
}

/**
 * A profile in pieces, and how long it is. Every form of a word adds to the length, because this is about how much
 * someone wrote. A line of one word counts as two, or a long list of skills would fit nearly every task.
 */
function readProfile(profile: string): { pieces: string[][]; length: number } {
  const seen = new Set<string>();
  const pieces: string[][] = [];
  let length = 0;
  for (const sentence of profile.split(SENTENCE_END)) {
    const words = wordsThatCount(sentence, true);
    const before = seen.size;
    for (const { written } of words) seen.add(written);
    if (seen.size > before) length += Math.max(seen.size - before, LINE_COUNTS_AS);
    pieces.push(...cutUp(words));
  }
  return { pieces, length };
}

/**
 * Every run of neighboring pieces that holds at most `maxWords`, and every piece by itself. A run that starts or
 * ends with a piece that isn't `useful` is left out: without that piece it says the same in fewer words. So is a run
 * whose last piece only repeats what is in it.
 */
function toParts(pieces: string[][], maxWords: number, useful = pieces.map(() => true)): Set<string>[] {
  const parts: Set<string>[] = [];
  for (let from = 0; from < pieces.length; from++) {
    if (!useful[from]) continue;
    const words = new Set<string>();
    let repeats = 0;
    for (let to = from; to < pieces.length; to++) {
      const before = words.size;
      for (const word of pieces[to]!) words.add(word);
      if (to > from && words.size > maxWords) break;
      if (words.size === before) {
        if (++repeats > REPEATS_IN_A_PART) break;
        continue;
      }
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
  const source = withoutWhatIsNotNeeded(task.rawSourceDocExcerpt ?? "");
  const description = withoutWhatIsNotNeeded(task.description);
  const all = tokenize([task.title, description, source].join(" "));
  const title = tokenize(task.title);
  const main = [all, tokenize(`${task.title} ${description}`)].map((words) => ({ words, size: words.size }));
  const sizes: number[] = [];
  const partsWith = new Map<string, number[]>();
  if (all.size > TASK_PART_WORDS) {
    main.push({ words: title, size: Math.max(title.size, TASK_PART_COUNTS_AS) });
    for (const part of toParts(toPieces(`${description}\n${source}`), TASK_PART_WORDS)) {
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
 * A part of a few words is also judged at its real length, up to a limit, so that it doesn't beat people who
 * say more.
 */
function closestFit(task: TaskParts, profile: string): Fit {
  const { pieces: profilePieces, length: profileWords } = readProfile(profile);
  // Parts that touch the task with the same words differ only in size, and the smallest fits best.
  const smallest = new Map<string, { shared: string[]; size: number }>();
  const useful = profilePieces.map((piece) => piece.some((word) => task.all.has(word)));
  for (const part of toParts(profilePieces, PROFILE_PART_WORDS, useful)) {
    const shared = Array.from(part).filter((word) => task.all.has(word)).sort();
    const key = shared.join(" ");
    if (part.size < (smallest.get(key)?.size ?? Infinity)) smallest.set(key, { shared, size: part.size });
  }

  const limit = shortPartLimit(profileWords);
  const smallestTask = Math.min(...task.main.map(({ size }) => size));
  const inPart = new Uint16Array(task.sizes.length);
  let best: Fit = { score: 0, before: 0 };
  // The most shared words first, so that most of the others can be skipped.
  for (const { shared, size } of Array.from(smallest.values()).sort((a, b) => b.shared.length - a.shared.length)) {
    const most = shared.length;
    if (most / (Math.max(smallestTask, most) + size - most) <= best.score) continue;

    const compare = (both: number, taskSize: number) => {
      const asCounted = both / (taskSize + Math.max(size, PROFILE_PART_COUNTS_AS) - both);
      const asWritten = both / (taskSize + size - both);
      const before = Math.max(asCounted, Math.min(asWritten, limit));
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

/** Someone's own words, or everything with the links and CVs they shared, whichever fits better. */
function bestFit(task: TaskParts, { bio, additions, skillMarkdown }: MatchmakingInput["candidates"][number]): Fit {
  const own = closestFit(task, [bio ?? "", skillMarkdown ?? ""].join("\n"));
  if (!additions) return own;
  const all = closestFit(task, [bio ?? "", additions, skillMarkdown ?? ""].join("\n"));
  const score = all.score - ADDITIONS_LOSS;
  return score > own.score ? { score, before: all.before - ADDITIONS_LOSS } : own;
}

/**
 * "Arabic translator" shares one word with "Translate a health leaflet into Arabic", and as six words that isn't
 * enough to be asked. In a short profile it can score 0.20, which also keeps it ahead of people who share a word
 * in passing. It comes down word by word as the profile grows, so that one more word hardly matters, and is
 * down to the limit for asking where a long profile starts to lose a little itself.
 */
function shortPartLimit(profileWords: number): number {
  const shortest = PROFILE_PART_COUNTS_AS - 1;
  const full = clamp((profileWords - shortest) / (LONG_PROFILE_WORDS - shortest), 0, 1);
  return SHORT_PART_LIMIT - (SHORT_PART_LIMIT - MIN_SCORE) * full;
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
    const fit = bestFit(taskParts, candidate);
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
