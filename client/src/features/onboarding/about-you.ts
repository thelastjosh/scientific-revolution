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

/** The line, also with a little Markdown around it, and with the text right after it. */
const LINE = new RegExp(`^[ \\t*_#>]*${PROFILE_TEXT_LINE}[ \\t*_]*`, "im");

/** Takes the profile text out of what the interviewer said. Null when there is none. */
export function splitProfileText(reply: string): { said: string; profileText: string } | null {
  const line = LINE.exec(reply);
  const profileText = line && reply.slice(line.index + line[0].length).trim().slice(0, MAX_ABOUT_YOU);
  if (!line || !profileText) return null;
  return { said: reply.slice(0, line.index).trim(), profileText };
}

/** Puts the interviewer's profile text in the card. What they wrote or answered there themselves stays. */
export function withReply<T extends AboutYouMessage>(
  messages: T[],
  reply: string,
  newId: () => string,
): (T | AboutYouMessage)[] {
  const split = splitProfileText(reply);
  const say = (text: string): AboutYouMessage => ({ id: newId(), role: "assistant", text });
  if (!split) return [...messages, say(reply)];
  const { said, profileText } = split;
  const now = aboutYouIn(messages);
  if (now?.edited || now?.answer === "yes") {
    return [...messages, say([said, profileText].filter(Boolean).join("\n\n"))];
  }
  return withAboutYou(
    [...messages, say([said, SEE_CARD].filter(Boolean).join("\n\n"))],
    newId(),
    { text: profileText },
  );
}
