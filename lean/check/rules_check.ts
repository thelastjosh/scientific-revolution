/*
 * Checks the real rules-v0.1 module against the exact rule proved in
 * lean/Sourceful/Matching.lean (`Spec`): propose u exactly when u is eligible,
 * scores at least MIN_SCORE, and beats every other eligible person by at least
 * MIN_MARGIN, where the org boost counts only with some skill overlap.
 * Scores are computed here with exact fractions (BigInt). Also checks that
 * nobody is proposed without skill overlap.
 *
 * Run from the repo root: npx tsx lean/check/rules_check.ts
 * Exits 1 if the module disagrees with the exact rule, or if reordering the
 * candidates changes its answer.
 */
import type { MatchmakingCandidate, MatchmakingInput } from "../../shared/matchmaking";
import { runRulesV01 } from "../../server/matchmaking/modules/rules-v0.1";

type Frac = { n: bigint; d: bigint };
const frac = (n: number, d: number): Frac => ({ n: BigInt(n), d: BigInt(d) });
const add = (a: Frac, b: Frac): Frac => ({ n: a.n * b.d + b.n * a.d, d: a.d * b.d });
const cmp = (a: Frac, b: Frac): number => {
  const x = a.n * b.d - b.n * a.d;
  return x < 0n ? -1 : x > 0n ? 1 : 0;
};
const MIN_SCORE = frac(12, 100);
const MIN_MARGIN = frac(3, 100);
const ORG_BOOST = frac(15, 100);
const ORG = "org-1";

type Shape = { user: string; overlap: number; extra: number; inOrg: boolean };

function buildInput(k: number, shapes: Shape[], owner: string, excluded: string[]): MatchmakingInput {
  const taskWords = Array.from({ length: k }, (_, i) => `task${i}word`);
  const candidates: MatchmakingCandidate[] = shapes.map((s) => ({
    userId: s.user,
    email: `${s.user}@example.test`,
    firstName: s.user,
    lastName: "Test",
    bio: [
      ...taskWords.slice(0, s.overlap),
      ...Array.from({ length: s.extra }, (_, j) => `extra${s.user}n${j}`),
    ].join(" "),
    skillMarkdown: null,
    organizationIds: s.inOrg ? [ORG] : [],
  }));
  return {
    moduleId: "rules-v0.1",
    task: {
      id: "T-check",
      title: taskWords.join(" "),
      description: "",
      organizationId: ORG,
      ownerUserId: owner,
      rawSourceDocExcerpt: null,
    },
    candidates,
    excludedUserIds: excluded,
    context: { submittedAt: "2026-01-01T00:00:00Z" },
  };
}

function exactScore(k: number, s: Shape): Frac {
  const union = k + s.extra;
  const j = union === 0 ? frac(0, 1) : frac(s.overlap, union);
  // The org boost counts only with some skill overlap (Matching.lean, `toCand`).
  return s.inOrg && s.overlap > 0 ? add(j, ORG_BOOST) : j;
}

/** `Spec` from Matching.lean, on exact scores. */
function expected(k: number, shapes: Shape[], owner: string, excluded: string[]): string | null {
  const el = shapes.filter((s) => s.user !== owner && !excluded.includes(s.user));
  for (let i = 0; i < el.length; i++) {
    const t = exactScore(k, el[i]!);
    if (cmp(t, MIN_SCORE) < 0) continue;
    const clear = el.every((c, j) => j === i || cmp(add(exactScore(k, c), MIN_MARGIN), t) <= 0);
    if (clear) return el[i]!.user;
  }
  return null;
}

function actual(input: MatchmakingInput): string | null {
  const out = runRulesV01(input);
  return out.decision === "propose" ? out.proposedUserId ?? "?" : null;
}

let seed = 12345;
function rand(n: number): number {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed % n;
}

let cases = 0;
const mismatches: string[] = [];
const orderBreaks: string[] = [];

function check(k: number, shapes: Shape[], owner: string, excluded: string[]) {
  cases++;
  const want = expected(k, shapes, owner, excluded);
  const got = actual(buildInput(k, shapes, owner, excluded));
  const chosen = shapes.find((x) => x.user === got);
  if (got !== null && (!chosen || chosen.overlap === 0)) {
    mismatches.push(`k=${k} ${JSON.stringify(shapes)}: proposed ${got} with no skill overlap`);
  }
  if (want !== got) {
    mismatches.push(`k=${k} ${JSON.stringify(shapes)} owner=${owner} excluded=${excluded}: exact ${want ?? "wait"}, module ${got ?? "wait"}`);
  }
  const reversed = actual(buildInput(k, [...shapes].reverse(), owner, excluded));
  if (reversed !== got) {
    orderBreaks.push(`k=${k} ${JSON.stringify(shapes)}: ${got ?? "wait"} vs reversed ${reversed ?? "wait"}`);
  }
}

// 1. Every pair of people, for small tasks: covers every margin near the threshold.
for (const k of [4, 10]) {
  const shapes: Omit<Shape, "user">[] = [];
  for (let extra = 0; extra <= 20; extra++)
    for (let overlap = 0; overlap <= k; overlap++)
      for (const inOrg of [false, true]) shapes.push({ overlap, extra, inOrg });
  for (const a of shapes) {
    check(k, [{ user: "a", ...a }], "owner", []);
    for (const b of shapes) check(k, [{ user: "a", ...a }, { user: "b", ...b }], "owner", []);
  }
}

// 2. Random groups with the owner and declined people mixed in.
for (let n = 0; n < 20000; n++) {
  const k = 1 + rand(12);
  const size = 1 + rand(5);
  const shapes: Shape[] = Array.from({ length: size }, (_, i) => ({
    user: `u${i}`,
    overlap: rand(k + 1),
    extra: rand(16),
    inOrg: rand(3) === 0,
  }));
  const owner = rand(2) === 0 ? "u0" : "owner";
  const excluded = shapes.filter(() => rand(4) === 0).map((s) => s.user);
  check(k, shapes, owner, excluded);
}

console.log(`rules-v0.1 against the exact rule: ${cases} cases`);
console.log(`  disagreements: ${mismatches.length}`);
for (const m of mismatches.slice(0, 5)) console.log(`    ${m}`);
console.log(`  answer changed when candidates were reordered: ${orderBreaks.length}`);
for (const m of orderBreaks.slice(0, 5)) console.log(`    ${m}`);
process.exit(mismatches.length === 0 && orderBreaks.length === 0 ? 0 : 1);
