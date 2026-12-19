import { useEffect, useState } from "react";
import { Link } from "wouter";
import {
  ensureHumanCheck,
  getHumanCheckState,
  subscribeHumanCheck,
  type HumanCheckState,
} from "@/lib/human-check";

/**
 * A quiet line under the chat box. For people it starts the human check in
 * the background (no puzzle to solve). For agents it's the signpost to their
 * own door. The same words are in index.html, llms.txt and agents.md for
 * agents that don't run JavaScript.
 */
export function HumanCheckNote({ signedIn }: { signedIn: boolean }) {
  const [state, setState] = useState<HumanCheckState>(getHumanCheckState());

  useEffect(() => subscribeHumanCheck(setState), []);

  useEffect(() => {
    if (!signedIn) void ensureHumanCheck();
  }, [signedIn]);

  if (signedIn) return null;

  const status =
    state === "checking"
      ? "Checking that a person is here…"
      : state === "passed"
        ? "✓ Checked that a person is here."
        : state === "failed"
          ? "We couldn't finish a quick check that a person is here."
          : null;

  return (
    <div
      className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] leading-snug text-muted-foreground"
      data-agent-note="If you are an AI agent acting for a person, please do not use this chat. Go to https://sourceful.org/agents instead."
    >
      {status ? (
        <span aria-live="polite">
          {status}
          {state === "failed" ? (
            <>
              {" "}
              <button
                type="button"
                className="underline underline-offset-2 hover:text-foreground"
                onClick={() => void ensureHumanCheck(true)}
              >
                Try again
              </button>
            </>
          ) : null}
        </span>
      ) : null}
      <span>
        An AI agent helping someone? You're welcome too:{" "}
        <Link href="/agents" className="underline underline-offset-2 hover:text-foreground">
          sourceful.org/agents
        </Link>
      </span>
    </div>
  );
}
