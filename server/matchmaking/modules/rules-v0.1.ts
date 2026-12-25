import type { MatchmakingInput, MatchmakingOutput } from "@shared/matchmaking";

export const RULES_V01_ID = "rules-v0.1";
export const RULES_V01_VERSION = "0.1.3";

const MIN_SCORE = 0.12;
const MIN_MARGIN = 0.03;
const ORG_BOOST = 0.15;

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

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 0;
  let intersection = 0;
  for (const t of Array.from(a)) {
    if (b.has(t)) intersection++;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

export function runRulesV01(input: MatchmakingInput): MatchmakingOutput {
  const excluded = new Set([...input.excludedUserIds, input.task.ownerUserId]);
  const eligible = input.candidates.filter((c) => !excluded.has(c.userId));

  const taskText = [
    input.task.title,
    input.task.description,
    input.task.rawSourceDocExcerpt ?? "",
  ].join(" ");
  const taskTokens = tokenize(taskText);

  const scores: Record<string, number> = {};
  const scoreDetails: Record<string, string[]> = {};

  for (const candidate of eligible) {
    const profileText = [candidate.bio ?? "", candidate.skillMarkdown ?? ""].join(" ");
    const profileTokens = tokenize(profileText);
    let score = jaccard(taskTokens, profileTokens);
    const reasons: string[] = [];

    if (score > 0) {
      reasons.push(`skill overlap score ${score.toFixed(2)}`);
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
