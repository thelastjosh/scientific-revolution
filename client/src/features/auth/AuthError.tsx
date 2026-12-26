import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

/**
 * Why signing in or creating an account didn't work, on the form itself. Focus moves here, and that is
 * what gets it read out, so it is no `role="alert"` as well: that would read it twice. Take it away
 * while trying again, so that the same words are read again too.
 */
export function AuthError({ message, className }: { message: string; className?: string }) {
  const ref = useRef<HTMLParagraphElement>(null);

  useEffect(() => ref.current?.focus(), [message]);

  return (
    <p
      ref={ref}
      tabIndex={-1}
      className={cn(
        "text-sm font-medium text-destructive rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 focus:outline-none",
        className,
      )}
    >
      {message}
    </p>
  );
}
