/** What a volunteer reads on the page for a task offer. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { answerErrorText, closedText, loadErrorText, openUntilText } from "../client/src/features/match-offer/offer-text";

const past = "2026-01-02T15:00:00.000Z";
const future = new Date(Date.now() + 86_400_000).toISOString();
const read = (status: string, at = future) => closedText(status, at).join(" ");

test("after a yes, the email is a maybe and nobody is asked to wait for it", () => {
  const text = read("accepted");
  assert.match(text, /you may get an email/);
  assert.match(text, /can't always send one/);
  assert.match(text, /don't need to wait/);
  assert.doesNotMatch(text, /you will|you'll|we sent|we've sent/i);
});

test("after a no, or once it is over, there is nothing to do", () => {
  assert.match(read("declined"), /Thank you.*don't need to do anything/);
  assert.match(read("expired", past), /ran out on .*2026.*don't need to do anything/);
  // Closed by hand before its time: the date would be wrong.
  assert.match(read("expired"), /ran out, so/);
  assert.match(read("something new"), /closed/);
});

test("dates are written out", () => {
  for (const text of [openUntilText(past), read("expired", past)]) {
    assert.doesNotMatch(text, /\d{4}-\d{2}/);
    assert.match(text, /January/);
  }
});

test("when something fails, people read a sentence, without codes or our own notes", () => {
  const notes = "Database is not configured";
  for (const status of [undefined, 400, 404, 409, 410, 429, 500, 503]) {
    const texts = [loadErrorText(status), answerErrorText(status), answerErrorText(status === 409 || status === 410 ? undefined : status, notes)];
    for (const text of texts) {
      assert.match(text, /^[A-Z].*\.$/);
      assert.doesNotMatch(text, /\d|failed|fetch|Database/i);
    }
  }
  const ranOut = "This offer ran out before your answer came in.";
  assert.equal(answerErrorText(410, ranOut), ranOut);
});
