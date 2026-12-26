/** Forgetting one link in the interview leaves the others where they are, also after a reload. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { newestLink, withoutCards, withSavedCards } from "../client/src/features/onboarding/link-cards";
import { cvAddition, linkAddition } from "../client/src/features/onboarding/profile-additions";
import {
  loadInterview,
  saveInterview,
  type SavedInterview,
} from "../client/src/features/onboarding/saved-interview";

type Message = SavedInterview["messages"][number];

const page = (name: string) => ({
  displayName: name,
  title: null,
  summary: `About ${name}`,
  sourceUrl: `https://${name}.example.org/`,
  fromSearch: false,
});
const work = page("work");
const garden = page("garden");

let ids = 0;
const added = (link: typeof work): Message[] => [
  { id: String(ids++), role: "user", text: `I'm adding a link: ${link.sourceUrl}` },
  { id: String(ids++), role: "assistant", text: "Here's a quick profile.", link },
];
const cards = (messages: Message[]) => messages.flatMap((m) => (m.link ? [m.link.sourceUrl] : []));

function afterReload(messages: Message[], linkProfile = newestLink(messages)) {
  const items = new Map<string, string>();
  const storage = {
    get length() {
      return items.size;
    },
    key: (i: number) => Array.from(items.keys())[i] ?? null,
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
    clear: () => items.clear(),
  };
  const rest = { openingLine: "Hello", draft: "", cv: null, waiting: [] };
  saveInterview(null, { ...rest, userId: "ana", messages, linkProfile }, storage);
  return loadInterview(null, "ana", storage)!;
}

test("one link is saved and one is waiting: only the forgotten one's card goes", () => {
  for (const [saved, waiting] of [[work, garden], [garden, work]] as const) {
    const before = withSavedCards([...added(work), ...added(garden)], linkAddition(saved, null));
    const messages = withoutCards(before, linkAddition(waiting, null));
    assert.deepEqual(cards(messages), [saved.sourceUrl]);
    assert.equal(newestLink(messages), saved);

    const reloaded = afterReload(messages);
    assert.deepEqual(cards(reloaded.messages), [saved.sourceUrl]);
    assert.deepEqual(newestLink(reloaded.messages), saved);
    assert.equal(reloaded.messages.length, before.length);
    assert.equal(reloaded.draft, "", "a forgotten link doesn't come back in the message box");
  }
});

test("a link that is waiting too keeps its card, and a CV takes none away", () => {
  const messages = [...added(work), ...added(garden)];
  assert.deepEqual(cards(withoutCards(messages, linkAddition(garden, null))), [work.sourceUrl]);
  assert.deepEqual(withoutCards(messages, cvAddition("cv.pdf", work.summary, null)), messages);
});

test("the same link twice: both cards go, but not one from when it was saved", () => {
  const forgotten = linkAddition(work, null);
  assert.deepEqual(cards(withoutCards([...added(work), ...added(work)], forgotten)), []);
  const again = [...withSavedCards(added(work), forgotten), ...added(work)];
  assert.deepEqual(withoutCards(again, forgotten)[1], again[1]);
  assert.deepEqual(cards(withoutCards(again, forgotten)), [work.sourceUrl]);
});

test("a chat saved before each card kept its own link still shows its cards", () => {
  const older = added(work).map(({ link, ...m }) => (link ? { ...m, linkProfileResult: true } : m));
  assert.deepEqual(cards(afterReload(older, work).messages), [work.sourceUrl]);
});
