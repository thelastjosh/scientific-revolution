/** The cards in the chat that show what we found at a link. Each one keeps its own link's details. */
import type { LinkDerivedProfile } from "@shared/link-profile";
import { nameOf, type ProfileAddition } from "./profile-additions";

type MaybeCard = {
  text: string;
  link?: LinkDerivedProfile;
  /** It's on their profile, so forgetting the same link later leaves this card alone. */
  linkSaved?: boolean;
};

const isAbout = (message: MaybeCard, addition: ProfileAddition) =>
  addition.kind === "link" && message.link?.sourceUrl === addition.source;

/** The newest link that still has a card. */
export function newestLink(messages: MaybeCard[]): LinkDerivedProfile | null {
  return messages.reduce<LinkDerivedProfile | null>((newest, m) => m.link ?? newest, null);
}

export function withSavedCards<T extends MaybeCard>(messages: T[], addition: ProfileAddition): T[] {
  return messages.map((m) => (isAbout(m, addition) ? { ...m, linkSaved: true } : m));
}

/**
 * Takes away the cards of a link they don't want, and no others. A short line stays in each one's
 * place: without an answer, a reload would put "I'm adding a link" back in the message box.
 */
export function withoutCards<T extends MaybeCard>(messages: T[], addition: ProfileAddition): T[] {
  return messages.map((m) =>
    isAbout(m, addition) && !m.linkSaved
      ? { ...m, link: undefined, text: `We've left out ${nameOf(addition)}.` }
      : m,
  );
}
