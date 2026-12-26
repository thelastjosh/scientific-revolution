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

test("a CV, or pages of other text, takes at most a fifth off, and never turns a yes into a no", () => {
  let asked = 0;
  for (const task of tasks) {
    for (const person of people) {
      const own = profile(person.userId);
      const before = run(task, { ana: own });
      for (const longer of [`${own}\n${cv}`, `${cv}\n${own}`, `${own}\n${cv}\n${everything}`]) {
        const after = run(task, { ana: longer });
        const name = `${task.id}, ${person.userId}: ${before.scores!.ana} to ${after.scores!.ana}`;
        // One shared word is the exception, below: it can lose a little more.
        assert.ok(after.scores!.ana! >= before.scores!.ana! * 0.65 - 1e-9, name);
        if (before.scores!.ana! < 0.17) continue;
        assert.ok(after.scores!.ana! >= before.scores!.ana! * 0.8 - 1e-9, name);
        assert.equal(after.decision, "propose", name);
        asked++;
      }
    }
  }
  assert.ok(asked > 30, "enough good matches to mean something");
});

test("someone who only just fits is still asked after adding pages of text", () => {
  const task = { title: "Translate the getting-online guide into Portuguese", description: "Twelve pages about email, passwords and staying safe." };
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
  const output = run(leaflet, { short: "Arabic", full: "I translate medical letters and health leaflets from English into Arabic." });
  assert.equal(output.proposedUserId, "full");
  assert.equal(output.scores!.short, 0.12, "just enough to be asked when nobody fits better");
});

test("a few words that only share where a task is or who it's for aren't enough", () => {
  const task = { title: "Write a grant application for the youth club", description: "The deadline is in April." };
  for (const bio of ["Youth worker", "Club nights", `Youth worker\n${cv}`]) {
    assert.equal(run(task, { ana: bio }).decision, "wait", bio);
  }
  assert.equal(run(task, { ana: "Grant writing" }).decision, "propose");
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
