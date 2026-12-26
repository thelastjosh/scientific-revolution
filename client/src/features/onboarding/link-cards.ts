/** The cards in the chat that show what we found at a link. Each one keeps its own link's details. */
import type { LinkDerivedProfile } from "@shared/link-profile";
import { splitDisplayNameForRegister } from "@shared/onboarding-opening";
import { siteName, withoutAddress } from "./link-address";
import type { AboutYou } from "./about-you";
import type { ProfileAddition } from "./profile-additions";

export type NamePrefill = {
  firstName: string;
  lastName: string;
  /** The link the name came from. Missing from chats saved before December 26, 2026. */
  from?: string;
};

type MaybeCard = {
  role: "assistant" | "user";
  text: string;
  link?: LinkDerivedProfile;
  /** It's on their profile, so forgetting the same link later leaves this card alone. */
  linkSaved?: boolean;
  authRegisterNamePrefill?: NamePrefill;
  about?: AboutYou;
};

const ADDING = "I'm adding a link: ";

/** What the chat says for them when they add a link. Its card comes right after. */
export const addingLink = (address: string) => ADDING + address;
export const isAddingLink = (text: string) => text.startsWith(ADDING);

const isAbout = (message: MaybeCard, addition: ProfileAddition) =>
  addition.kind === "link" && message.link?.sourceUrl === addition.source;

/** Takes the forgotten link out of what is still waiting too: the text about them can have its address in it. */
export function withoutAddressIn(waiting: ProfileAddition[], withoutIt: (text: string) => string): ProfileAddition[] {
  return waiting.map((a) => (a.kind === "interview" ? { ...a, summary: withoutIt(a.summary) } : a));
}

/** The newest link that still has a card. */
export function newestLink(messages: MaybeCard[]): LinkDerivedProfile | null {
  return messages.reduce<LinkDerivedProfile | null>((newest, m) => m.link ?? newest, null);
}

export function withSavedCards<T extends MaybeCard>(messages: T[], addition: ProfileAddition): T[] {
  return messages.map((m) => (isAbout(m, addition) ? { ...m, linkSaved: true } : m));
}

/** What they typed, if this is the line we wrote when they added the link of the card after it. */
function typedFor(card: MaybeCard | undefined, line: MaybeCard | undefined): string | null {
  return card?.link && line?.role === "user" && isAddingLink(line.text)
    ? line.text.slice(ADDING.length)
    : null;
}

/** Takes a link's address out of a text, but not the addresses of links that stay in the chat. */
export function addressRemover(
  messages: MaybeCard[],
  addition: ProfileAddition,
): (text: string) => string {
  if (addition.kind !== "link") return (text) => text;
  // Where the page is, and what they typed to get there: a short link can lead somewhere else.
  const forgotten = new Set([addition.source]);
  const kept = new Set<string>();
  messages.forEach((m, i) => {
    if (!m.link) return;
    const typed = typedFor(m, messages[i - 1]);
    const addresses = isAbout(m, addition) ? forgotten : kept;
    addresses.add(m.link.sourceUrl);
    if (typed) addresses.add(typed);
  });
  // One can be typed for both. Then it goes.
  const staying = Array.from(kept).filter((address) => !forgotten.has(address));
  return (text) =>
    Array.from(forgotten).reduce((said, address) => withoutAddress(said, address, staying), text);
}

/** After a failed save we can't be sure: it may have arrived, and only the answer got lost. */
export function leftOutLine(addition: ProfileAddition, saveFailed: boolean): string {
  const line = {
    link: `We've left out the link ${siteName(addition.source)}.`,
    cv: `We've left out your CV (${addition.source}).`,
    interview: "We've left out the text about you.",
  }[addition.kind];
  return saveFailed
    ? `${line} If it did reach your profile, you can take it off on your dashboard.`
    : line;
}

/**
 * Forgets a link they don't want: its cards, the names a sign-up form took from it, and its address
 * wherever it was said. Other links and their own words stay. A short line takes each card's place:
 * without an answer, a reload would put "I'm adding a link" back in the message box.
 *
 * Or forgets the text about them that they said yes to. When it couldn't be saved, it stays in its card.
 */
export function withoutLink<T extends MaybeCard>(
  messages: T[],
  addition: ProfileAddition,
  saveFailed = false,
): T[] {
  if (addition.kind === "interview") {
    return messages.map((m) =>
      m.about ? { ...m, about: { ...m.about, answer: "no", ...(saveFailed ? {} : { text: "" }) } } : m,
    );
  }
  if (addition.kind !== "link") return messages;
  const withoutIt = addressRemover(messages, addition);
  const names = messages
    .filter((m) => isAbout(m, addition))
    .map((m) => splitDisplayNameForRegister(m.link!.displayName));
  const isFromIt = ({ from, firstName, lastName }: NamePrefill) =>
    from
      ? from === addition.source
      : names.some((n) => n.firstName === firstName && n.lastName === lastName);

  return messages.map((m, i) => {
    if (isAbout(m, addition) && !m.linkSaved) {
      return { ...m, link: undefined, text: leftOutLine(addition, saveFailed) };
    }
    if (m.about) return { ...m, about: { ...m.about, text: withoutIt(m.about.text) } };
    const next = messages[i + 1];
    const typed = next && isAbout(next, addition) ? typedFor(next, m) : null;
    const text = typed === null ? withoutIt(m.text) : addingLink(siteName(typed));
    if (m.authRegisterNamePrefill && isFromIt(m.authRegisterNamePrefill)) {
      return { ...m, text, authRegisterNamePrefill: undefined };
    }
    return text === m.text ? m : { ...m, text };
  });
}
