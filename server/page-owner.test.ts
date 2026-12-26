/** When someone signs in or out, the page starts fresh. Otherwise it carries on. */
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
  assert.equal(page.changed(ana), "carry on");
  assert.equal(page.changed(ana), "carry on");
  assert.equal(page.ask()({ ...ana }), "carry on");
});

test("starts fresh after signing out, however we find out", () => {
  assert.equal(openFor(ana).changed(null), "start fresh");
  assert.equal(openFor(ana).ask()(null), "start fresh");
});

test("starts fresh when someone else signs in, or a role changes", () => {
  assert.equal(openFor(ana).changed(bo), "start fresh");
  assert.equal(openFor(ana).ask()(bo), "start fresh");
  assert.equal(openFor({ ...ana, role: "admin" }).ask()(ana), "start fresh");
});

test("still knows who the page is for when an answer never came", () => {
  const page = openFor(ana);
  page.ask();
  assert.equal(page.changed(bo), "start fresh");
});

test("ignores an answer from before someone signed in", () => {
  const page = createPageOwner();
  const answer = page.ask();
  page.changed(ana);
  assert.equal(answer(null), "too late");
  assert.equal(page.ask()(ana), "carry on");
});
