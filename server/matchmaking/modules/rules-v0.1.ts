import type { MatchmakingInput, MatchmakingOutput } from "@shared/matchmaking";

export const RULES_V01_ID = "rules-v0.1";
export const RULES_V01_VERSION = "0.1.0";

/**
 * Scores are exact fractions, so the threshold checks match the rule proved in
 * lean/Sourceful/Matching.lean. With floating point, a margin of exactly 0.03
 * (for example 0.35 vs 0.32) came out as 0.0299... and the module waited.
 */
type Score = { n: number; d: number };

function gcd(a: number, b: number): number {
  a = Math.abs(a);
  b = Math.abs(b);
  while (b) [a, b] = [b, a % b];
  return a || 1;
}

function score(n: number, d: number): Score {
  const g = gcd(n, d);
  return { n: n / g, d: d / g };
}

function addScore(a: Score, b: Score): Score {
  return score(a.n * b.d + b.n * a.d, a.d * b.d);
}

function subScore(a: Score, b: Score): Score {
  return score(a.n * b.d - b.n * a.d, a.d * b.d);
}

function lessThan(a: Score, b: Score): boolean {
  return a.n * b.d < b.n * a.d;
}

function toNumber(a: Score): number {
  return a.n / a.d;
}

const ZERO = score(0, 1);
const MIN_SCORE = score(12, 100);
const MIN_MARGIN = score(3, 100);
const ORG_BOOST = score(15, 100);

const STOPWORDS = new Set([
  "a",
  "an",
  "the",
  "and",
  "or",
  "but",
  "in",
  "on",
  "at",
  "to",
  "for",
  "of",
  "with",
  "by",
  "from",
  "as",
  "is",
  "was",
  "are",
  "were",
  "be",
  "been",
  "being",
  "have",
  "has",
  "had",
  "do",
  "does",
  "did",
  "will",
  "would",
  "could",
  "should",
  "may",
  "might",
  "must",
  "shall",
  "can",
  "need",
  "this",
  "that",
  "these",
  "those",
  "it",
  "its",
  "we",
  "you",
  "they",
  "he",
  "she",
  "i",
  "my",
  "your",
  "our",
  "their",
]);

function tokenize(text: string): Set<string> {
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 2 && !STOPWORDS.has(t));
  return new Set(tokens);
}

function jaccard(a: Set<string>, b: Set<string>): Score {
  if (a.size === 0 && b.size === 0) return ZERO;
  let intersection = 0;
  for (const t of Array.from(a)) {
    if (b.has(t)) intersection++;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? ZERO : score(intersection, union);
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
  const exact = new Map<string, Score>();
  const scoreDetails: Record<string, string[]> = {};

  for (const candidate of eligible) {
    const profileText = [candidate.bio ?? "", candidate.skillMarkdown ?? ""].join(" ");
    const profileTokens = tokenize(profileText);
    let s = jaccard(taskTokens, profileTokens);
    const reasons: string[] = [];

    if (s.n > 0) {
      reasons.push(`skill overlap score ${toNumber(s).toFixed(2)}`);
    }

    // The org boost only adds to real skill overlap; on its own it is above
    // MIN_SCORE and would propose someone with no matching skills.
    if (
      s.n > 0 &&
      input.task.organizationId &&
      candidate.organizationIds.includes(input.task.organizationId)
    ) {
      s = addScore(s, ORG_BOOST);
      reasons.push(`same organization (+${toNumber(ORG_BOOST)})`);
    }

    exact.set(candidate.userId, s);
    scores[candidate.userId] = toNumber(s);
    scoreDetails[candidate.userId] = reasons;
  }

  // Stable sort, highest first: among equal scores the earlier candidate stays first.
  const ranked = eligible
    .map((c) => ({ userId: c.userId, score: exact.get(c.userId) ?? ZERO }))
    .sort((a, b) => (lessThan(b.score, a.score) ? -1 : lessThan(a.score, b.score) ? 1 : 0));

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
  const second = ranked[1]?.score ?? ZERO;
  const margin = subScore(top.score, second);

  if (lessThan(top.score, MIN_SCORE) || lessThan(margin, MIN_MARGIN)) {
    const reasons = [
      lessThan(top.score, MIN_SCORE)
        ? `Top score ${toNumber(top.score).toFixed(2)} below threshold ${toNumber(MIN_SCORE)}`
        : `Margin ${toNumber(margin).toFixed(2)} below threshold ${toNumber(MIN_MARGIN)}`,
    ];
    if (ranked.length > 1) {
      reasons.push(`Best candidate score: ${toNumber(top.score).toFixed(2)}`);
    }
    return {
      decision: "wait",
      confidence: clamp(toNumber(top.score), 0, 1),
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
    `Score ${toNumber(top.score).toFixed(2)} (margin ${toNumber(margin).toFixed(2)})`,
    ...candidateReasons.slice(0, 2),
  ];

  return {
    decision: "propose",
    proposedUserId: top.userId,
    confidence: clamp(toNumber(top.score), 0, 1),
    reasons,
    scores,
    moduleId: RULES_V01_ID,
    moduleVersion: RULES_V01_VERSION,
  };
}
