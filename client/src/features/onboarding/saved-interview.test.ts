import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import {
  claimSavedInterviews,
  clearSavedInterviews,
  continuesInterview,
  forgetWaiting,
  loadInterview,
  saveInterview,
  type SavedInterview,
} from "./saved-interview";

const HOUR = 60 * 60 * 1000;

function memoryStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    key: (i) => Array.from(items.keys())[i] ?? null,
    getItem: (k) => items.get(k) ?? null,
    setItem: (k, v) => void items.set(k, v),
    removeItem: (k) => void items.delete(k),
    clear: () => items.clear(),
  };
}

const interview: SavedInterview = {
  userId: null,
  openingLine: "How can you help?",
  messages: [
    { id: "1", role: "user", text: "I can translate." },
    { id: "2", role: "assistant", text: "Which languages?" },
    { id: "3", role: "assistant", text: "", authCardMode: "register", authRegisterNamePrefill: { firstName: "Ada", lastName: "Example" } },
  ],
  draft: "Welsh and",
  linkProfile: { displayName: "Ada Example", title: null, summary: "Translator", sourceUrl: "https://example.org", fromSearch: false },
  cv: { fileName: "cv.pdf", summary: "Ten years of translation", preview: "## CV" },
  waiting: [{ kind: "link", source: "https://example.org", summary: "Translator", addedBy: null }],
};

let storage: Storage;
beforeEach(() => {
  storage = memoryStorage();
});

test("brings back everything after a reload", () => {
  saveInterview(null, interview, storage);
  assert.deepEqual(loadInterview(null, null, storage), interview);
});

test("puts a message that got no answer back in the box", () => {
  const messages = [...interview.messages, { id: "4", role: "user" as const, text: "Welsh" }];
  saveInterview(null, { ...interview, messages, draft: "" }, storage);
  const loaded = loadInterview(null, null, storage);
  assert.deepEqual(loaded?.messages, interview.messages);
  assert.equal(loaded?.draft, "Welsh");
});

test("keeps each invite's interview apart", () => {
  saveInterview("invite-a", interview, storage);
  assert.equal(loadInterview("invite-b", null, storage), null);
  assert.equal(loadInterview(null, null, storage), null);
  assert.deepEqual(loadInterview("invite-a", null, storage), interview);
});

test("an interview from before signing in stays with the person who signs in", () => {
  saveInterview(null, interview, storage);
  assert.deepEqual(loadInterview(null, "ada", storage), interview);
});

test("an account's interview waits while they are signed out, whatever is typed in between", () => {
  const theirs = { ...interview, userId: "ada" };
  saveInterview(null, theirs, storage);
  assert.equal(loadInterview(null, null, storage), null);
  saveInterview(null, { ...interview, messages: [], draft: "" }, storage);
  assert.deepEqual(loadInterview(null, "ada", storage), theirs);
});

test("an account's interview is forgotten, not shown, when someone else signs in", () => {
  saveInterview(null, { ...interview, userId: "ada" }, storage);
  assert.equal(loadInterview(null, "grace", storage), null);
  claimSavedInterviews("grace", storage);
  assert.equal(storage.length, 0);
});

test("signing in makes saved interviews the account's own", () => {
  saveInterview(null, interview, storage);
  saveInterview("invite-a", interview, storage);
  saveInterview("invite-b", { ...interview, userId: "grace" }, storage);
  claimSavedInterviews("ada", storage);
  assert.equal(loadInterview("invite-b", "ada", storage), null);
  assert.deepEqual(loadInterview(null, "ada", storage), { ...interview, userId: "ada" });
  assert.equal(loadInterview(null, "grace", storage), null);
  assert.equal(loadInterview("invite-a", null, storage), null);
  claimSavedInterviews("grace", storage);
  assert.equal(storage.length, 0);
});

test("claiming keeps the day it was saved, and drops a copy it can't read", () => {
  saveInterview(null, interview, storage, 0);
  storage.setItem("sr_interview:broken", "{oops");
  claimSavedInterviews("ada", storage);
  assert.equal(storage.length, 1);
  assert.equal(loadInterview(null, "ada", storage, 25 * HOUR), null);
});

test("an account's interview is hidden but kept while we can't tell who is here", () => {
  saveInterview(null, { ...interview, userId: "ada" }, storage);
  assert.equal(loadInterview(null, undefined, storage), null);
  assert.deepEqual(loadInterview(null, "ada", storage), { ...interview, userId: "ada" });
});

test("is dropped after a day", () => {
  saveInterview(null, interview, storage, 0);
  assert.deepEqual(loadInterview(null, null, storage, 23 * HOUR), interview);
  assert.equal(loadInterview(null, null, storage, 25 * HOUR), null);
  assert.equal(storage.length, 0);
});

test("starting over forgets every interview and nothing else", () => {
  storage.setItem("sr_hc_passed_at", "1");
  saveInterview(null, interview, storage);
  saveInterview("invite-a", interview, storage);
  clearSavedInterviews(storage);
  assert.equal(storage.length, 1);
  assert.equal(storage.getItem("sr_hc_passed_at"), "1");
});

test("an empty chat leaves nothing behind", () => {
  saveInterview(null, interview, storage);
  saveInterview(null, { ...interview, messages: [], draft: " " }, storage);
  assert.equal(storage.length, 0);
});

test("a damaged copy, or a browser that blocks storage, means a fresh start", () => {
  storage.setItem("sr_interview:", "{oops");
  assert.equal(loadInterview(null, null, storage), null);
  storage.setItem("sr_interview:", JSON.stringify({ messages: "no" }));
  assert.equal(loadInterview(null, null, storage), null);
  const full = memoryStorage();
  full.setItem = () => {
    throw new Error("QuotaExceededError");
  };
  assert.doesNotThrow(() => saveInterview(null, interview, full));
  assert.doesNotThrow(() => saveInterview(null, interview, null));
  assert.equal(loadInterview(null, null, null), null);
});

test("knows when a saved chat carries on from an emailed interview", () => {
  const emailed = [{ role: "user" as const, content: "I can translate." }];
  assert.equal(continuesInterview(interview, emailed), true);
  assert.equal(continuesInterview(interview, []), true);
  assert.equal(continuesInterview(interview, [{ role: "user", content: "Something else" }]), false);
  const longer = [...interview.messages, { id: "4", role: "user" as const, text: "x" }].map((m) => ({ role: m.role, content: m.text }));
  assert.equal(continuesInterview(interview, longer), false);
});

test("a copy from before links and CVs waited still has them saved", () => {
  const { waiting: _waiting, ...older } = interview;
  storage.setItem("sr_interview:", JSON.stringify({ ...older, savedAt: Date.now() }));
  assert.deepEqual(loadInterview(null, null, storage)?.waiting, [
    { kind: "link", source: "https://example.org", summary: "Translator", addedBy: null },
    { kind: "cv", source: "cv.pdf", summary: "Ten years of translation", addedBy: null },
  ]);
});

test("what is on the profile no longer waits, and the rest of the copy stays", () => {
  saveInterview(null, interview, storage);
  forgetWaiting(interview.waiting[0]!, storage);
  assert.deepEqual(loadInterview(null, null, storage), { ...interview, waiting: [] });
  storage.setItem("sr_interview:broken", "{oops");
  assert.doesNotThrow(() => forgetWaiting(interview.waiting[0]!, storage));
});
