/** Forgetting one link in the interview leaves the others where they are, also after a reload. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { usableLink, withoutAddress } from "../client/src/features/onboarding/link-address";
import {
  addingLink,
  newestLink,
  withoutLink,
  withSavedCards,
} from "../client/src/features/onboarding/link-cards";
import { cvAddition, linkAddition } from "../client/src/features/onboarding/profile-additions";
import {
  forgetAddition,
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
const added = (link: typeof work, typed = link.sourceUrl): Message[] => [
  { id: String(ids++), role: "user", text: addingLink(typed) },
  { id: String(ids++), role: "assistant", text: "Here's a quick profile.", link },
];
const cards = (messages: Message[]) => messages.flatMap((m) => (m.link ? [m.link.sourceUrl] : []));

function tabStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    key: (i: number) => Array.from(items.keys())[i] ?? null,
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
    clear: () => items.clear(),
  };
}

function afterReload(messages: Message[], linkProfile = newestLink(messages)) {
  const storage = tabStorage();
  const rest = { openingLine: "Hello", draft: "", cv: null, waiting: [] };
  saveInterview(null, { ...rest, userId: "ana", messages, linkProfile }, storage);
  return loadInterview(null, "ana", storage)!;
}

test("one link is saved and one is waiting: only the forgotten one's card goes", () => {
  for (const [saved, waiting] of [[work, garden], [garden, work]] as const) {
    const before = withSavedCards([...added(work), ...added(garden)], linkAddition(saved, null));
    const messages = withoutLink(before, linkAddition(waiting, null));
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
  assert.deepEqual(cards(withoutLink(messages, linkAddition(garden, null))), [work.sourceUrl]);
  assert.deepEqual(withoutLink(messages, cvAddition("cv.pdf", work.summary, null)), messages);
});

test("the same link twice: both cards go, but not one from when it was saved", () => {
  const forgotten = linkAddition(work, null);
  assert.deepEqual(cards(withoutLink([...added(work), ...added(work)], forgotten)), []);
  const again = [...withSavedCards(added(work), forgotten), ...added(work)];
  assert.deepEqual(withoutLink(again, forgotten)[1], again[1]);
  assert.deepEqual(cards(withoutLink(again, forgotten)), [work.sourceUrl]);
});

test("a chat saved before each card kept its own link still shows its cards", () => {
  const older = added(work).map(({ link, ...m }) => (link ? { ...m, linkProfileResult: true } : m));
  assert.deepEqual(cards(afterReload(older, work).messages), [work.sourceUrl]);
});

const KEY = "k3y-0f-ana";
const shared = { ...page("files"), sourceUrl: `https://files.example.org/ana/cv?key=${KEY}` };
const said = (role: Message["role"], text: string): Message => ({ id: String(ids++), role, text });

test("a forgotten link's address is gone from the whole chat, and their own words stay", () => {
  const typed = `https://short.example.org/${KEY}`;
  const messages = [
    ...added(work),
    ...added(shared, typed),
    said("user", `I sail. My CV is at ${typed}, and I also knit.`),
    said("assistant", `Thanks! I see ${shared.sourceUrl}. What do you knit?`),
  ];
  const after = withoutLink(messages, linkAddition(shared, null));
  assert.doesNotMatch(JSON.stringify(after), new RegExp(`${KEY}|About files`));
  assert.deepEqual(after.slice(0, 2), messages.slice(0, 2));
  assert.deepEqual(
    after.slice(2).map((m) => m.text),
    [
      "I'm adding a link: short.example.org",
      "We've left out the link files.example.org.",
      "I sail. My CV is at short.example.org, and I also knit.",
      "Thanks! I see files.example.org. What do you knit?",
    ],
  );
});

test("an address is found however it is written, and nothing else is touched", () => {
  const address = `https://www.files.example.org/ana/cv?key=${KEY}`;
  const site = "files.example.org";
  for (const [before, after] of [
    [`see files.example.org/ana/cv?key=${KEY}.`, `see ${site}.`],
    [`HTTP://Files.Example.org/ana/cv/?key=${KEY}#top`, site],
    [`[${address}](${address}), "${address}"`, `[${site}](${site}), "${site}"`],
    [`(${address})\n${address}&page=2`, `(${site})\n${site}`],
    [`${address},https://garden.example.org/`, `${site},https://garden.example.org/`],
    [`\u770b${address}\u3002`, `\u770b${site}\u3002`],
    ["it's files.example.org/ana/cv", `it's ${site}`],
  ]) {
    assert.equal(withoutAddress(before!, address), after);
  }
  for (const other of [
    "ana@files.example.org",
    "https://my.files.example.org/ana/cv",
    "https://files.example.org.uk/ana/cv",
    "https://files.example.org/ana/cv.pdf",
    "https://files.example.org/ana/cv-2",
    "https://files.example.org/ana/cv?key=another",
    "no links at all",
  ]) {
    assert.equal(withoutAddress(other, address), other);
  }
  assert.equal(
    withoutAddress("https://example.org/watch?v=2", "https://example.org/watch"),
    "https://example.org/watch?v=2",
  );
  assert.equal(
    withoutAddress("at https://b\u00fccher.example/ana now", "https://b\u00fccher.example/ana"),
    "at xn--bcher-kva.example now",
  );
  assert.equal(withoutAddress("anything", "not an address"), "anything");
});

test("a sign-up form keeps a name only from a link that stays", () => {
  const form = (firstName: string, from?: string): Message => ({
    ...said("assistant", ""),
    authCardMode: "register",
    authRegisterNamePrefill: { firstName, lastName: "", from },
  });
  const messages = [
    ...added(work),
    ...added(garden),
    form("work", work.sourceUrl),
    form("garden", garden.sourceUrl),
    form("garden"), // from before forms knew where a name came from
    form("Ana"),
  ];
  const left = withoutLink(messages, linkAddition(garden, null)).slice(4);
  assert.deepEqual(
    left.map((m) => m.authRegisterNamePrefill?.firstName),
    ["work", undefined, undefined, "Ana"],
  );
});

test("forgetting takes a link or CV out of every saved chat in the tab", () => {
  const storage = tabStorage();
  const older = added(shared).map(({ link, ...m }) => (link ? { ...m, linkProfileResult: true } : m));
  const cv = { fileName: "ana.pdf", summary: "Knots and maps", preview: "Knots and maps" };
  const draft = `And ${shared.sourceUrl} too`;
  const rest = { openingLine: "Hello", userId: "ana", cv, draft };
  const waiting = [linkAddition(shared, "ana"), cvAddition(cv.fileName, cv.summary, "ana")];
  saveInterview(null, { ...rest, messages: added(shared), linkProfile: shared, waiting }, storage);
  saveInterview("invite", { ...rest, messages: older, linkProfile: shared, waiting }, storage);

  forgetAddition(waiting[0]!, false, storage);
  for (const invite of [null, "invite"]) {
    const saved = loadInterview(invite, "ana", storage)!;
    assert.doesNotMatch(JSON.stringify(saved), new RegExp(`${KEY}|About files`));
    assert.equal(saved.draft, "And files.example.org too");
    assert.deepEqual([saved.cv, saved.waiting], [cv, [waiting[1]]]);
  }
  forgetAddition(waiting[1]!, false, storage);
  const saved = loadInterview(null, "ana", storage)!;
  assert.deepEqual([saved.cv, saved.waiting], [null, []]);
});

test("an address with a space, a quote or a < in it is found too", () => {
  for (const odd of ["Ana CV.pdf", 'Ana"CV.pdf', "a<b", "Ana (new) CV.pdf"]) {
    const typed = `https://files.example.org/${odd}?key=${KEY}`;
    const link = { ...shared, sourceUrl: new URL(typed).href };
    for (const source of [link.sourceUrl, "https://elsewhere.example.org/"]) {
      const messages = [
        ...added({ ...link, sourceUrl: source }, typed),
        said("user", `It's ${typed}, and files.example.org/${odd}?key=${KEY} too`),
        said("assistant", `I see ${link.sourceUrl}.`),
      ];
      const after = withoutLink(messages, linkAddition({ ...link, sourceUrl: source }, null));
      assert.doesNotMatch(JSON.stringify(after), new RegExp(KEY));
      assert.equal(after[0]!.text, "I'm adding a link: files.example.org");
      assert.equal(after[2]!.text, "It's files.example.org, and files.example.org too");
    }
  }
});

test("a link that stays keeps its address, also when it's the same page", () => {
  const kept = { ...work, sourceUrl: "https://files.example.org/ana/cv" };
  const messages = [
    ...added(kept),
    ...added(shared),
    said("user", `Both ${kept.sourceUrl} and ${shared.sourceUrl}`),
  ];
  const after = withoutLink(messages, linkAddition(shared, null));
  assert.deepEqual(after.slice(0, 2), messages.slice(0, 2));
  assert.equal(after[4]!.text, `Both ${kept.sourceUrl} and files.example.org`);
  const other = withoutLink(messages, linkAddition(kept, null));
  assert.deepEqual(other.slice(2, 4), messages.slice(2, 4));
});

test("after a failed save, the line says that it may be on the profile", () => {
  const [, card] = withoutLink(added(work), linkAddition(work, null), true);
  assert.equal(
    card!.text,
    "We've left out the link work.example.org. If it did reach your profile, you can take it off on your dashboard.",
  );
});

test("a link can be typed with or without https, and what can't be a public page isn't one", () => {
  assert.equal(usableLink(" example.org "), "https://example.org");
  assert.equal(usableLink("linkedin.com/in/ana-example"), "https://linkedin.com/in/ana-example");
  assert.equal(usableLink("HTTP://example.org/a?b=c"), "HTTP://example.org/a?b=c");
  assert.equal(usableLink("bücher.example:8080/a b"), "https://bücher.example:8080/a b");
  for (const typed of ["", "  ", "https://", "example", "my website", "ana@example.org", "mailto:ana@example.org", "ftp://example.org", "https://example."]) {
    assert.equal(usableLink(typed), null, typed);
  }
});
