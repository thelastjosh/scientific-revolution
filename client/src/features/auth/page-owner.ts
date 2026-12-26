/**
 * Keeps track of who this page is open for, and says what to do when that changes.
 */
type Person = { id: string; role: string };

/** "unknown" until the server has told us. That isn't the same as nobody (null). */
type Owner = Person | null | "unknown";

/** What each role opens includes what the ones before it do. */
const ROLES = ["member", "reviewer", "admin"];

/** A role we don't know could open anything, so it never counts as more. */
const opensMore = (from: string, to: string) =>
  ROLES.includes(from) && ROLES.indexOf(to) > ROLES.indexOf(from);

type Settled =
  /** Same as before, or the first person here. */
  | "carry on"
  /** They're signed out, but didn't choose to be. The page waits for them. */
  | "session ended"
  /** The same person, with a role that opens more. What's on the page is still theirs to see. */
  | "more access"
  /** Someone else, or the same person with a role that opens less. */
  | "start fresh"
  /** Someone signed in since we asked, so this no longer says who is here. */
  | "too late";

export function createPageOwner() {
  // Stays as it was when we can't ask who is here, for example offline.
  let owner: Owner = "unknown";
  let turn = 0;

  const settle = (person: Person | null): Settled => {
    let settled: Settled = "carry on";
    if (owner && owner !== "unknown") {
      if (!person) return "session ended";
      if (owner.id !== person.id) return "start fresh";
      if (owner.role !== person.role) {
        if (!opensMore(owner.role, person.role)) return "start fresh";
        settled = "more access";
      }
    }
    owner = person && { id: person.id, role: person.role };
    return settled;
  };

  return {
    current: () => owner,
    /** Call before asking the server who is here, then give it the answer. */
    ask() {
      const asked = turn;
      return (person: Person | null): Settled => (asked === turn ? settle(person) : "too late");
    },
    /** Someone just signed in here. */
    signedIn(person: Person): Settled {
      turn += 1;
      return settle(person);
    },
    /** What another tab's news means here. Null: they chose to sign out there. */
    heard(id: string | null): "start fresh" | "ask" | "carry on" {
      if (id === null) return owner === null ? "carry on" : "start fresh";
      if (owner === "unknown") return "start fresh";
      return owner && owner.id !== id ? "start fresh" : "ask";
    },
  };
}

/** Pages that a link opens for whoever has it, signed in or not: an offer of a task. */
export const opensByLink = (path: string) => /^\/match\/offer\/[^/]+\/?$/i.test(path);

/**
 * Whether to ask for the sign-in again, once a session has ended. Not on a page they can use without
 * one, unless someone could be coming back to it: then it may not be the same person.
 */
export const asksToSignIn = (path: string, comingBack: boolean) => comingBack || !opensByLink(path);

/**
 * Whether an offer may show, when the browser may be returning to it. `openedBy` is who was signed in
 * when it was opened, if anyone. "wait" until we know who is here.
 */
export function offerMayShow(
  openedBy: string | null,
  here: string | null | "unknown",
  reloaded: boolean,
): boolean | "wait" {
  if (!openedBy || here === openedBy) return true;
  if (here === "unknown") return "wait";
  // Loading the page again keeps what was on the screen. The back button could be anyone's.
  return here === null && reloaded;
}
