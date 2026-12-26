import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

const isField = (target: unknown) =>
  target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;

/**
 * Why signing in or creating an account didn't work, on the form itself. Keep it on the page, with no
 * message while trying again: it watches whether they go back to a field in the meantime, and then
 * leaves them there.
 */
export function AuthError({ message, className }: { message: string | null; className?: string }) {
  const backInField = useRef(false);

  useEffect(() => {
    const sent = () => {
      backInField.current = false;
    };
    const wentOn = (e: Event) => {
      if (isField(e.target)) backInField.current = true;
    };
    document.addEventListener("submit", sent, true);
    document.addEventListener("input", wentOn, true);
    document.addEventListener("focusin", wentOn, true);
    return () => {
      document.removeEventListener("submit", sent, true);
      document.removeEventListener("input", wentOn, true);
      document.removeEventListener("focusin", wentOn, true);
    };
  }, []);

  if (!message) return null;
  return (
    <Message
      text={message}
      isBusy={() => backInField.current && isField(document.activeElement)}
      className={className}
    />
  );
}

/** Read out once: because focus moves here, or as an alert when they're busy in a field. Never both. */
function Message({ text, isBusy, className }: { text: string; isBusy: () => boolean; className?: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [busy] = useState(isBusy);

  useEffect(() => {
    if (!busy) ref.current?.focus();
  }, [busy]);

  return (
    <p
      ref={ref}
      role={busy ? "alert" : undefined}
      tabIndex={-1}
      className={cn(
        "text-sm font-medium text-destructive rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 focus:outline-none",
        className,
      )}
    >
      {text}
    </p>
  );
}
