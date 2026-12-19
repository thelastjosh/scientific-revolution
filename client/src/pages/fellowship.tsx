import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import type { FellowshipPrimerSection } from "@shared/fellowship-pilot";

type PilotInfo = {
  cohort: {
    name: string;
    organizer: string;
    callUrl: string;
    seminarUrl: string;
    locationNote: string;
    dates: string;
    commitment: string;
    honorarium: string;
    deadlineLabel: string;
  };
  primer: FellowshipPrimerSection[];
  inviteToken: string | null;
  canReview: boolean;
};

const labelCls = "text-[10px] uppercase tracking-widest text-muted-foreground";
const btnCls = "rounded-none uppercase tracking-wider text-xs";

function PrimerSection({ section, index }: { section: FellowshipPrimerSection; index: number }) {
  const [picked, setPicked] = useState<number | null>(null);
  return (
    <div className="border border-border p-4 space-y-3">
      <h3 className="text-sm font-semibold">
        {index + 1}. {section.title}
      </h3>
      {section.body.split(/\n\n+/).map((p) => (
        <p key={p} className="text-sm">
          {p}
        </p>
      ))}
      <p className={labelCls}>Check your understanding</p>
      <p className="text-sm">{section.check.question}</p>
      <div className="space-y-1">
        {section.check.options.map((o, idx) => (
          <label key={o} className="block text-sm cursor-pointer">
            <input
              type="radio"
              name={`check-${section.id}`}
              className="mr-2"
              checked={picked === idx}
              onChange={() => setPicked(idx)}
            />
            {o}
          </label>
        ))}
      </div>
      {picked !== null ? (
        <p className="text-xs text-muted-foreground">
          {picked === section.check.answer ? "Right. " : "Not quite. "}
          {section.check.explain}
        </p>
      ) : null}
    </div>
  );
}

export default function FellowshipPage() {
  const [, setLocation] = useLocation();
  const [info, setInfo] = useState<PilotInfo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showPrimer, setShowPrimer] = useState(false);

  useEffect(() => {
    fetch("/api/fellowship/pilot", { credentials: "include" })
      .then(async (r) => {
        if (!r.ok) throw new Error(`Could not load the fellowship page (${r.status})`);
        return (await r.json()) as PilotInfo;
      })
      .then(setInfo)
      .catch((e: Error) => setLoadError(e.message));
  }, []);

  if (loadError) {
    return (
      <div className="min-h-screen p-6 max-w-2xl mx-auto font-mono">
        <Alert variant="destructive">
          <AlertTitle>Error</AlertTitle>
          <AlertDescription>{loadError}</AlertDescription>
        </Alert>
      </div>
    );
  }
  if (!info) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 font-mono text-sm">
        Loading…
      </div>
    );
  }

  const { cohort } = info;
  const startInterview = () =>
    setLocation(info.inviteToken ? `/?invite=${encodeURIComponent(info.inviteToken)}` : "/");

  return (
    <div className="min-h-screen p-6 max-w-2xl mx-auto font-mono space-y-6">
      <header className="space-y-3">
        <p className={labelCls}>{cohort.organizer} · via Sourceful</p>
        <h1 className="text-lg uppercase tracking-widest">{cohort.name}</h1>
        <p className="text-sm">
          Thanks for your interest. This isn't just a CV and a cover letter. AI can write a cover
          letter for anyone, and it doesn't tell us much about you.
        </p>
        <p className="text-sm">
          The first step is a short Sourceful interview: a conversation where you tell us your story
          in whatever form suits you. Share a CV or a LinkedIn link, or just talk. We'd like to
          understand what draws you to public AI, which issue area you care about, and what you hope
          to learn or get out of this.
        </p>
        <p className="text-sm">
          Only five people will become fellows this year. Whatever happens, we hope you come away
          knowing more about public AI and with a way to stay involved in the movement.
        </p>
        <div className="border border-border p-3 text-sm">
          <strong>{cohort.locationNote}</strong>
        </div>
        <p className="text-xs text-muted-foreground">
          {cohort.dates} · {cohort.commitment} · {cohort.honorarium} honorarium · apply by{" "}
          {cohort.deadlineLabel} ·{" "}
          <a href={cohort.callUrl} className="underline" target="_blank" rel="noreferrer">
            full call
          </a>
        </p>
        {info.canReview ? (
          <button
            type="button"
            onClick={() => setLocation("/publicai/policy-fellowship/review")}
            className="text-xs uppercase tracking-widest underline"
          >
            See who has come in through this page
          </button>
        ) : null}
      </header>

      <div className="flex flex-wrap gap-2">
        <Button onClick={startInterview} className={btnCls}>
          Start your Sourceful interview
        </Button>
        <Button variant="outline" onClick={() => setShowPrimer((v) => !v)} className={btnCls}>
          {showPrimer ? "Hide the primer" : "Read a 5-minute primer first"}
        </Button>
      </div>

      {showPrimer ? (
        <section className="space-y-4">
          <p className="text-xs text-muted-foreground">
            Optional. A short introduction to what fellows work on. The questions are just to help
            the ideas stick; nothing is recorded.
          </p>
          {info.primer.map((s, i) => (
            <PrimerSection key={s.id} section={s} index={i} />
          ))}
          <Button onClick={startInterview} className={btnCls}>
            Start your Sourceful interview
          </Button>
        </section>
      ) : null}

      <p className="text-xs text-muted-foreground">
        Want to meet the community in the meantime? The{" "}
        <a href={cohort.seminarUrl} className="underline" target="_blank" rel="noreferrer">
          Public AI Seminar
        </a>{" "}
        is open to everyone.
      </p>
    </div>
  );
}
