/**
 * Telling us more about yourself shouldn't cost you a match, and mentioning everything shouldn't win every task.
 * The people and tasks are the made-up ones from the benchmark, which checks who is asked. This checks the scores.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import type { MatchmakingCandidate, MatchmakingTaskSnapshot } from "@shared/matchmaking";
import { runRulesV01 } from "./matchmaking/modules/rules-v0.1";
import { reasonsForCandidate } from "./matchmaking/why-you";

const FIXTURES = new URL("../benchmark/matchmaking/fixtures/", import.meta.url);
const read = (path: string) => JSON.parse(readFileSync(new URL(path, FIXTURES), "utf8"));
const people: MatchmakingCandidate[] = read("candidates.json");
const tasks: MatchmakingTaskSnapshot[] = readdirSync(new URL("tasks/", FIXTURES)).map((f) => read(`tasks/${f}`));
const profile = (id: string) => {
  const { bio, skillMarkdown } = people.find((p) => p.userId === id)!;
  return [bio, skillMarkdown].filter(Boolean).join("\n");
};
const cv = people.find((p) => p.userId === "user-portuguese-cv")!.skillMarkdown!;
const everything = profile("user-bit-of-everything");

/** Runs the matcher with only these people, who belong to no organization. */
function run(task: Partial<MatchmakingTaskSnapshot>, profiles: Record<string, string>) {
  return runRulesV01({
    moduleId: "rules-v0.1",
    task: { id: "T-1", title: "", description: "", organizationId: null, ownerUserId: "owner", ...task },
    candidates: Object.entries(profiles).map(([userId, bio]) => ({
      userId, bio, email: `${userId}@example.org`, firstName: userId, lastName: "Example", skillMarkdown: null, organizationIds: [],
    })),
    excludedUserIds: [],
    context: { submittedAt: "2026-12-26T00:00:00.000Z" },
  });
}
const score = (task: Partial<MatchmakingTaskSnapshot>, bio: string) => run(task, { ana: bio }).scores!.ana!;

test("a CV takes at most a fifth off, or two fifths from a few words, and never turns a good yes into a no", () => {
  let asked = 0;
  for (const task of tasks) {
    const rightAnswer = read(`expected/${task.id}.json`).proposedUserId;
    for (const person of people) {
      const own = profile(person.userId);
      const before = run(task, { ana: own });
      if (before.decision !== "propose") continue;
      for (const longer of [`${own}\n${cv}`, `${cv}\n${own}`]) {
        const after = run(task, { ana: longer });
        const name = `${task.id}, ${person.userId}: ${before.scores!.ana} to ${after.scores!.ana}`;
        // Only a score of up to 0.20 can come from a few words judged at their real length.
        const kept = before.scores!.ana! > 0.2 ? 0.8 : 0.6;
        assert.ok(after.scores!.ana! >= before.scores!.ana! * kept - 1e-9, name);
        // Sharing a word in passing can stop being enough.
        if (before.scores!.ana! > 0.2 || person.userId === rightAnswer) assert.equal(after.decision, "propose", name);
        asked++;
      }
    }
  }
  assert.ok(asked > 30, "enough good matches to mean something");
});

test("someone who only just fits is still asked after adding pages of text", () => {
  const task = { title: "Translate the getting-online guide into Portuguese", description: "Twelve pages about email, passwords, scams, shopping, banking, video calls and staying safe." };
  const line = "I translate into Portuguese.";
  const [short, long] = [score(task, line), score(task, `${line}\n${cv}\n${cv.replace(/\b(\w)(\w{3,})/g, "$2$1")}\n${"sheep barns ".repeat(40)}`)];
  assert.ok(short >= 0.12 && short < 0.15, String(short));
  assert.ok(long >= 0.12 && long < short, String(long));
});

test("a CV pasted as one line without full stops is still read in parts", () => {
  const task = { title: "Translate the getting-online guide into Portuguese" };
  const flat = `I translate forms and letters into Portuguese ${cv.replace(/[.,\n]+/g, " ")}`;
  assert.equal(run(task, { ana: flat }).decision, "propose");
});

test("between two people who say the same, the very long profile comes second", () => {
  const task = { title: "Run payroll and send the invoices", description: "Two market stalls and three seasonal staff." };
  const line = "Bookkeeper: payroll and invoices for seasonal staff.";
  const output = run(task, { bookkeeper: line, everything: `${everything}\n${line}` });
  assert.equal(output.proposedUserId, "bookkeeper");
});

test("one word in passing in a very long profile isn't enough", () => {
  const website = { title: "Website" };
  assert.equal(run(website, { ana: everything }).decision, "wait");
  assert.equal(run(website, { ana: "I built a website" }).decision, "propose", "a short profile is judged as before");
});

const leaflet = { title: "Translate a health leaflet into Arabic", description: "Two pages about vaccination for new parents." };

test("a profile of two words that names the work is enough to be asked, with a CV too", () => {
  for (const bio of ["Arabic and French", `Arabic and French\n${cv}`]) {
    assert.equal(run(leaflet, { ana: bio }).decision, "propose", bio);
  }
});

test("but it doesn't come before someone who says more about it", () => {
  const full = "I translate medical letters and health leaflets from English into Arabic.";
  const task = { title: leaflet.title };
  const output = run(task, { short: "Arabic", full });
  assert.equal(output.proposedUserId, "full");
  assert.equal(output.scores!.short, 0.2, "the most a few words can get");
});

type Example = { title: string; description: string; fits: string; doesNotFit: string; knownMisses?: Record<string, string[]> };
const examples: Example[] = read("short-profiles.json").examples;

