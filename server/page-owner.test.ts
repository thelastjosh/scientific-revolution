/** What the page does when someone signs in or out. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createPageOwner } from "../client/src/features/auth/page-owner";

const ana = { id: "ana", role: "member" };
const bo = { id: "bo", role: "member" };

function openFor(person: typeof ana | null) {
  const page = createPageOwner();
  assert.equal(page.ask()(person), "carry on");
  return page;
}

test("carries on for the first person here, and while they stay", () => {
  const page = openFor(null);
  assert.equal(page.signedIn(ana), "carry on");
  assert.equal(page.signedIn(ana), "carry on");
  assert.equal(page.ask()({ ...ana }), "carry on");
});

test("waits when a session ends, and carries on if the same person is back", () => {
  const page = openFor(ana);
  assert.equal(page.ask()(null), "session ended");
  assert.equal(page.ask()(null), "session ended");
  assert.equal(page.signedIn({ ...ana }), "carry on");
});

test("starts fresh when someone else signs in, also after a session ended", () => {
  assert.equal(openFor(ana).signedIn(bo), "start fresh");
  assert.equal(openFor(ana).ask()(bo), "start fresh");
  const page = openFor(ana);
  page.ask()(null);
  assert.equal(page.signedIn(bo), "start fresh");
});

test("starts fresh when a role changes", () => {
  assert.equal(openFor({ ...ana, role: "admin" }).ask()(ana), "start fresh");
});

test("not knowing who is here isn't the same as nobody", () => {
  const page = createPageOwner();
  page.ask(); // No answer.
  assert.equal(page.current(), "unknown");
  assert.equal(page.heard(null), "start fresh");
  assert.equal(page.heard("ana"), "start fresh");
  assert.equal(page.ask()(null), "carry on");
  assert.equal(page.current(), null);
});

test("still knows who the page is for when an answer never came", () => {
  const page = openFor(ana);
  page.ask();
  assert.equal(page.signedIn(bo), "start fresh");
});

test("ignores an answer from before someone signed in", () => {
  const page = createPageOwner();
  const answer = page.ask();
  page.signedIn(ana);
  assert.equal(answer(null), "too late");
  assert.equal(page.ask()(ana), "carry on");
});

test("acts on news from another tab without asking, when the news is enough", () => {
  assert.equal(openFor(ana).heard(null), "start fresh");
  assert.equal(openFor(ana).heard("bo"), "start fresh");
  assert.equal(openFor(ana).heard("ana"), "ask");
  assert.equal(openFor(null).heard("ana"), "ask");
  assert.equal(openFor(null).heard(null), "carry on");
});

test("if we couldn't ask at first, nobody may mean that the last person's session ended", () => {
  const page = createPageOwner("ana");
  page.noAnswer();
  assert.equal(page.ask()(null), "session ended");
  assert.equal(page.signedIn(ana), "carry on");

  const other = createPageOwner("ana");
  other.noAnswer();
  other.ask()(null);
  assert.equal(other.signedIn(bo), "start fresh");

  assert.equal(createPageOwner("ana").ask()(null), "carry on");
});
