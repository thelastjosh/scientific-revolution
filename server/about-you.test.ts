/** The text about someone from the interview: only their words, only after a yes, and never twice. No database needed. */
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { FELLOWSHIP_INVITE } from "@shared/fellowship-pilot";
import { PROFILE_TEXT_LINE } from "@shared/onboarding-opening";
import type { OnboardingInvite } from "@shared/schema";
import {
  aboutYouIn,
  changeAboutYou,
  ownAnswers,
  splitProfileText,
  uploadedCv,
  withAboutYou,
  withReply,
} from "../client/src/features/onboarding/about-you";
import { addingLink } from "../client/src/features/onboarding/link-cards";
import {
  cvAddition,
  interviewAddition,
  linkAddition,
  mergeAddition,
  withAddition,
} from "../client/src/features/onboarding/profile-additions";
import {
  claimSavedInterviews,
  forgetAddition,
  forgetWaiting,
  loadInterview,
  saveInterview,
  type SavedInterview,
} from "../client/src/features/onboarding/saved-interview";
import { aboutThemselves } from "./matchmaking/profile-text";
import { completeOnboardingReply } from "./onboarding-chat";

type Message = SavedInterview["messages"][number];

let ids = 0;
const newId = () => String(ids++);
const says = (text: string): Message => ({ id: newId(), role: "user", text });
const hears = (text: string): Message => ({ id: newId(), role: "assistant", text });
const text = "I bake bread.\n\nI'd like to teach it.";
const reply = `Thanks!\n\n${PROFILE_TEXT_LINE}\n${text}`;
const ana = { id: "ana", firstName: "Ana", lastName: "Example" };

