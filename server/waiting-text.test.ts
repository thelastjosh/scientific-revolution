/**
 * What a task's owner reads while the task waits. The reasons come from the real matcher, so if it
 * starts wording them differently, this says so.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { MatchmakingCandidate } from "@shared/matchmaking";
import { waitingText } from "../client/src/features/dashboard/waiting-text";
import { runRulesV01 } from "./matchmaking/modules/rules-v0.1";
import { reasonForOwner } from "./matchmaking/why-you";

const person = (userId: string, bio: string): MatchmakingCandidate => ({
  userId, bio, email: `${userId}@example.org`, firstName: userId, lastName: "Example", skillMarkdown: null, organizationIds: [],
});

function reasonFor(candidates: MatchmakingCandidate[], excludedUserIds: string[] = []) {
  const output = runRulesV01({
    moduleId: "rules-v0.1",
    task: { id: "T-1", title: "Look after the beehives", description: "", organizationId: null, ownerUserId: "owner" },
    candidates,
    excludedUserIds,
    context: { submittedAt: "2026-12-25T00:00:00.000Z" },
  });
  assert.equal(output.decision, "wait");
  // What the owner's page gets: the kind of reason, without a score.
  const [reason] = reasonForOwner(output.reasons[0]);
  assert.doesNotMatch(reason!, /\d/);
  return reason!;
}

const general = waitingText(undefined, null);
const cases = {
  "nobody fits": [reasonFor([person("baker", "sourdough")]), /Nobody we know is a good fit yet/],
  "several fit equally well": [reasonFor([person("one", "beehives"), person("two", "beehives")]), /More than one person fits about equally well/],
  "everyone else said no": [reasonFor([person("one", "beehives")], ["one"]), /nobody new to ask right now/],
} as const;

for (const [name, [reason, words]] of Object.entries(cases)) {
  test(`${name}: plain words, not the matcher's`, () => {
    const text = waitingText(reason, null);
    assert.match(text, words);
    assert.notEqual(text, general);
    assert.doesNotMatch(text, /\d|score|threshold|margin|candidate|rules/i);
  });
}

test("a reason we have no words for never shows", () => {
  for (const reason of ["rules-v0.2: vetoed at 0.41", "The top score 0.10 was low", "", undefined]) {
    assert.equal(waitingText(reason, null), general);
  }
  assert.doesNotMatch(general, /\d|score|threshold|margin|candidate|rules/i);
});

test("a reason we don't know stays with the admins", () => {
  for (const note of ["rules-v0.2: vetoed at 0.41", "The top score 0.10 was low", "", undefined]) assert.deepEqual(reasonForOwner(note), []);
});

test("after a no, it doesn't say that nobody fits", () => {
  const [reason] = cases["nobody fits"];
  assert.match(waitingText(reason, "declined"), /Nobody else we know is a good fit yet/);
  assert.match(waitingText(reason, "expired"), /Nobody we know is a good fit yet/, "they can still be asked");
});
