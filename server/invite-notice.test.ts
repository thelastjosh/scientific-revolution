/** What someone reads when their invite didn't work. */
import assert from "node:assert/strict";
import { test } from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { inviteNotice, inviteStands } from "../client/src/features/onboarding/invite-notice";
import { OnboardingAuthCard } from "../client/src/features/onboarding/OnboardingAuthCard";

// The page's build brings React along by itself. Here, the card looks for it.
Object.assign(globalThis, { React });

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

/** The sign-up form someone gets with an invite made out to Ada, who may not be them. */
function form(state: Pick<State, "validity" | "used">) {
  const stands = inviteStands(state);
  const ada = { token: "made-up", firstName: "Ada", email: "ada@example.org", description: "Met Ada.", researchSummary: null };
  const html = renderToStaticMarkup(
    React.createElement(OnboardingAuthCard, {
      inviteProfile: stands === "no" ? null : ada,
      inviteEmailFixed: stands === "yes",
      onLogin: async () => {},
      onRegister: async () => {},
    }),
  );
  const email = /<input[^>]*name="email"[^>]*>/.exec(html)![0];
  return { html, email: /value="([^"]*)"/.exec(email)?.[1] ?? "", fixed: /readonly/i.test(email) };
}

test("without a working invite, people sign up with their own name and address", () => {
  for (const validity of kinds) {
    for (const used of [false, "asking", "unchecked"] as const) {
      const { html, email, fixed } = form({ validity, used });
      assert.deepEqual({ email, fixed }, { email: "", fixed: false }, validity);
      assert.doesNotMatch(html, /Ada|invitation/, validity);
    }
  }
});

test("a working invite keeps its address in the form, and fixed", () => {
  const { html, email, fixed } = form({ validity: "valid", used: false });
  assert.deepEqual({ email, fixed }, { email: "ada@example.org", fixed: true });
  assert.match(html, /value="Ada"/);
  assert.match(html, /Your invitation is for this address/);
});

test("when we couldn't check the invite, its address is filled in but can be changed", () => {
  const { html, email, fixed } = form({ validity: "unchecked", used: false });
  assert.deepEqual({ email, fixed }, { email: "ada@example.org", fixed: false });
  assert.doesNotMatch(html, /Your invitation is for this address/);
});
