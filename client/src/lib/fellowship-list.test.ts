import assert from "node:assert/strict";
import { test } from "node:test";
import type { FellowshipPerson } from "@shared/fellowship-pilot";
import { interviewAddition, cvAddition, linkAddition, mergeAddition } from "../features/onboarding/profile-additions";
import { findPeople, folded, joinedDay, profileTexts } from "./fellowship-list";

/** What the server sends as the start of someone's profile.md. */
const startOf = (profile: string) => (profile.trim().length > 600 ? `${profile.trim().slice(0, 600).trimEnd()}…` : profile.trim());
const words = (name: string, count: number) => Array.from({ length: count }, (_, i) => `${name}${i}`).join(" ");
const times = (text: string, part: string) => text.split(part).length - 1;

test("a bio that repeats profile.md is there once, and nothing is left out", () => {
  const long = words("word", 900);
  assert.deepEqual(profileTexts(long.slice(0, 6000), startOf(long)), [long.slice(0, 6000).trim()]);
  assert.deepEqual(profileTexts("Hello\n\nthere ", "Hello\n\nthere"), ["Hello\n\nthere"]);
  assert.deepEqual(profileTexts("Hello", "# Profile: Ana\n\n## Summary\nHello"), ["# Profile: Ana\n\n## Summary\nHello"]);
  // The bio stops where the start of profile.md goes on, and the reader sees that it was cut.
  assert.deepEqual(profileTexts("Hello", startOf(`Hello\n${long}`)), [startOf(`Hello\n${long}`)]);
});

test("whatever the interview adds, no part is there twice or missing", () => {
  const link = { sourceUrl: "https://example.org/ana", summary: "LINK page" } as Parameters<typeof linkAddition>[0];
  const additions = {
    shortCv: cvAddition("cv.pdf", "CVSTART short CVEND", "1"),
    longCv: cvAddition("cv.pdf", `CVSTART ${words("cv", 400)} CVEND`, "1"),
    link: linkAddition(link, "1"),
    interview: interviewAddition(`TALKSTART ${words("talk", 200)} TALKEND`, "1"),
  };
  const starts = [
    { bio: null, profileMarkdown: null },
    { bio: "OWN bio", profileMarkdown: null },
    { bio: "OWN bio", profileMarkdown: "OWN bio" },
    { bio: `OWN ${words("own", 300)}`, profileMarkdown: `OWN ${words("own", 300)}` },
  ];
  const orders = Object.keys(additions).flatMap((a) =>
    Object.keys(additions).flatMap((b) => Object.keys(additions).map((c) => [a, b, c] as (keyof typeof additions)[])),
  );
  for (const start of starts) {
    for (const order of orders) {
      let current = { id: "1", firstName: "Ana", lastName: "Silva", ...start } as Parameters<typeof mergeAddition>[0];
      for (const name of order) current = { ...current, ...mergeAddition(current, additions[name]) };
      const sent = [current.bio?.trim() ?? "", startOf(current.profileMarkdown ?? "")];
      const shown = profileTexts(current.bio, sent[1]);
      const where = JSON.stringify([start.bio?.slice(0, 9), start.profileMarkdown?.slice(0, 9), order]);
      assert.equal(shown.length, 1, where);
      for (const mark of ["OWN", "CVSTART", "CVEND", "TALKSTART", "TALKEND", "LINK", "Source: ", "Source file: "]) {
        const wasSent = Math.max(...sent.map((text) => times(text, mark)));
        assert.equal(times(shown[0]!, mark), wasSent, `${mark} ${where}`);
      }
    }
  }
});

test("texts that differ both stay, and someone without any gets none", () => {
  assert.deepEqual(profileTexts("One thing", "Another"), ["One thing", "Another"]);
  assert.deepEqual(profileTexts(null, "Another"), ["Another"]);
  assert.deepEqual(profileTexts("One thing", null), ["One thing"]);
  assert.deepEqual(profileTexts(" \n", undefined), []);
});

test("a few of the same words don't make two texts one", () => {
  const long = words("word", 900);
  for (const [bio, profile] of [
    ["Researcher", "I am not a Researcher any more."],
    ["I am not a Researcher any more.", "Researcher"],
    ["Anna is a nurse.", "Grades\nA"],
    ["Policy analyst in Lagos.", "Skills\nPolicy"],
    ["Ana", "Anabel wrote this…"],
    ["Policy analyst in Lagos, Nigeria.", "Skills\nPolicy analyst in Lagos"],
    // Cut by the server in a line that starts the same by chance.
    ["Anna is a nurse.", `${long.slice(0, 598)}\nA…`],
  ] as const) assert.deepEqual(profileTexts(bio, profile), [bio, profile]);
  // Whole lines do count, whatever spaces they end with.
  assert.deepEqual(profileTexts("Researcher", "Ana  \r\nResearcher \r\nLagos"), ["Ana\nResearcher\nLagos"]);
});

test("a long text folds between words, and keeps its line breaks", () => {
  const long = words("word", 900);
  assert.ok(folded(long).length <= 502 && folded(long).endsWith(" …"));
  assert.ok(long.startsWith(folded(long).slice(0, -1)));
  const lines = Array.from({ length: 30 }, (_, i) => `line ${i}`).join("\n");
  assert.equal(folded(lines), `${lines.split("\n").slice(0, 8).join("\n")} …`);
  // Not worth a button.
  for (const short of ["Hi", long.slice(0, 600), "a\nb\nc\nd\ne\nf\ng\nh\ni\nj"]) assert.equal(folded(short), short);
  assert.equal(folded("字".repeat(900)), `${"字".repeat(500)} …`);
  assert.ok(folded(`a${"😀".repeat(900)}`).isWellFormed());
});

test("finds people by name or email address, whatever the accents and the order", () => {
  const person = (name: string, email: string) => ({ name, email, userId: email }) as FellowshipPerson;
  const people = [person("José Álvarez", "jose@example.org"), person("Ana Silva", "ana.s@example.com")];
  const found = (search: string) => findPeople(people, search).map((p) => p.name);
  for (const search of ["jose", "JOSÉ", "alvarez jos", " jose@example.org "]) assert.deepEqual(found(search), ["José Álvarez"]);
  assert.deepEqual(found("example.com"), ["Ana Silva"]);
  assert.deepEqual(found("  "), ["José Álvarez", "Ana Silva"]);
  assert.deepEqual(found("ana alvarez"), []);
  assert.equal(findPeople([person("Łukasz Sørensen", "l@example.org")], "lukasz sorensen").length, 1);
});

test("the day is the reader's own", () => {
  const before = process.env.TZ;
  try {
    process.env.TZ = "America/New_York";
    assert.equal(joinedDay("2027-01-16T03:30:00.000Z"), new Date(2027, 0, 15).toLocaleDateString(undefined, { dateStyle: "medium" }));
  } finally {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  }
});
