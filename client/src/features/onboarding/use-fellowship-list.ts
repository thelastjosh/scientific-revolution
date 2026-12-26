import { useCallback, useEffect, useRef, useState } from "react";
import { FELLOWSHIP_INVITE } from "@shared/fellowship-pilot";
import { fellowshipStanding } from "@/lib/fellowship-api";
import { applyInvite } from "@/lib/onboarding-api";

type Known = { userId: string; onList: boolean | "unchecked" };

const NOT_SAVED = "We couldn't put you on the list, so the reviewers don't see you yet. Please try again.";
const NOT_SURE = "Something went wrong, and we can't tell if you're on the list now. Please try again.";

/**
 * Whether the person signed in is on the fellowship reviewers' list, and their way onto it. Everything here
 * belongs to one account: on a shared computer, nothing of it holds for whoever signs in next.
 */
export function useFellowshipList({
  asking,
  userId,
  refresh,
}: {
  /** The page is the fellowship's, and it's ready. */
  asking: boolean;
  userId: string | null;
  /** Finds out again who is signed in. */
  refresh: () => Promise<void>;
}) {
  const [known, setKnown] = useState<Known | null>(null);
  const [declinedBy, setDeclinedBy] = useState<string | null>(null);
  const [busy, setBusy] = useState<"joining" | "declining" | null>(null);
  const [problem, setProblem] = useState<{ userId: string; text: string } | null>(null);
  const busyRef = useRef(false);
  const userIdRef = useRef(userId);
  userIdRef.current = userId;

  /** Nobody leaves the list, so an older answer that comes in late can't take a yes away. */
  const learn = useCallback((next: Known) => {
    setKnown((prev) => (prev?.userId === next.userId && prev.onList === true ? prev : next));
  }, []);

  /** Null when we couldn't find out. */
  const check = useCallback(async () => {
    const standing = await fellowshipStanding().catch(() => null);
    if (standing) learn({ userId: standing.id, onList: standing.onList });
    else if (userIdRef.current) learn({ userId: userIdRef.current, onList: "unchecked" });
    return standing;
  }, [learn]);

  useEffect(() => {
    if (asking && userId) void check();
  }, [asking, userId, check]);

  const onList = known && known.userId === userId ? known.onList : null;

  // They may have said yes in another tab.
  const mayChange = asking && Boolean(userId) && onList !== true;
  useEffect(() => {
    if (!mayChange) return;
    const checkIfVisible = () => {
      if (document.visibilityState === "visible") void check();
    };
    window.addEventListener("focus", checkIfVisible);
    window.addEventListener("pageshow", checkIfVisible);
    document.addEventListener("visibilitychange", checkIfVisible);
    return () => {
      window.removeEventListener("focus", checkIfVisible);
      window.removeEventListener("pageshow", checkIfVisible);
      document.removeEventListener("visibilitychange", checkIfVisible);
    };
  }, [mayChange, check]);

  const join = async () => {
    if (!userId || busyRef.current) return;
    busyRef.current = true;
    setBusy("joining");
    setProblem(null);
    try {
      const before = await fellowshipStanding().catch(() => null);
      if (before && before.id !== userId) {
        // Someone else signed in to this browser. The yes wasn't theirs.
        await refresh();
        return;
      }
      const saved = before?.onList
        ? true
        : before && (await applyInvite({ inviteToken: FELLOWSHIP_INVITE.token }).then((r) => r.applied === true, () => false));
      // It can be saved even though the answer was an error, and the other way around.
      const after = saved === null ? null : await fellowshipStanding().catch(() => null);
      if (after ? after.id === userId && after.onList : saved) {
        learn({ userId, onList: true });
        return;
      }
      setProblem({ userId, text: before === null || after?.id === userId ? NOT_SAVED : NOT_SURE });
      // They may have been signed out. Then the page asks them to sign in again.
      await refresh();
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  };

  /** Checks first: what we say after a no has to hold for someone who said yes elsewhere. */
  const decline = async () => {
    if (!userId || busyRef.current) return;
    busyRef.current = true;
    setBusy("declining");
    setProblem(null);
    try {
      const standing = await fellowshipStanding().catch(() => null);
      if (standing && standing.id !== userId) {
        await refresh();
        return;
      }
      learn({ userId, onList: standing ? standing.onList : "unchecked" });
      setDeclinedBy(userId);
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  };

  return {
    /** Null while we don't know yet. */
    onList,
    declined: Boolean(userId) && declinedBy === userId,
    busy,
    problem: problem?.userId === userId ? problem.text : null,
    check,
    join: () => void join(),
    decline: () => void decline(),
    askAgain: useCallback(() => {
      setProblem(null);
      setDeclinedBy(null);
    }, []),
  };
}
