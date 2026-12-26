/** What someone reads when their invite didn't work. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { inviteNotice } from "../client/src/features/onboarding/invite-notice";

type State = Parameters<typeof inviteNotice>[0];
const notice = (state: Partial<State>) =>
  inviteNotice({ validity: "valid", source: "link", signedIn: false, used: false, ...state });

const broken = {
  expired_time: /has expired, so it no longer works/,
  exhausted_uses: /has already been used, so it no longer works/,
  revoked: /was cancelled, so it no longer works/,
  not_found: /link doesn't work\. Part of it may be missing/,
} as const;
const kinds = Object.keys(broken) as (keyof typeof broken)[];

test("each way an invite can fail has its own sentence, and says what to do", () => {
  for (const signedIn of [false, true]) {
    const texts = kinds.map((validity) => {
      const text = notice({ validity, signedIn })!;
      assert.match(text, broken[validity]);
      assert.match(text, /ask the person who sent it for a new one, or carry on without it\.$/i);
      return text;
    });
    assert.equal(new Set(texts).size, kinds.length);
  }
});

test("someone signed out who used it up themselves hears that they can log in", () => {
  assert.match(notice({ validity: "exhausted_uses" })!, /If it was you who used it, log in\./);
  assert.doesNotMatch(notice({ validity: "exhausted_uses", signedIn: true })!, /log in/);
});

test("an invite that works says nothing", () => {
  for (const source of ["link", "page"] as const) {
    for (const used of [false, true, "asking", "unchecked"] as const) {
      assert.equal(notice({ source, used, signedIn: true }), null);
    }
  }
});

test("someone who came in through the invite isn't told that it failed", () => {
  for (const validity of kinds) {
    assert.equal(notice({ validity, signedIn: true, used: true }), null);
    assert.equal(notice({ validity, signedIn: true, used: "asking" }), null, "nor while we're finding out");
  }
});

test("when we couldn't check, it says so and doesn't call the invite bad", () => {
  const unchecked = [
    notice({ validity: "unchecked" }),
    notice({ validity: "unchecked", signedIn: true, used: "asking" }),
    ...kinds.map((validity) => notice({ validity, signedIn: true, used: "unchecked" })),
    notice({ validity: "something new" as State["validity"] }),
  ];
  for (const text of unchecked) {
    assert.match(text!, /We couldn't check your invite just now.*Reload the page to try again/);
    assert.doesNotMatch(text!, /no longer works|expired|already been used|cancelled|doesn't work/);
  }
});

test("a page that brings its own invite doesn't send anyone to the person who sent it", () => {
  for (const validity of [...kinds, "unchecked"] as const) {
    const text = notice({ validity, source: "page" })!;
    assert.match(text, /invite that comes with this page/);
    assert.match(text, /carry on without it/);
    assert.doesNotMatch(text, /person who sent it/);
  }
});
