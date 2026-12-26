import { useEffect, useId, useRef, useState } from "react";
import { MAX_ABOUT_YOU, type AboutYou } from "./about-you";

const btnClass =
  "border border-border px-3 py-1.5 text-xs font-medium uppercase tracking-wider hover:bg-foreground hover:text-background transition-colors aria-disabled:opacity-50 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-foreground";

type AboutYouCardProps = {
  about: AboutYou;
  /** After a yes: whether it still has to go on their profile, is on its way, or is there. */
  progress: "waiting" | "saving" | "saved";
  signedIn: boolean;
  /** Whether they're on the fellowship reviewers' list. Null when this page doesn't know. */
  onFellowshipList: boolean | null;
  /** Everything they said so far, to start from. Empty when that's nothing. */
  answers: string;
  onChange: (text: string) => void;
  onYes: () => void;
  onNo: () => void;
  /** Back to the box, to change it or to answer again. */
  onReopen: () => void;
  onCreateAccount: () => void;
};

function fellowshipReaders(onList: boolean | null): string {
  if (onList) return "So can the Public AI Policy Fellowship's reviewers, because you're on its list.";
  return onList === false
    ? "The Public AI Policy Fellowship's reviewers can't, unless you join its list."
    : "So can the Public AI Policy Fellowship's reviewers, but only if you're on its list. You join that on the fellowship's page, or through the link we emailed you after an AI agent introduced you for it.";
}

export function AboutYouCard({
  about,
  progress,
  signedIn,
  onFellowshipList,
  answers,
  onChange,
  onYes,
  onNo,
  onReopen,
  onCreateAccount,
}: AboutYouCardProps) {
  const formId = useId();
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const statusRef = useRef<HTMLParagraphElement>(null);
  const [empty, setEmpty] = useState(false);
  const { text, answer } = about;

  // Other buttons come up where they just clicked, so a second click must not press those.
  const step = answer ?? "open";
  const [settledStep, setSettledStep] = useState<string>();
  const settled = settledStep === step;
  useEffect(() => {
    const timer = setTimeout(() => setSettledStep(step), 700);
    return () => clearTimeout(timer);
  }, [step]);

  // The button they pressed is gone, and the keyboard's place with it. Landing here also reads it out.
  const pressedRef = useRef(false);
  useEffect(() => {
    if (!pressedRef.current) return;
    pressedRef.current = false;
    (answer ? statusRef.current : boxRef.current)?.focus();
  }, [answer]);
  const press = (act: () => void) => () => {
    if (!settled) return;
    pressedRef.current = true;
    act();
  };

  const sayYes = () => {
    if (!settled) return;
    if (!text.trim()) {
      setEmpty(true);
      boxRef.current?.focus();
      return;
    }
    press(onYes)();
  };

  const title = <p className="text-[10px] uppercase tracking-widest text-muted-foreground">About you, for your profile</p>;
  const boxClass = "border border-border bg-card/50 p-4 text-left text-sm leading-relaxed space-y-3";

  if (answer) {
    const status =
      answer === "no"
        ? "We've left this off your profile."
        : progress === "saved"
          ? "This is on your profile. You can change it on your dashboard."
          : progress === "saving"
            ? "You said yes. We're adding it to your profile."
            : signedIn
              ? "You said yes, but this isn't on your profile yet."
              : "You said yes. Once you create an account, we'll add this to your profile. If you sign in to one you have, we'll ask you first.";
    return (
      <div className={boxClass}>
        {title}
        {answer === "yes" ? <p className="whitespace-pre-line break-words">{text}</p> : null}
        <p ref={statusRef} tabIndex={-1} className="focus:outline-hidden focus-visible:ring-2 focus-visible:ring-foreground">
          {status}
        </p>
        <div className="flex flex-wrap gap-2">
          {answer === "yes" && !signedIn ? (
            <button type="button" aria-disabled={!settled} onClick={() => settled && onCreateAccount()} className={btnClass}>
              Create account
            </button>
          ) : null}
          {answer === "no" || (progress === "waiting" && !signedIn) ? (
            <button type="button" aria-disabled={!settled} onClick={press(onReopen)} className={btnClass}>
              {answer === "no" ? "Write it after all" : "Change it"}
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div className={boxClass}>
      <label htmlFor={`${formId}-text`} className="block text-[10px] uppercase tracking-widest text-muted-foreground">
        About you, for your profile
      </label>
      <textarea
        ref={boxRef}
        id={`${formId}-text`}
        value={text}
        maxLength={MAX_ABOUT_YOU}
        // Where the browser can, the box grows with the text, so they see all of what they say yes to.
        rows={8}
        onChange={(e) => {
          setEmpty(false);
          onChange(e.target.value);
        }}
        placeholder="What you do, what you can do, and what you'd like to help with."
        aria-describedby={`${formId}-readers${empty ? ` ${formId}-empty` : ""}`}
        aria-invalid={empty}
        className="w-full min-h-36 max-h-[60vh] [field-sizing:content] resize-y border border-border bg-background p-2 text-sm leading-relaxed placeholder:text-muted-foreground focus:outline-hidden focus-visible:ring-2 focus-visible:ring-foreground"
      />
      {empty ? (
        <p id={`${formId}-empty`} className="text-xs text-destructive">
          There's nothing to add yet. Write something first, or say no.
        </p>
      ) : null}
      {answers && !text.trim() ? (
        <button
          type="button"
          onClick={() => {
            setEmpty(false);
            onChange(answers);
            boxRef.current?.focus();
          }}
          className={btnClass}
        >
          Start from my answers
        </button>
      ) : null}
      <p id={`${formId}-readers`} className="text-xs text-muted-foreground">
        Sourceful's admins can read this on your profile. {fellowshipReaders(onFellowshipList)} Other members can't. We
        also use its words to find tasks that fit you.
      </p>
      <p>Add this to your profile?</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" aria-disabled={!settled} onClick={sayYes} className={btnClass}>
          Yes, add this
        </button>
        <button type="button" aria-disabled={!settled} onClick={press(onNo)} className={btnClass}>
          No, leave it out
        </button>
      </div>
    </div>
  );
}
