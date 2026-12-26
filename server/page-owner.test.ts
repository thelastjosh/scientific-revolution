/** What the page does when someone signs in or out. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { asksToSignIn, createPageOwner, offerMayShow } from "../client/src/features/auth/page-owner";
import { isAdminUser, isFellowshipReviewer, USER_ROLES } from "./admin-access";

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

const canOpen = (role: string) =>
  [isFellowshipReviewer, isAdminUser].filter((may) => may({ role, email: "ana@example.org" })).length;

test("keeps the page when a role opens more, and starts fresh when it opens less", () => {
  for (const from of USER_ROLES) {
    for (const to of USER_ROLES.filter((role) => role !== from)) {
      const settled = canOpen(to) > canOpen(from) ? "more access" : "start fresh";
      assert.equal(openFor({ ...ana, role: from }).ask()({ ...ana, role: to }), settled, `${from} to ${to}`);
      const page = openFor({ ...ana, role: from });
      assert.equal(page.ask()(null), "session ended");
      assert.equal(page.signedIn({ ...ana, role: to }), settled, `${from} to ${to}, signing in again`);
    }
  }
});

test("says once that a role opens more, and starts fresh when it's taken back", () => {
  const page = openFor(ana);
  assert.equal(page.ask()({ ...ana, role: "admin" }), "more access");
  assert.equal(page.ask()({ ...ana, role: "admin" }), "carry on");
  assert.equal(page.ask()(ana), "start fresh");
});

test("starts fresh for a role it doesn't know", () => {
  assert.equal(openFor(ana).ask()({ ...ana, role: "editor" }), "start fresh");
  assert.equal(openFor({ ...ana, role: "editor" }).ask()({ ...ana, role: "admin" }), "start fresh");
});

test("starts fresh for someone else, whatever their role", () => {
  for (const role of USER_ROLES) {
    assert.equal(openFor(ana).ask()({ ...bo, role }), "start fresh", role);
    assert.equal(openFor(ana).signedIn({ ...bo, role }), "start fresh", role);
  }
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

const offer = "/match/offer/abc123";

test("an offer stays when a session ends, and other pages ask for the sign-in", () => {
  for (const path of [offer, `${offer}/`, "/Match/Offer/abc123"]) {
    assert.equal(asksToSignIn(path, false), false, path);
  }
  for (const path of ["/", "/dashboard", "/admin", "/profile", "/match/offer/", `${offer}/more`, `/x${offer}`]) {
    assert.equal(asksToSignIn(path, false), true, path);
  }
});

test("asks for the sign-in when someone comes back to an offer after the session ended", () => {
  assert.equal(asksToSignIn(offer, true), true);
});

test("an offer opened without signing in shows for whoever has the link", () => {
  for (const here of ["unknown", null, "ana"]) assert.equal(offerMayShow(null, here, false), true);
});

test("an offer opened by someone signed in shows for them, and not for the next person", () => {
  assert.equal(offerMayShow("ana", "ana", false), true);
  assert.equal(offerMayShow("ana", "unknown", false), "wait");
  assert.equal(offerMayShow("ana", null, false), false, "the back button, after the session ended");
  for (const reloaded of [true, false]) assert.equal(offerMayShow("ana", "bo", reloaded), false);
});

test("loading an offer again after the session ended keeps it", () => {
  assert.equal(offerMayShow("ana", "unknown", true), "wait");
  assert.equal(offerMayShow("ana", null, true), true);
});
