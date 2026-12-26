/**
 * What to tell someone whose invite didn't work: why, and what they can do now. No React in here,
 * so plain node tests can go through it.
 */
import type { InviteValidity } from "@/lib/onboarding-api";

/** Someone opened an invite link, or a page that brings its own invite, such as a fellowship's. */
export type InviteSource = "link" | "page";

type InviteState = {
  /** "unchecked" when we couldn't find out. */
  validity: InviteValidity | "unchecked";
  source: InviteSource;
  signedIn: boolean;
  /** Whether the person who is signed in came in through this invite before. */
  used: boolean | "asking" | "unchecked";
};

const ASK = "Ask the person who sent it for a new one, or carry on without it.";
const UNCHECKED =
  "We couldn't check your invite just now, so we don't know if it still works. Reload the page to try again, or carry on without it.";

/**
 * Whether to go by what the invite says about the person: their name, their email, the notes that
 * came with it. Not once it has stopped working, unless they came in through it: someone else may
 * have used it, and whoever carries on without it needs their own name and address.
 */
export function inviteStands({ validity, used }: Pick<InviteState, "validity" | "used">): "yes" | "no" | "unsure" {
  if (validity === "valid" || used === true) return "yes";
  return ["expired_time", "exhausted_uses", "revoked", "not_found"].includes(validity) ? "no" : "unsure";
}

/** Null when there is nothing to say. */
export function inviteNotice({ validity, source, signedIn, used }: InviteState): string | null {
  if (validity === "valid") return null;
  if (validity !== "unchecked") {
    // It did its job for them, so it doesn't matter that it has stopped working since.
    if (used === true || used === "asking") return null;
    if (used === "unchecked") validity = "unchecked";
  }
  if (source === "page") {
    return validity === "unchecked"
      ? "We couldn't check the invite that comes with this page. Reload the page to try again, or carry on without it."
      : "The invite that comes with this page isn't working right now. You can carry on without it, or come back later.";
  }
  switch (validity) {
    case "expired_time":
      return `This invite has expired, so it no longer works. ${ASK}`;
    case "exhausted_uses":
      return signedIn
        ? `This invite has already been used, so it no longer works. ${ASK}`
        : `This invite has already been used, so it no longer works. If it was you who used it, log in. If not, ask the person who sent it for a new one, or carry on without it.`;
    case "revoked":
      return `This invite was cancelled, so it no longer works. ${ASK}`;
    case "not_found":
      return "This invite link doesn't work. Part of it may be missing, so try opening it again from where you got it. If that doesn't help, ask the person who sent it for a new one, or carry on without it.";
    default:
      return UNCHECKED;
  }
}