/** Who is asked when the person who fits is one of 21 members. The others are from other examples, the same each time. */
function askedAmongOthers(index: number, change: (profile: string) => string): string | undefined {
  const { title, description, fits } = examples[index]!;
  const others = Array.from({ length: 20 }, (_, i) => {
    const other = examples[(index + 1 + i * 3) % examples.length]!;
    const words = i % 5 < 3 ? other.fits : other.doesNotFit;
    return [`other${i}`, i % 3 === 0 ? `${words}\n${cv}` : words];
  });
  return run({ title, description }, { ...Object.fromEntries(others), fits: change(fits) }).proposedUserId;
}

test("a short profile that fits is still found among 20 other members, also with a CV", () => {
  const known = examples.flatMap((e, i) => (e.knownMisses?.["rules-v0.1"]?.includes("fits") ? [] : [i]));
  const found = (change: (profile: string) => string) => known.filter((i) => askedAmongOthers(i, change) === "fits").length;
  const counts = { asWritten: found((p) => p), withCv: found((p) => `${p}\n${cv}`) };
  assert.ok(counts.asWritten >= known.length * 0.85, `${counts.asWritten} of ${known.length}`);
  assert.ok(counts.withCv >= known.length * 0.7, `${counts.withCv} of ${known.length}`);
});

test("one more word hardly changes a score, also when a short profile stops being short", () => {
  const more = "sundial kettle ribbon anvil saffron mosaic harness gravel tapestry lighthouse walnut thimble".split(" ");
  const grown = (profile: string, n: number) => [profile, ...more.slice(0, n)].join("\n");
  let tries = 0;
  let lostTheTask = 0;
  for (const [index, task] of examples.entries()) {
    for (let n = 1; n <= more.length; n++) {
      const [before, after] = [score(task, grown(task.fits, n - 1)), score(task, grown(task.fits, n))];
      assert.ok(before - after < 0.005, `${task.title}: ${before} to ${after} with ${n} more`);
      if (askedAmongOthers(index, (p) => grown(p, n - 1)) !== "fits") continue;
      tries++;
      if (askedAmongOthers(index, (p) => grown(p, n)) !== "fits") lostTheTask++;
    }
  }
  assert.ok(lostTheTask <= tries * 0.01, `${lostTheTask} of ${tries}`);
});

test("someone who shares one word in passing doesn't stop a short profile that fits", () => {
  const output = run({ title: leaflet.title }, {
    fits: "Arabic translator",
    passing: "Retired postman, enjoys health podcasts, baking, model trains, cribbage.",
    other: `I run a stall and like gardening.\n${cv}`,
  });
  assert.equal(output.proposedUserId, "fits");
});

test("the notes give the score that counted, and say when length lowered it", () => {
  const task = { title: "Label the museum photographs", description: "Old mills." };
  const note = (bio: string) => run(task, { ana: bio }).reasons.find((r) => r.startsWith("skill overlap score"))!;
  assert.match(note("I label museum photographs."), /^skill overlap score \d\.\d\d$/);
  const long = note(everything);
  const [, counted, before] = long.match(/^skill overlap score (\d\.\d\d) \((\d\.\d\d) before allowing for a long profile\)$/)!;
  assert.equal(counted, score(task, everything).toFixed(2));
  assert.ok(Number(before) > Number(counted));
  assert.deepEqual(reasonsForCandidate([long]), ["It touches on skills or interests in your profile."]);
});

test("the longest profile and task we accept don't slow it down", () => {
  const words = (n: number, from: number) => Array.from({ length: n }, (_, i) => `w${(from + i * 7) % 900}x`).join(" ").replace(/((?:\S+ ){6}\S+) /g, "$1. ");
  const started = performance.now();
  const long = words(9000, 3);
  run({ title: "w1x w2x", description: words(1700, 0) }, Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`p${i}`, long])));
  const took = performance.now() - started;
  assert.ok(took < 5000, `${Math.round(took)} ms`);
});

test("repeated text in a long profile counts once, and runs stay quick", () => {
  const task = { title: "Kelp maps", description: "Draw maps of the kelp beds" };
  const once = score(task, "I draw kelp\nand maps");
  assert.ok(once > 0);
  assert.equal(score(task, "I draw kelp\nand maps\n".repeat(20)), once);
  const started = Date.now();
  assert.equal(score(task, "I draw kelp\nand maps\n".repeat(2_400)), once);
  assert.ok(Date.now() - started < 5_000, "a fraction of a second on a laptop");
});

test("a link or a CV can make a match, but someone's own words come first", () => {
  const task = { title: "Translate a health leaflet", description: "We need it in Portuguese." };
  const person = (userId: string, bio: string, additions: string | null) => ({
    userId, bio, additions, email: `${userId}@example.org`, firstName: userId, lastName: "Example", skillMarkdown: null, organizationIds: [],
  });
  const scores = (...candidates: MatchmakingCandidate[]) => runRulesV01({
    moduleId: "rules-v0.1", task: { id: "T-1", organizationId: null, ownerUserId: "owner", ...task }, candidates, excludedUserIds: [],
    context: { submittedAt: "2026-12-26T00:00:00.000Z" },
  });
  const fits = "I translate health leaflets into Portuguese";
  const [own, added] = [scores(person("ana", fits, null)), scores(person("ana", "", fits))];
  assert.equal(added.decision, "propose");
  assert.ok(added.scores!.ana! < own.scores!.ana!);
  for (const more of [cv, everything, fits]) assert.equal(scores(person("ana", fits, more)).scores!.ana, own.scores!.ana);
});
