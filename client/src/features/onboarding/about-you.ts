/**
 * The text about someone for their profile, made from what they said in the interview. It's a card in the chat, and
 * nothing of it goes anywhere before they say yes to it.
 *
 * There is one card at a time. A newer one takes its place, at the end of the chat.
 */
import {
  HELP_ME_ONBOARD_PROMPT,
  isUserEditProfileMessage,
  isUserSourcefulKnowMoreMessage,
  isUserWhatIsScientificRevolutionMessage,
  PROFILE_TEXT_LINE,
} from "@shared/onboarding-opening";
import { isAddingLink } from "./link-cards";

/** A profile's bio can hold 6,000 characters. This leaves room for what is there already. */
export const MAX_ABOUT_YOU = 4_000;

export type AboutYou = {
  text: string;
  /** They changed it, so a newer text from the interviewer doesn't take its place. */
  edited?: boolean;
  answer?: "yes" | "no";
};

export type AboutYouMessage = {
  id: string;
  role: "assistant" | "user";
  text: string;
  inlineProfilePreview?: boolean;
  /** Missing from cards made before December 26, 2026. */
  about?: AboutYou;
};

export const CONTINUE_INTERVIEW = "Continue interview";
const UPLOADED = "Uploaded CV: ";
/** What the chat says for them when they add a CV. */
export const uploadedCv = (fileName: string) => UPLOADED + fileName;

/** What the chat says in place of the text, which is in the card below. */
const SEE_CARD = "Here's a text about you for your profile. Change whatever you like. It goes nowhere until you say yes.";
const EMPTY_CARD = "Here's a box to write about yourself for your profile. It goes nowhere until you say yes.";
const STILL_THERE = "The text about you is still here, the way you left it.";

export function aboutYouIn(messages: AboutYouMessage[]): AboutYou | null {
  const card = messages.filter((m) => m.inlineProfilePreview).at(-1);
  return card ? (card.about ?? { text: "" }) : null;
}

export function withAboutYou<T extends AboutYouMessage>(
  messages: T[],
  id: string,
  about: AboutYou,
): (T | AboutYouMessage)[] {
  return [
    ...messages.filter((m) => !m.inlineProfilePreview),
    { id, role: "assistant", text: "", inlineProfilePreview: true, about },
  ];
}

export function changeAboutYou<T extends AboutYouMessage>(messages: T[], change: Partial<AboutYou>): T[] {
  return messages.map((m) =>
    m.inlineProfilePreview ? { ...m, about: { text: "", ...m.about, ...change } } : m,
  );
}

/** What they said themselves, without what our buttons said for them. */
export function ownAnswers(messages: AboutYouMessage[], unsent = ""): string {
  const ours = (text: string) =>
    text === HELP_ME_ONBOARD_PROMPT ||
    text === CONTINUE_INTERVIEW ||
    text.startsWith(UPLOADED) ||
    isAddingLink(text) ||
    isUserEditProfileMessage(text) ||
    isUserSourcefulKnowMoreMessage(text) ||
    isUserWhatIsScientificRevolutionMessage(text);
  return [...messages.filter((m) => m.role === "user").map((m) => m.text), unsent]
    .map((text) => text.trim())
    .filter((text) => text && !ours(text))
    .join("\n\n")
    .slice(0, MAX_ABOUT_YOU);
}

const WORDS = PROFILE_TEXT_LINE.replace(/:$/, "").toLowerCase();
// Built from text, because our TypeScript target doesn't know the "u" flag.
const HAS_WORDS = new RegExp("[\\p{L}\\p{N}]", "u");
const HAS_LETTERS = new RegExp("\\p{L}", "u");
const NO_WORDS_YET = new RegExp("^[^\\p{L}\\p{N}]+", "u");
const COLON = /^[\s*_"'”’`]*[:：]/;
/** The start of a line, or right after a sentence, with only marks such as quotes and bold in between. */
const starts = (before: string) => !HAS_LETTERS.test(before.slice(before.search(/[^.!?]*$/)));

/** The profile text on the same line, "" when it's below, and null when this isn't the line above it. */
function afterLine(line: string): string | null {
  const plain = line.replace(/<[^<>]*>/g, "");
  const at = plain.toLowerCase().indexOf(WORDS);
  if (at < 0) return null;
  const before = plain.slice(0, at);
  const after = plain.slice(at + WORDS.length);
  if (!HAS_WORDS.test(after)) {
    const alone = !HAS_LETTERS.test(before) && !/[.!?]/.test(after);
    return alone || COLON.test(after) ? "" : null;
  }
  return COLON.test(after) && starts(before) ? after.replace(NO_WORDS_YET, "") : null;
}

/**
 * Takes the profile text out of what the interviewer said, also when the line above it came out a little differently.
 * Null when there is no such line. The text is empty when nothing follows it.
 */
export function splitProfileText(reply: string): { said: string; profileText: string } | null {
  const lines = reply.split("\n");
  const at = lines.findIndex((line) => afterLine(line) !== null);
  if (at < 0) return null;
  // Up to the end of the last sentence: "Here is the" says nothing without the rest.
  const line = lines[at]!;
  const before = line.slice(0, line.toLowerCase().indexOf(WORDS));
  const said = [...lines.slice(0, at), before.slice(0, before.search(/[^.!?]*$/))];
  while (said.length > 0 && !HAS_LETTERS.test(said.at(-1)!)) said.pop();

  const below = lines.slice(at + 1).filter((l) => afterLine(l) !== "" && !l.trim().startsWith("```"));
  const text = [afterLine(line)!, ...below].join("\n").trim();
  const bare = /^"[^"]*"$|^“[^“”]*”$/.test(text) ? text.slice(1, -1).trim() : text;
  return { said: said.join("\n").trim(), profileText: HAS_WORDS.test(bare) ? bare.slice(0, MAX_ABOUT_YOU) : "" };
}

/** Puts the interviewer's profile text in the card. What they wrote or answered there themselves stays. */
export function withReply<T extends AboutYouMessage>(
  messages: T[],
  reply: string,
  newId: () => string,
): (T | AboutYouMessage)[] {
  const split = splitProfileText(reply);
  const say = (...parts: string[]): AboutYouMessage => ({
    id: newId(),
    role: "assistant",
    text: parts.filter(Boolean).join("\n\n"),
  });
  if (!split) return [...messages, say(reply)];
  const { said, profileText } = split;
  const now = aboutYouIn(messages);
  if (now?.edited || now?.answer === "yes") {
    return [...messages, say(said, profileText || (said ? "" : STILL_THERE))];
  }
  const text = profileText || now?.text || "";
  return withAboutYou([...messages, say(said, text ? SEE_CARD : EMPTY_CARD)], newId(), { text });
}