function tabStorage(): Storage {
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

test("the text comes out of the reply, however the model writes the line above it", () => {
  assert.deepEqual(splitProfileText(reply), { said: "Thanks!", profileText: text });
  assert.deepEqual(splitProfileText(`**${PROFILE_TEXT_LINE}**\n${text}`), { said: "", profileText: text });
  assert.deepEqual(splitProfileText(`Done.\n${PROFILE_TEXT_LINE.toUpperCase()} I bake.`), { said: "Done.", profileText: "I bake." });
  const line = PROFILE_TEXT_LINE;
  for (const odd of [
    `"${line}"`, `“${line}”`, "**Text for your profile**:", `- ${line}`, `1. ${line}`, `### ${line}`, `<b>${line}</b>`,
    "Text for your profile", "Text for your profile :", "Here is the text for your profile:", `---\n${line}`,
  ]) {
    assert.deepEqual(splitProfileText(`Thanks!\n${odd}\n${text}`), { said: "Thanks!", profileText: text }, odd);
  }
  assert.deepEqual(splitProfileText(`Thanks! ${line}\n"I bake."`), { said: "Thanks!", profileText: "I bake." });
  for (const nothing of ["", "\n", "\n**", "\n---"]) {
    assert.deepEqual(splitProfileText(`Thanks!\n${line}${nothing}`), { said: "Thanks!", profileText: "" });
  }
  for (const other of ["What would you like on your profile?", "What should the text for your profile say?", "Shall I write the text for your profile?"]) {
    assert.equal(splitProfileText(other), null);
  }
});

test("a line with nothing below it brings an empty box, or leaves theirs as it is", () => {
  const empty = `Thanks!\n${PROFILE_TEXT_LINE}`;
  assert.deepEqual(aboutYouIn(withReply([], empty, newId)), { text: "" });
  const first = withReply([], reply, newId);
  assert.deepEqual(aboutYouIn(withReply(first, empty, newId)), { text });
  const theirs = changeAboutYou(first, { text: "I sail.", edited: true });
  for (const said of [empty, PROFILE_TEXT_LINE]) {
    const later = withReply(theirs, said, newId);
    assert.deepEqual(aboutYouIn(later), aboutYouIn(theirs));
    assert.ok(later.at(-1)!.text && !later.at(-1)!.text.includes(PROFILE_TEXT_LINE));
  }
});

test("the text goes in a box to change, not in the chat", () => {
  const messages = withReply([says("I bake")], reply, newId);
  assert.deepEqual(aboutYouIn(messages), { text });
  assert.ok(!messages.some((m) => m.text.includes("bread")));
  assert.ok(!messages.some((m) => m.text.includes(PROFILE_TEXT_LINE)));
});

test("a newer text takes the place of one they left alone, and never of what they wrote or said yes to", () => {
  const first = withReply([], reply, newId);
  const newer = reply.replace("bread", "cakes");
  const second = withReply(first, newer, newId);
  assert.equal(second.filter((m) => m.inlineProfilePreview).length, 1);
  assert.match(aboutYouIn(second)!.text, /cakes/);
  assert.ok(second.at(-1)!.inlineProfilePreview);

  for (const change of [{ text: "I sail.", edited: true }, { answer: "yes" as const }]) {
    const theirs = changeAboutYou(first, change);
    const later = withReply(theirs, newer, newId);
    assert.deepEqual(aboutYouIn(later), aboutYouIn(theirs));
    assert.match(later.at(-1)!.text, /^Thanks!\n\nI bake cakes/);
  }
});

test("starting from their answers takes what they said, and nothing that we or our buttons said", () => {
  const messages = [
    says("Help me onboard"),
    hears("What do you do?"),
    says("I bake bread."),
    says(addingLink("https://ana.example.org/")),
    says(uploadedCv("cv.pdf")),
    says("Continue interview"),
    hears("Your agent says you also run a school."),
    says("I'd like to edit my profile"),
    says("I'd like to teach it."),
  ];
  assert.equal(ownAnswers(messages), text);
  assert.equal(ownAnswers(messages, " On Sundays. "), `${text}\n\nOn Sundays.`);
  assert.equal(ownAnswers([says("Help me onboard")]), "");
});

test("it goes below what they wrote, once", () => {
  const profileMarkdown = "# Mine, by hand  \n";
  const said = interviewAddition(text, null);
  const once = mergeAddition({ ...ana, bio: "Sailor", profileMarkdown }, said)!;
  assert.deepEqual(once, { profileMarkdown: `${profileMarkdown}\n\n## From the Interview\n\n${text}` });
  assert.equal(mergeAddition({ ...ana, bio: "Sailor", ...once }, said), null);
  // Saved on the dashboard since, on a computer that ends its lines another way.
  assert.equal(mergeAddition({ ...ana, bio: null, profileMarkdown: once.profileMarkdown.replace(/\n/g, "\r\n") }, said), null);
  assert.deepEqual(withAddition([said], interviewAddition("Newer", null)), [interviewAddition("Newer", null)]);
});

test("the bio, which the fellowship's reviewers read, gets it too, without losing a word", () => {
  const said = interviewAddition(text, null);
  const start = { ...ana, bio: null, profileMarkdown: null };
  assert.equal(mergeAddition(start, said)!.bio, text);

  // A CV was first, so the bio is a copy of it.
  const cv = mergeAddition(start, cvAddition("cv.pdf", "Ten years of baking", null))!;
  const both = mergeAddition({ ...ana, bio: cv.bio!, profileMarkdown: cv.profileMarkdown }, said)!;
  assert.equal(both.bio, `Ten years of baking\n\n## From the Interview\n\n${text}`);
  // The CV still counts as a CV.
  assert.deepEqual(aboutThemselves({ ...ana, bio: both.bio!, profileMarkdown: both.profileMarkdown }), {
    bio: text,
    additions: "Ten years of baking",
  });

  // A CV that came after the bio stays out of it: they were only asked about the text.
  const later = `I bake\n\n## CV Import\nSource file: cv.pdf\n\nTen years of baking`;
  const added = mergeAddition({ ...ana, bio: "I bake", profileMarkdown: later }, said)!;
  assert.equal(added.bio, `I bake\n\n## From the Interview\n\n${text}`);
  assert.equal(aboutThemselves({ ...ana, bio: added.bio!, profileMarkdown: added.profileMarkdown }).additions, "Ten years of baking");
  assert.equal(aboutThemselves({ ...ana, bio: added.bio!, profileMarkdown: added.profileMarkdown }).bio!.split("I bake\n").length, 2);
  // The start of a line isn't a copy.
  assert.equal(mergeAddition({ ...ana, bio: "I bake", profileMarkdown: "I bake bread at home." }, said)!.bio, undefined);

  // Reviewers read no further than the first 6,000 characters.
  const long = "x".repeat(5_990);
  assert.equal(mergeAddition({ ...ana, bio: long, profileMarkdown: long }, said)!.bio, undefined);
  const most = "x".repeat(5_000);
  const cut = mergeAddition({ ...ana, bio: most, profileMarkdown: most }, interviewAddition("I bake. ".repeat(300), null))!;
  assert.ok(cut.bio!.length > 5_900 && cut.bio!.length <= 6_000);
  const longer = "x".repeat(7_000);
  assert.equal(mergeAddition({ ...ana, bio: longer.slice(0, 6_000), profileMarkdown: longer }, said)!.bio, undefined);
});

test("the matcher counts it as their own words, without our heading", () => {
  const about = (profileMarkdown: string) => aboutThemselves({ ...ana, bio: null, profileMarkdown });
  assert.deepEqual(about(`Sailor\n\n## From the Interview\n\n${text}`), { bio: `Sailor\n\n\n${text}`, additions: null });
  assert.deepEqual(about(`## CV Import\nSource file: cv.pdf\n\nKnots\n\nfrom the interview\n${text}`), { bio: text, additions: "Knots" });
});

const work = { displayName: "Work", title: null, summary: "Bakery", sourceUrl: "https://work.example.org/a", fromSearch: false };
const interview = (about: Message["about"], waiting: SavedInterview["waiting"]): SavedInterview => ({
  userId: null,
  openingLine: "How can you help?",
  messages: [
    says("I bake"),
    says(addingLink(work.sourceUrl)),
    { ...hears("Here's a quick profile."), link: work },
    ...withAboutYou<Message>([], newId(), about!),
  ],
  draft: "",
  linkProfile: work,
  cv: null,
  waiting,
});

test("a reload keeps the text and the answer, and a yes from before signing in still has to be asked about", () => {
  const storage = tabStorage();
  const said = interviewAddition(text, null);
  const before = interview({ text, edited: true, answer: "yes" }, [said]);
  saveInterview(null, before, storage);
  assert.deepEqual(loadInterview(null, null, storage), before);
  claimSavedInterviews("bo", storage);
  assert.equal(loadInterview(null, "bo", storage)!.waiting[0]!.addedBy, null);
  forgetWaiting(said, storage);
  assert.deepEqual(loadInterview(null, "bo", storage)!.waiting, []);
});

test("forgetting a link takes its address out of the text, also when it's waiting", () => {
  const storage = tabStorage();
  const withLink = `I bake, see ${work.sourceUrl}.`;
  const link = linkAddition(work, null);
  saveInterview(null, interview({ text: withLink, answer: "yes" }, [link, interviewAddition(withLink, null)]), storage);
  forgetAddition(link, false, storage);
  const after = loadInterview(null, null, storage)!;
  assert.equal(aboutYouIn(after.messages)!.text, "I bake, see work.example.org.");
  assert.deepEqual(after.waiting.map((a) => a.summary), ["I bake, see work.example.org."]);
  assert.ok(!JSON.stringify(after).includes("/a"));
});

test("forgetting the text itself clears it, unless it was a save that failed", () => {
  for (const saveFailed of [true, false]) {
    const storage = tabStorage();
    const said = interviewAddition(text, "ana");
    saveInterview(null, interview({ text, answer: "yes" }, [said]), storage);
    forgetAddition(said, saveFailed, storage);
    const after = loadInterview(null, null, storage)!;
    assert.deepEqual(aboutYouIn(after.messages), { text: saveFailed ? text : "", answer: "no" });
    assert.deepEqual(after.waiting, []);
    assert.ok(after.messages.some((m) => m.link), "the link stays");
  }
});

let provider: Server;
let system = "";
const env = { key: process.env.ANTHROPIC_API_KEY, url: process.env.ANTHROPIC_BASE_URL };
before(async () => {
  provider = createServer((req, res) => {
    let body = "";
    req.on("data", (part) => (body += part));
    req.on("end", () => {
      system = JSON.parse(body).system;
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          id: "msg", type: "message", role: "assistant", model: "stand-in", stop_reason: "end_turn", stop_sequence: null,
          content: [{ type: "text", text: reply }], usage: { input_tokens: 1, output_tokens: 1 },
        }),
      );
    });
  }).listen(0, "127.0.0.1");
  await new Promise((resolve) => provider.once("listening", resolve));
  process.env.ANTHROPIC_API_KEY = "stand-in-key";
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`;
});
after(() => {
  provider.close();
  for (const [name, value] of [["ANTHROPIC_API_KEY", env.key], ["ANTHROPIC_BASE_URL", env.url]] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

test("the interviewer is asked for the text, but not when someone else's notes came with the person", async () => {
  const invite = (given: Partial<OnboardingInvite>) =>
    ({ token: "t", email: null, description: null, researchSummary: null, inviterRelationshipLabel: null, ...given }) as OnboardingInvite;
  const askedFor = async (from: OnboardingInvite | null, byMessage = false) => {
    await completeOnboardingReply(from, [{ role: "user", content: "I bake" }], null, byMessage);
    return system.includes(PROFILE_TEXT_LINE);
  };
  assert.equal(await askedFor(null), true);
  assert.equal(await askedFor(invite({ description: " " })), true);
  assert.equal(await askedFor(invite({ token: FELLOWSHIP_INVITE.token, description: FELLOWSHIP_INVITE.description })), true);
  assert.equal(await askedFor(invite({ description: "Runs a school" })), false);
  assert.equal(await askedFor(invite({ researchSummary: "Runs a school" })), false);
  // The invite stopped working since, and earlier replies can hold its notes.
  await completeOnboardingReply(null, [{ role: "user", content: "I bake" }], null, false, invite({ researchSummary: "Runs a school" }));
  assert.ok(!system.includes(PROFILE_TEXT_LINE));
  // By message there is no box to put it in.
  assert.equal(await askedFor(null, true), false);
});
