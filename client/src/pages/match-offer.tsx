import { useEffect, useState } from "react";
import { useLocation, useRoute, useSearch } from "wouter";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

type OfferPayload = {
  offer: {
    proposal: { status: string; expiresAt: string };
    task: { id: string; title: string; description: string; organizationId: string | null };
    candidate: { firstName: string; lastName: string };
    reasons: string[];
  };
};

async function fetchOffer(token: string): Promise<OfferPayload["offer"]> {
  const r = await fetch(`/api/matchmaking/offer/${encodeURIComponent(token)}`);
  const data = (await r.json().catch(() => ({}))) as { message?: string; offer?: OfferPayload["offer"] };
  if (!r.ok || !data.offer) {
    throw new Error(data.message ?? `Offer not found (${r.status})`);
  }
  return data.offer;
}

type Answer = "accept" | "decline";

async function postOfferAction(token: string, action: Answer) {
  const r = await fetch(`/api/matchmaking/offer/${encodeURIComponent(token)}/${action}`, {
    method: "POST",
  });
  const data = (await r.json().catch(() => ({}))) as { message?: string; ok?: boolean };
  if (!r.ok) {
    throw new Error(data.message ?? `${action} failed (${r.status})`);
  }
}

const closedMessages: Record<string, string> = {
  accepted: "You've accepted this task.",
  declined: "You've declined this offer.",
  expired: "This offer has expired, so it can't be answered any more.",
};

export default function MatchOfferPage() {
  const [, setLocation] = useLocation();
  const search = useSearch();
  const [, params] = useRoute("/match/offer/:token");
  const token = params?.token ?? "";

  const [offer, setOffer] = useState<OfferPayload["offer"] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [acting, setActing] = useState(false);

  // The email links only say which answer to suggest. Mail programs open links too,
  // so nothing is sent until the person presses a button here.
  const action = new URLSearchParams(search).get("action");
  const suggested: Answer | null = action === "accept" || action === "decline" ? action : null;

  useEffect(() => {
    if (!token) {
      setError("Invalid offer link");
      setLoading(false);
      return;
    }
    fetchOffer(token)
      .then(setOffer)
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
  }, [token]);

  const answer = async (choice: Answer) => {
    setActing(true);
    setError(null);
    try {
      await postOfferAction(token, choice);
      const status = choice === "accept" ? "accepted" : "declined";
      setOffer((prev) => (prev ? { ...prev, proposal: { ...prev.proposal, status } } : prev));
    } catch (e) {
      setError((e as Error).message);
      // It may have been answered in another tab, or run out while this page was open.
      await fetchOffer(token).then(setOffer).catch(() => {});
    } finally {
      setActing(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 font-mono text-sm">
        Loading offer…
      </div>
    );
  }

  const status =
    offer?.proposal.status === "pending" && Date.parse(offer.proposal.expiresAt) < Date.now()
      ? "expired"
      : offer?.proposal.status;
  const closedMessage =
    status && status !== "pending" ? (closedMessages[status] ?? "This offer is closed.") : null;
  const labels: Record<Answer, string> = {
    accept: suggested === "accept" ? "Yes, accept this task" : "Accept",
    decline: suggested === "decline" ? "Yes, decline this offer" : "Decline",
  };
  const answers: Answer[] = suggested === "decline" ? ["decline", "accept"] : ["accept", "decline"];

  return (
    <div className="min-h-screen p-6 max-w-lg mx-auto font-mono">
      <h1 className="text-lg uppercase tracking-widest mb-4">Task match offer</h1>

      {error ? (
        <Alert variant="destructive" className="mb-4">
          <AlertTitle>Error</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      {closedMessage ? (
        <Alert className="mb-4">
          <AlertDescription>{closedMessage}</AlertDescription>
        </Alert>
      ) : null}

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
          <p className="text-[10px] text-muted-foreground uppercase tracking-widest">
            Status: {status} · expires {offer.proposal.expiresAt.slice(0, 10)}
          </p>
          {status === "pending" ? (
            <div className="space-y-3 pt-2">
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
        onClick={() => setLocation("/")}
        className="mt-6 text-xs uppercase tracking-widest underline text-muted-foreground"
      >
        Back to home
      </button>
    </div>
  );
}
