import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { CV_ACCEPT } from "@shared/cv-file";
import { onboardingGreetingLine } from "@shared/onboarding-opening";
import { usableLink } from "./link-address";

type OnboardingIntroProps = {
  /** Shown above the main block when the visitor arrived via a named invite */
  inviteFirstName?: string | null;
  onContinueInterview?: () => void;
  onSkipOnboarding?: () => void;
  /** Called with a public URL the user pastes (e.g. LinkedIn, personal site) */
  onAddLink?: (url: string) => void | Promise<void>;
  /** Called with a selected CV file */
  onUploadCv?: (file: File) => void | Promise<void>;
  cvUploadState?: "idle" | "uploading" | "parsed" | "error";
  cvFileName?: string | null;
  cvUploadError?: string | null;
  cvPreview?: string | null;
  /** Server is fetching the URL and building a profile */
  linkBusy?: boolean;
  /** Has a screen reader say something without moving the focus */
  announce?: (text: string) => void;
};

export function OnboardingIntro({
  inviteFirstName,
  onContinueInterview,
  onSkipOnboarding,
  onAddLink,
  onUploadCv,
  cvUploadState = "idle",
  cvFileName = null,
  cvUploadError = null,
  cvPreview = null,
  linkBusy = false,
  announce,
}: OnboardingIntroProps) {
  // The chat can hold several of these cards at once, so ids must differ per card.
  const cardId = useId();
  const [linkField, setLinkField] = useState("");
  /** What's wrong with the address. A new object each time, so the same problem brings them back again. */
  const [linkProblem, setLinkProblem] = useState<{ text: string } | null>(null);
  const linkRef = useRef<HTMLInputElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const greeting = onboardingGreetingLine(inviteFirstName);
  const actionButtonClass =
    "shrink-0 border border-border px-3 py-1.5 text-xs font-medium uppercase tracking-wider transition-colors hover:bg-secondary/50 active:bg-secondary focus:outline-hidden focus-visible:ring-2 focus-visible:ring-foreground aria-disabled:opacity-50";

  const onCvChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) {
      void onUploadCv?.(f);
    }
    e.target.value = "";
  };

  const applyLink = (e: FormEvent) => {
    e.preventDefault();
    if (linkBusy) return;
    const link = usableLink(linkField);
    if (!link) {
      setLinkProblem({
        text: linkField.trim()
          ? "That doesn't look like a web address. Try one like example.org or linkedin.com/in/your-name."
          : "Paste or type a web address first, like example.org or linkedin.com/in/your-name.",
      });
      return;
    }
    // On a touch screen, staying in the box would keep the keyboard over the answer.
    if (document.activeElement === linkRef.current && window.matchMedia("(pointer: coarse)").matches) {
      addRef.current?.focus();
    }
    void onAddLink?.(link);
    setLinkField("");
    setLinkProblem(null);
  };

  useEffect(() => {
    if (!linkProblem) return;
    // Arriving at the box reads the problem out. Someone who is there already doesn't arrive.
    if (document.activeElement === linkRef.current) announce?.(linkProblem.text);
    else linkRef.current?.focus();
    // On a small screen, the words under the box can end up below the edge.
    linkRef.current?.parentElement?.scrollIntoView({ block: "nearest" });
  }, [linkProblem, announce]);

  return (
    <div className="animate-sr-fade-in space-y-5 text-left pr-8">
      {greeting ? (
        <p className="text-sm font-normal tracking-tight leading-snug text-muted-foreground">
          {greeting}
        </p>
      ) : null}
      <p className="text-base font-normal tracking-tight leading-snug break-words text-foreground">
        You can onboard through a few ways:
      </p>

      <ul className="space-y-4 text-left border-l-2 border-border pl-4 ml-0.5">
        <li className="space-y-2">
          <p
            id={`${cardId}-link`}
            className="text-muted-foreground font-normal"
            style={{ fontSize: "0.8125rem", lineHeight: 1.45 }}
          >
            Add a link (e.g. personal website, LinkedIn)
          </p>
          <form
            noValidate
            onSubmit={applyLink}
            className={`flex flex-wrap gap-2 max-w-md ${linkProblem ? "items-start" : "items-stretch"}`}
          >
            <div className="flex min-w-[min(12rem,100%)] flex-1 flex-col gap-2">
              <input
                ref={linkRef}
                type="url"
                inputMode="url"
                value={linkField}
                onChange={(e) => {
                  setLinkField(e.target.value);
                  setLinkProblem(null);
                }}
                placeholder="https://…"
                aria-labelledby={`${cardId}-link`}
                aria-invalid={linkProblem ? true : undefined}
                aria-describedby={linkProblem ? `${cardId}-link-problem` : undefined}
                // Disabling it, or the button, would drop the keyboard's place while we read the link.
                readOnly={linkBusy}
                className="w-full border border-border bg-background px-2.5 py-1.5 text-xs font-mono focus:outline-hidden focus:border-foreground focus:shadow-[inset_0_-1px_0_hsl(var(--foreground))] aria-invalid:border-destructive read-only:opacity-50"
              />
              {linkProblem ? (
                <p
                  id={`${cardId}-link-problem`}
                  className="break-words text-xs leading-relaxed text-destructive"
                >
                  {linkProblem.text}
                </p>
              ) : null}
            </div>
            <button
              ref={addRef}
              type="submit"
              aria-disabled={linkBusy}
              // The chat says that we're reading it. A new name here would be read out as well.
              aria-label="Add"
              className={actionButtonClass}
            >
              {linkBusy ? "Fetching…" : "Add"}
            </button>
          </form>
        </li>

        <li className="space-y-2">
          <p
            id={`${cardId}-cv`}
            className="text-muted-foreground font-normal"
            style={{ fontSize: "0.8125rem", lineHeight: 1.45 }}
          >
            Upload a CV (PDF, Word .docx, .txt or .md, up to 3 MB)
          </p>
          <label className="inline-flex cursor-pointer items-center gap-2 border border-border bg-background px-3 py-1.5 text-xs font-medium uppercase tracking-wider transition-colors hover:bg-secondary/50 active:bg-secondary has-focus-visible:outline-hidden has-focus-visible:ring-2 has-focus-visible:ring-foreground">
            <input
              type="file"
              className="sr-only"
              aria-label="Choose file"
              aria-describedby={`${cardId}-cv`}
              accept={CV_ACCEPT}
              onChange={onCvChange}
            />
            {cvUploadState === "uploading" ? "Uploading…" : "Choose file"}
          </label>
          {cvFileName ? (
            <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
              File: <span className="text-foreground normal-case tracking-normal">{cvFileName}</span>
            </p>
          ) : null}
          {cvUploadState === "parsed" ? (
            <p className="text-[10px] uppercase tracking-widest text-foreground">
              We've read your CV. Here is what it says.
            </p>
          ) : null}
          {cvUploadState === "error" && cvUploadError ? (
            // The toast that comes with it is read out, so this isn't.
            <p className="max-w-md break-words text-xs leading-relaxed text-destructive">
              {cvUploadError}
            </p>
          ) : null}
          {cvPreview ? (
            <div className="max-w-md border border-border bg-background p-2">
              <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-2">
                CV profile preview
              </p>
              <pre className="text-[11px] leading-relaxed whitespace-pre-wrap font-mono">
                {cvPreview}
              </pre>
            </div>
          ) : null}
        </li>

        <li>
          <div className="space-y-2">
            <p
              className="text-muted-foreground font-normal"
              style={{ fontSize: "0.8125rem", lineHeight: 1.45 }}
            >
              Continue interview in chat
            </p>
            <button
              type="button"
              onClick={onContinueInterview}
              className={actionButtonClass}
            >
              Continue interview
            </button>
          </div>
        </li>

        <li>
          <div className="space-y-2">
            <p
              className="text-muted-foreground font-normal"
              style={{ fontSize: "0.8125rem", lineHeight: 1.45 }}
            >
              Skip onboarding for now
            </p>
            <button
              type="button"
              onClick={onSkipOnboarding}
              className={actionButtonClass}
            >
              Create account
            </button>
          </div>
        </li>
      </ul>
    </div>
  );
}
