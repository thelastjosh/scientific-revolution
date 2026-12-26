/**
 * Keeps track of who this page is open for, and says what to do when that changes.
 */
type Person = {
  id: string;
  /** Null when we only know who was here last. */
  role: string | null;
};

/** "unknown" until the server has told us. That isn't the same as nobody (null). */
type Owner = Person | null | "unknown";

type Settled =
  /** Same as before, or the first person here. */
  | "carry on"
  /** They're signed out, but didn't choose to be. The page waits for them. */
  | "session ended"
  /** Someone else, or the same person with a different role. */
  | "start fresh"
  /** Someone signed in since we asked, so this no longer says who is here. */
  | "too late";

/** `lastHere` is the account that was signed in last in this browser, if they didn't sign out. */
export function createPageOwner(lastHere: string | null = null) {
  // Stays as it was when we can't ask who is here, for example offline.
  let owner: Owner = "unknown";
  let turn = 0;
  let missedAnAnswer = false;

  const settle = (person: Person | null): Settled => {
    // Nobody now, but we couldn't ask before, and their session may have ended since.
    if (owner === "unknown" && !person && missedAnAnswer && lastHere) owner = { id: lastHere, role: null };
    if (owner && owner !== "unknown") {
      if (!person) return "session ended";
      if (owner.id !== person.id || (owner.role ?? person.role) !== person.role) return "start fresh";
    }
    owner = person && { id: person.id, role: person.role };
    return "carry on";
  };

  return {
    current: () => owner,
    /** Call before asking the server who is here, then give it the answer. */
    ask() {
      const asked = turn;
      return (person: Person | null): Settled => (asked === turn ? settle(person) : "too late");
    },
    /** We asked, and couldn't find out. */
    noAnswer() {
      missedAnAnswer = true;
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
