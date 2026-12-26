/** What a volunteer reads on the page for a task offer. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { answerErrorText, closedText, loadErrorText, openUntilText } from "../client/src/features/match-offer/offer-text";

const past = "2026-01-02T15:00:00.000Z";
const future = new Date(Date.now() + 86_400_000).toISOString();
const read = (status: string, at = future) => closedText(status, at).join(" ");

test("after a yes, when the server can't tell, the email is a maybe and nobody is asked to wait for it", () => {
  // Word for word, because a promise can be made in too many ways to look for. Before you change this, check in
  // `acceptMatchProposal` and `sendTaskHandoffEmailIfNeeded` that the new words hold when no email goes out, and
  // on the dashboard that they hold for what the person who posted the task sees.
  assert.deepEqual(closedText("accepted", future), [
    "You said yes to this task. Thank you!",
    "What happens next: you may get an email from us with the task in it. It goes out as soon as you say yes, but we can't always send one.",
    "If it isn't in your inbox or spam folder after a few minutes, you don't need to wait for it. The task is described below, so you can start from there. The link you used opens this page again.",
    "We don't send a message to the person who posted the task. If you know who that is, it helps to tell them you said yes.",
  ]);
});

test("after a yes, it says so when the email went out, and when it didn't", () => {
  // Also word for word. `taskEmailWentOut` decides which one someone reads.
  const [thanks, , , poster] = closedText("accepted", future);
  assert.deepEqual(closedText("accepted", future, true), [
    thanks,
    "What happens next: we've sent you an email with the task in it. We send it only once, so if you had this task before, look for the one from then.",
    "If it isn't in your inbox or spam folder after a few minutes, you don't need to wait for it. The task is described below, so you can start from there. The link you used opens this page again.",
    poster,
  ]);
  assert.deepEqual(closedText("accepted", future, false), [
    thanks,
    "We meant to email you the task, but the email didn't go out. Your yes still counts, and you don't need to wait for an email.",
    "The task is described below, so you can start from there. Keep the link you used: it opens this page again.",
    poster,
  ]);
});

test("after a yes to a task that has moved on, nobody is told to start or to wait for an email", () => {
  const text = read("released");
  assert.match(text, /isn't with you any more/);
  assert.doesNotMatch(text, /start from there|spam|What happens next/);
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
    assert.ok(text.includes(new Date(past).toLocaleString(undefined, { month: "long" })), text);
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
