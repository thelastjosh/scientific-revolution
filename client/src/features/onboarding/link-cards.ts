/** The cards in the chat that show what we found at a link. Each one keeps its own link's details. */
import type { LinkDerivedProfile } from "@shared/link-profile";
import { splitDisplayNameForRegister } from "@shared/onboarding-opening";
import { siteName, withoutAddress } from "./link-address";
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
};

const ADDING = "I'm adding a link: ";

/** What the chat says for them when they add a link. Its card comes right after. */
export const addingLink = (address: string) => ADDING + address;

const isAbout = (message: MaybeCard, addition: ProfileAddition) =>
  addition.kind === "link" && message.link?.sourceUrl === addition.source;

/** The newest link that still has a card. */
export function newestLink(messages: MaybeCard[]): LinkDerivedProfile | null {
  return messages.reduce<LinkDerivedProfile | null>((newest, m) => m.link ?? newest, null);
}

export function withSavedCards<T extends MaybeCard>(messages: T[], addition: ProfileAddition): T[] {
  return messages.map((m) => (isAbout(m, addition) ? { ...m, linkSaved: true } : m));
}

/** Where the page is, and what they typed to get there: a short link can lead somewhere else. */
export function addressesOf(messages: MaybeCard[], addition: ProfileAddition): string[] {
  if (addition.kind !== "link") return [];
  const typed = messages.flatMap((m, i) => {
    const before = messages[i - 1];
    return isAbout(m, addition) && before?.role === "user" && before.text.startsWith(ADDING)
      ? [before.text.slice(ADDING.length)]
      : [];
  });
  return Array.from(new Set([addition.source, ...typed]));
}

export function withoutAddresses(text: string, addresses: string[]): string {
  return addresses.reduce(withoutAddress, text);
}

export function leftOutLine(addition: ProfileAddition): string {
  return addition.kind === "link"
    ? `We've left out the link ${siteName(addition.source)}.`
    : `We've left out your CV (${addition.source}).`;
}

/**
 * Forgets a link they don't want: its cards, the names a sign-up form took from it, and its address
 * wherever it was said. Other links and their own words stay. A short line takes each card's place:
 * without an answer, a reload would put "I'm adding a link" back in the message box.
 */
export function withoutLink<T extends MaybeCard>(messages: T[], addition: ProfileAddition): T[] {
  if (addition.kind !== "link") return messages;
  const addresses = addressesOf(messages, addition);
  const names = messages
    .filter((m) => isAbout(m, addition))
    .map((m) => splitDisplayNameForRegister(m.link!.displayName));
  const isFromIt = ({ from, firstName, lastName }: NamePrefill) =>
    from
      ? from === addition.source
      : names.some((n) => n.firstName === firstName && n.lastName === lastName);

  return messages.map((m) => {
    if (isAbout(m, addition) && !m.linkSaved) {
      return { ...m, link: undefined, text: leftOutLine(addition) };
    }
    const text = withoutAddresses(m.text, addresses);
    if (m.authRegisterNamePrefill && isFromIt(m.authRegisterNamePrefill)) {
      return { ...m, text, authRegisterNamePrefill: undefined };
    }
    return text === m.text ? m : { ...m, text };
  });
}
