import { useEffect, useRef, useState } from "react";
import { useLocation, useRoute, useSearch } from "wouter";
import { useHistoryState } from "wouter/use-browser-location";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useAuth } from "@/features/auth/auth-context";
import { offerMayShow } from "@/features/auth/page-owner";
import {
  answerErrorText,
  closedText,
  LINK_NOT_FOUND,
  loadErrorText,
  openUntilText,
  type Answer,
} from "@/features/match-offer/offer-text";

type OfferPayload = {
  offer: {
    proposal: { status: string; expiresAt: string };
    task: { id: string; title: string; description: string; organizationId: string | null };
    candidate: { firstName: string; lastName: string };
    reasons: string[];
    /** After a yes: whether the task's email went out. Missing when the server can't tell. */
    taskEmailSent?: boolean;
  };
};

type Offer = OfferPayload["offer"];

/** The message is always one a person can read. */
async function fetchOffer(token: string): Promise<Offer> {
  const r = await fetch(`/api/matchmaking/offer/${encodeURIComponent(token)}`).catch(() => null);
  const data = (await r?.json().catch(() => null)) as { offer?: Offer } | null | undefined;
  if (!r?.ok || !data?.offer) throw new Error(loadErrorText(r?.status));
  return data.offer;
}

/** After a yes, answers whether the task's email went out, if the server can tell. */
async function postOfferAction(token: string, action: Answer): Promise<boolean | undefined> {
  const r = await fetch(`/api/matchmaking/offer/${encodeURIComponent(token)}/${action}`, {
    method: "POST",
  }).catch(() => null);
  const data = (await r?.json().catch(() => null)) as
    | { message?: string; taskEmailSent?: boolean }
    | null
    | undefined;
  if (r?.ok) return data?.taskEmailSent;
  throw new Error(answerErrorText(r?.status, data?.message));
}

const wasReloaded = () => {
  const [visit] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
  return visit?.type === "reload";
};

function LoadingOffer() {
  return (
    <div className="min-h-screen flex items-center justify-center p-6 font-mono text-sm">
      Loading offer…
    </div>
  );
}

/**
 * An offer can be answered without signing in. If someone was signed in when they opened it, this
 * visit in the browser's history remembers who, and the back button returns only them to it.
 */
export default function MatchOfferPage() {
  const { user, known } = useAuth();
  const [, setLocation] = useLocation();
  const state = useHistoryState() as { openedBy?: string } | null;
  const openedBy = state?.openedBy ?? null;
  const mayShow = offerMayShow(openedBy, user?.id ?? (known ? null : "unknown"), wasReloaded());

  useEffect(() => {
    if (user && !openedBy) window.history.replaceState({ ...state, openedBy: user.id }, "");
  }, [user, openedBy, state]);

  useEffect(() => {
    if (mayShow === false) setLocation("/", { replace: true });
  }, [mayShow, setLocation]);

  return mayShow === true ? <OfferToAnswer /> : <LoadingOffer />;
}

function OfferToAnswer() {
  const [, setLocation] = useLocation();
  const search = useSearch();
  const [, params] = useRoute("/match/offer/:token");
  const token = params?.token ?? "";

  const [offer, setOffer] = useState<Offer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [acting, setActing] = useState(false);
  const [answered, setAnswered] = useState(0);
  const messages = useRef<HTMLDivElement>(null);

  // The email links only say which answer to suggest. Mail programs open links too,
  // so nothing is sent until the person presses a button here.
  const action = new URLSearchParams(search).get("action");
  const suggested: Answer | null = action === "accept" || action === "decline" ? action : null;

  useEffect(() => {
    if (!token) {
      setError(LINK_NOT_FOUND);
      setLoading(false);
      return;
    }
    fetchOffer(token)
      .then(setOffer)
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
  }, [token]);

  // The buttons go away after an answer, and below a long task the message would be out of sight.
  useEffect(() => {
    if (!answered) return;
    messages.current?.focus({ preventScroll: true });
    messages.current?.scrollIntoView({ block: "start" });
  }, [answered]);

  const answer = async (choice: Answer) => {
    setActing(true);
    setError(null);
    const status = choice === "accept" ? "accepted" : "declined";
    try {
      const taskEmailSent = await postOfferAction(token, choice);
      setOffer((prev) => (prev ? { ...prev, proposal: { ...prev.proposal, status }, taskEmailSent } : prev));
    } catch (e) {
      // It may have been answered in another tab, or run out while this page was open.
      // Or the answer did come in, and only the reply to it got lost.
      const now = await fetchOffer(token).catch(() => null);
      if (now) setOffer(now);
      if (now?.proposal.status !== status) setError((e as Error).message);
    } finally {
      setActing(false);
      setAnswered((n) => n + 1);
    }
  };

  if (loading) return <LoadingOffer />;

  const status =
    offer?.proposal.status === "pending" && Date.parse(offer.proposal.expiresAt) < Date.now()
      ? "expired"
      : offer?.proposal.status;
  const closed =
    offer && status && status !== "pending"
      ? closedText(status, offer.proposal.expiresAt, offer.taskEmailSent)
      : null;
  const labels: Record<Answer, string> = {
    accept: suggested === "accept" ? "Yes, accept this task" : "Accept",
    decline: suggested === "decline" ? "Yes, decline this offer" : "Decline",
  };
  const answers: Answer[] = suggested === "decline" ? ["decline", "accept"] : ["accept", "decline"];

  return (
    <div className="min-h-screen p-6 max-w-lg mx-auto font-mono">
      <h1 className="text-lg uppercase tracking-widest mb-4">Task match offer</h1>

      <div ref={messages} tabIndex={-1} className="scroll-mt-6">
        {error ? (
          <Alert variant="destructive" className="mb-4">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        {closed ? (
          <Alert className="mb-4">
            <AlertDescription className="space-y-2">
              {closed.map((text) => (
                <p key={text}>{text}</p>
              ))}
            </AlertDescription>
          </Alert>
        ) : null}
      </div>

      {offer ? (
        <div className="border border-border p-4 space-y-3">
          <p className="text-sm">
            Hi {offer.candidate.firstName}, you were matched to:
          </p>
          <p className="font-semibold">{offer.task.title}</p>
          <p className="text-xs whitespace-pre-wrap text-muted-foreground">
            {offer.task.description}
          </p>
          {offer.reasons.length > 0 ? (
            <div className="text-xs space-y-1">
              <p>Why you:</p>
              <ul className="list-disc pl-4 space-y-1">
                {offer.reasons.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </div>
          ) : null}
          {status === "pending" ? (
            <div className="space-y-3 pt-2">
              <p className="text-xs text-muted-foreground">{openUntilText(offer.proposal.expiresAt)}</p>
              {suggested ? (
                <p className="text-sm">
                  {suggested === "accept"
                    ? "Would you like to accept this task? Nothing is sent until you confirm."
                    : "Would you like to decline this offer? Nothing is sent until you confirm."}
                </p>
              ) : null}
              <div className="flex flex-wrap gap-2">
                {answers.map((choice, i) => (
                  <Button
                    key={choice}
                    variant={i === 0 ? "default" : "outline"}
                    disabled={acting}
                    onClick={() => void answer(choice)}
                    className="rounded-none uppercase tracking-wider text-xs"
                  >
                    {labels[choice]}
                  </Button>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      <button
        type="button"
        // In place of this page: once they leave an offer, the link opens it again, not the back button.
        onClick={() => setLocation("/", { replace: true })}
        className="mt-6 text-xs uppercase tracking-widest underline text-muted-foreground"
      >
        Back to home
      </button>
    </div>
  );
}
