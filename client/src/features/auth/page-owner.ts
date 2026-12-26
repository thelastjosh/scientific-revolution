/**
 * Keeps track of who this page is open for, and says when to start it fresh: when someone signs in
 * or out. The page then loads again from the start, so there's no list of things to reset.
 */
type Person = { id: string; role: string };

type Settled =
  /** Same as before, or the first person here. */
  | "carry on"
  /** Someone else, nobody any more, or the same person with a different role. */
  | "start fresh"
  /** Someone signed in or out since we asked, so this no longer says who is here. */
  | "too late";

export function createPageOwner() {
  // Stays as it was when we can't ask who is here, for example offline.
  let owner: Person | null = null;
  let turn = 0;

  const settle = (person: Person | null): Settled => {
    if (owner && (owner.id !== person?.id || owner.role !== person.role)) return "start fresh";
    if (person) owner = { id: person.id, role: person.role };
    return "carry on";
  };

  return {
    /** Call before asking the server who is here, then give it the answer. */
    ask() {
      const asked = turn;
      return (person: Person | null): Settled => (asked === turn ? settle(person) : "too late");
    },
    /** Someone just signed in here, or out (null). */
    changed(person: Person | null): Settled {
      turn += 1;
      return settle(person);
    },
  };
}
