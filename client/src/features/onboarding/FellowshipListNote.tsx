import { useEffect, useRef, useState, type RefObject } from "react";
import { FELLOWSHIP_COHORT, FELLOWSHIP_MEMBERSHIP, FELLOWSHIP_REVIEWERS_READ } from "@shared/fellowship-pilot";

const LIST = `the ${FELLOWSHIP_COHORT.name}'s list`;

/** What the note is about right now. */
export type FellowshipListView =
  /** Not signed in: what happens when they do, in the server's words. */
  | { kind: "beforehand"; text: string }
  | { kind: "question" }
  /** Another question comes first. */
  | { kind: "later" }
  | { kind: "declined" }
  /** `saidNo`: they answered no here, and may have joined elsewhere before. */
  | { kind: "on the list"; saidNo: boolean }
  | { kind: "unchecked"; saidNo: boolean };

export function fellowshipListText(view: FellowshipListView): string {
  switch (view.kind) {
    case "beforehand":
      return view.text;
    case "question":
      return `Do you want to join ${LIST}? If you do, ${FELLOWSHIP_REVIEWERS_READ} ${FELLOWSHIP_MEMBERSHIP} Just talking here doesn't put you on the list.`;
    case "later":
      return `You're not on ${LIST} yet. Please answer the question about your profile first. Then we'll ask you about the list.`;
    case "declined":
      return `You're not on ${LIST}, so its reviewers don't see your profile.`;
    case "on the list":
      return `${view.saidNo ? "You were already" : "You're"} on ${LIST}, so ${FELLOWSHIP_REVIEWERS_READ} You can still add to your profile, here or on your dashboard.`;
    case "unchecked":
      return view.saidNo
        ? `We haven't put you on ${LIST}. But we couldn't check if you were on it already.`
        : `We couldn't check if you're on ${LIST}.`;
  }
}

type FellowshipListNoteProps = {
  view: FellowshipListView;
  busy: "joining" | "declining" | null;
  problem: string | null;
  /** The words, for the keyboard to go on from. */
  textRef: RefObject<HTMLParagraphElement | null>;
  onJoin: () => void;
  onDecline: () => void;
  /** Brings the question up, after a no or before its turn. */
  onAsk: () => void;
  onCheck: () => void;
};

const btnClass =
  "border border-border px-3 py-1.5 text-xs font-medium uppercase tracking-wider hover:bg-foreground hover:text-background transition-colors aria-disabled:opacity-50 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-foreground";

/** A line above the chat on the fellowship's page: who reads about them, and whether they want that. */
export function FellowshipListNote({
  view,
  busy,
  problem,
  textRef,
  onJoin,
  onDecline,
  onAsk,
  onCheck,
}: FellowshipListNoteProps) {
  // Other buttons come up where they just clicked, so a second click must not press those.
  const [settledKind, setSettledKind] = useState<string>();
  const settled = settledKind === view.kind && !busy;
  useEffect(() => {
    const timer = setTimeout(() => setSettledKind(view.kind), 700);
    return () => clearTimeout(timer);
  }, [view.kind]);

  // The button they pressed is gone, and the keyboard's place with it. Landing on the words reads them out.
  const pressedRef = useRef(false);
  useEffect(() => {
    if (!pressedRef.current) return;
    pressedRef.current = false;
    const now = document.activeElement;
    if (!now || now === document.body) textRef.current?.focus();
  }, [view.kind, textRef]);

  const button = (label: string, act: () => void) => (
    <button
      type="button"
      aria-disabled={!settled}
      aria-describedby="fellowship-list-words"
      onClick={() => {
        if (!settled) return;
        pressedRef.current = true;
        act();
      }}
      className={btnClass}
    >
      {label}
    </button>
  );

  return (
    <section
      aria-label="The fellowship's list"
      className="shrink-0 border-b border-border px-4 py-2 font-mono text-xs leading-relaxed space-y-2"
    >
      <p
        ref={textRef}
        id="fellowship-list-words"
        tabIndex={-1}
        className="break-words focus:outline-hidden focus-visible:ring-2 focus-visible:ring-foreground"
      >
        {fellowshipListText(view)}
      </p>
      {view.kind === "question" ? (
        <div className="flex flex-wrap gap-2">
          {button(busy === "joining" ? "Adding you…" : "Yes, join the list", onJoin)}
          {button(busy === "declining" ? "One moment…" : "No, leave me off", onDecline)}
        </div>
      ) : null}
      {view.kind === "later" ? button("Ask me now", onAsk) : null}
      {view.kind === "declined" ? button("Join after all", onAsk) : null}
      {view.kind === "unchecked" ? button("Check again", onCheck) : null}
      {view.kind === "question" && problem ? (
        <p role="alert" className="break-words text-destructive">
          {problem}
        </p>
      ) : null}
    </section>
  );
}
