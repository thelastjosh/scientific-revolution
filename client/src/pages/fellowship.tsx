import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useSearch } from "wouter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  countWords,
  type FellowshipIssueArea,
  type FellowshipPilotMode,
  type FellowshipPrimerSection,
} from "@shared/fellowship-pilot";

type PilotInfo = {
  mode: FellowshipPilotMode;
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
  issueAreas: FellowshipIssueArea[];
  presenceOptions: { id: string; label: string }[];
  primer: FellowshipPrimerSection[];
  reflection: { prompt: string; minWords: number; maxWords: number };
  hopes: { prompt: string; minWords: number; maxWords: number };
  canReview: boolean;
};

const labelCls = "text-[10px] uppercase tracking-widest text-muted-foreground";
const btnCls = "rounded-none uppercase tracking-wider text-xs";

/** Deeplinks may name an issue area by id or by its job page slug, e.g. ai-governance-policy-fellow. */
function areaFromParam(raw: string | null, areas: FellowshipIssueArea[]): string {
  if (!raw) return "";
  const v = raw.trim().toLowerCase().replace(/-fellow$/, "").replace(/-policy$/, "");
  return areas.some((a) => a.id === v) ? v : "";
}

export default function FellowshipPage() {
  const [, setLocation] = useLocation();
  const search = useSearch();
  const params = useMemo(() => new URLSearchParams(search), [search]);

  const [info, setInfo] = useState<PilotInfo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [step, setStep] = useState<"primer" | "apply">("primer");

  const [issueAreaId, setIssueAreaId] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [presence, setPresence] = useState("");
  const [reflection, setReflection] = useState("");
  const [hopes, setHopes] = useState("");
  const [link, setLink] = useState("");
  const [eventsOptIn, setEventsOptIn] = useState(false);
  const [website, setWebsite] = useState("");
  const openedAt = useRef<number>(Date.now());

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    fetch("/api/fellowship/pilot", { credentials: "include" })
      .then(async (r) => {
        if (!r.ok) throw new Error(`Could not load the fellowship page (${r.status})`);
        return (await r.json()) as PilotInfo;
      })
      .then((data) => {
        setInfo(data);
        setIssueAreaId((prev) => prev || areaFromParam(params.get("area"), data.issueAreas));
      })
      .catch((e: Error) => setLoadError(e.message));
  }, [params]);

  const words = countWords(reflection);
  const hopesWords = countWords(hopes);
  const allAnswered = !!info && info.primer.every((s) => answers[s.id] !== undefined);

  const canSubmit =
    !!info &&
    allAnswered &&
    !!issueAreaId &&
    name.trim().length >= 2 &&
    email.includes("@") &&
    !!presence &&
    words >= info.reflection.minWords &&
    words <= info.reflection.maxWords &&
    hopesWords >= info.hopes.minWords &&
    hopesWords <= info.hopes.maxWords &&
    !submitting;

  const submit = async () => {
    setSubmitting(true);
    setSubmitError(null);
    try {
      const r = await fetch("/api/fellowship/applications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          email,
          issueAreaId,
          presence,
          primerAnswers: answers,
          reflection,
          hopes,
          link,
          eventsOptIn,
          website,
          elapsedMs: Date.now() - openedAt.current,
        }),
      });
      const data = (await r.json().catch(() => ({}))) as { message?: string };
      if (!r.ok) throw new Error(data.message ?? `Submission failed (${r.status})`);
      setDone(true);
      window.scrollTo({ top: 0 });
    } catch (e) {
      setSubmitError((e as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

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

  return (
    <div className="min-h-screen p-6 max-w-2xl mx-auto font-mono space-y-6">
      <header className="space-y-2">
        <p className={labelCls}>{cohort.organizer} · via Sourceful</p>
        <h1 className="text-lg uppercase tracking-widest">{cohort.name}</h1>
        <p className="text-sm">
          This isn't just a CV and a cover letter. You'll still share your CV, through Sourceful's
          usual onboarding at the end. But AI can write a cover letter for anyone, and it doesn't
          tell us much about you.
        </p>
        <p className="text-sm">
          So think of the next 15 minutes as a short introduction to public AI policy and a chance
          for us to get to know you. You'll read a primer on what fellows work on, with a few
          questions to check your understanding, tell us in your own words what draws you here and
          what you hope to get out of it, and then set up your Sourceful profile.
        </p>
        <p className="text-sm">
          Only five people will become fellows this year. Whatever happens with your application,
          we hope you come away knowing more, and with a way to stay involved in the movement.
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
        {info.mode === "memory" ? (
          <p className="text-[10px] uppercase tracking-widest text-amber-600">
            Preview: applications here are kept in memory for testing and are not saved.
          </p>
        ) : null}
        {info.canReview ? (
          <button
            type="button"
            onClick={() => setLocation("/fellowship/review")}
            className="text-xs uppercase tracking-widest underline"
          >
            Open the organizer review page
          </button>
        ) : null}
      </header>

      {info.mode === "closed" ? (
        <Alert>
          <AlertTitle>Not open yet</AlertTitle>
          <AlertDescription>
            Applications through Sourceful aren't open yet. For now, follow the instructions on the{" "}
            <a href={cohort.callUrl} className="underline">
              fellowship call
            </a>
            .
          </AlertDescription>
        </Alert>
      ) : done ? (
        <Alert>
          <AlertTitle>Thank you, we're glad you're here</AlertTitle>
          <AlertDescription className="space-y-3">
            <p className={labelCls}>Part 3 of 3 · Your Sourceful profile</p>
            <p>
              One last step: share your CV or LinkedIn and say hello in Sourceful's onboarding chat.
              That's where your profile lives, so we can see your background next to your answers.
              Please use the same email, {email}.
            </p>
            <Button onClick={() => setLocation("/")} className={btnCls}>
              Continue to your profile
            </Button>
            <p>
              We read every application ourselves. When we have news or questions, we'll write to you
              at {email}.
            </p>
            <p>Whatever happens with the fellowship, there are ways to stay involved:</p>
            <ul className="list-disc pl-5 space-y-1">
              <li>
                The{" "}
                <a href={cohort.seminarUrl} className="underline" target="_blank" rel="noreferrer">
                  Public AI Seminar
                </a>{" "}
                is open to everyone.
              </li>
              {eventsOptIn ? <li>We'll let you know about Public AI events in DC.</li> : null}
            </ul>
          </AlertDescription>
        </Alert>
      ) : step === "primer" ? (
        <section className="space-y-5">
          <h2 className={labelCls}>Part 1 of 3 · Primer</h2>
          <p className="text-xs text-muted-foreground">
            The questions aren't pass or fail. They're here to help the ideas stick, and you'll see
            the answer right away.
          </p>
          {info.primer.map((s, i) => {
            const picked = answers[s.id];
            const answered = picked !== undefined;
            return (
              <div key={s.id} className="border border-border p-4 space-y-3">
                <h3 className="text-sm font-semibold">
                  {i + 1}. {s.title}
                </h3>
                {s.body.split(/\n\n+/).map((p) => (
                  <p key={p} className="text-sm">
                    {p}
                  </p>
                ))}
                <p className={labelCls}>Check your understanding</p>
                <p className="text-sm">{s.check.question}</p>
                <div className="space-y-1">
                  {s.check.options.map((o, idx) => (
                    <label key={o} className="block text-sm cursor-pointer">
                      <input
                        type="radio"
                        name={`check-${s.id}`}
                        className="mr-2"
                        disabled={answered}
                        checked={picked === idx}
                        onChange={() => setAnswers((a) => ({ ...a, [s.id]: idx }))}
                      />
                      {o}
                    </label>
                  ))}
                </div>
                {answered ? (
                  <p className="text-xs text-muted-foreground">
                    {picked === s.check.answer ? "Right. " : "Not quite. "}
                    {s.check.explain}
                  </p>
                ) : null}
              </div>
            );
          })}
          <Button
            disabled={!allAnswered}
            onClick={() => {
              setStep("apply");
              window.scrollTo({ top: 0 });
            }}
            className={btnCls}
          >
            Continue to your application
          </Button>
        </section>
      ) : (
        <section className="space-y-5">
          <h2 className={labelCls}>Part 2 of 3 · About you</h2>
          <p className="text-xs text-muted-foreground">
            Please write these yourself, in your own voice. Short and honest is better than
            polished.
          </p>

          <div className="space-y-2">
            <p className={labelCls}>Issue area</p>
            {info.issueAreas.map((a) => (
              <label key={a.id} className="block text-sm cursor-pointer">
                <input
                  type="radio"
                  name="issueArea"
                  className="mr-2"
                  checked={issueAreaId === a.id}
                  onChange={() => setIssueAreaId(a.id)}
                />
                {a.label}
              </label>
            ))}
          </div>

          <div className="space-y-1">
            <p className={labelCls}>What draws you</p>
            <p className="text-sm">{info.reflection.prompt}</p>
            <Textarea
              value={reflection}
              onChange={(e) => setReflection(e.target.value)}
              rows={7}
              className="rounded-none text-sm"
            />
            <p
              className={`text-xs ${words > 0 && (words < info.reflection.minWords || words > info.reflection.maxWords) ? "text-destructive" : "text-muted-foreground"}`}
            >
              {words} words ({info.reflection.minWords}–{info.reflection.maxWords})
            </p>
          </div>

          <div className="space-y-1">
            <p className={labelCls}>What you hope for</p>
            <p className="text-sm">{info.hopes.prompt}</p>
            <Textarea
              value={hopes}
              onChange={(e) => setHopes(e.target.value)}
              rows={5}
              className="rounded-none text-sm"
            />
            <p
              className={`text-xs ${hopesWords > 0 && (hopesWords < info.hopes.minWords || hopesWords > info.hopes.maxWords) ? "text-destructive" : "text-muted-foreground"}`}
            >
              {hopesWords} words ({info.hopes.minWords}–{info.hopes.maxWords})
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label className={labelCls}>Name</Label>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="rounded-none text-sm"
                autoComplete="name"
              />
            </div>
            <div className="space-y-1">
              <Label className={labelCls}>Email</Label>
              <Input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="rounded-none text-sm"
                autoComplete="email"
              />
            </div>
          </div>

          <div className="space-y-1">
            <Label className={labelCls}>Link (optional)</Label>
            <Input
              value={link}
              onChange={(e) => setLink(e.target.value)}
              className="rounded-none text-sm"
              placeholder="https://… LinkedIn, resume or personal site"
            />
          </div>

          <div className="space-y-2">
            <p className={labelCls}>Where will you be based?</p>
            {info.presenceOptions.map((o) => (
              <label key={o.id} className="block text-sm cursor-pointer">
                <input
                  type="radio"
                  name="presence"
                  className="mr-2"
                  checked={presence === o.id}
                  onChange={() => setPresence(o.id)}
                />
                {o.label}
              </label>
            ))}
            {presence === "elsewhere" ? (
              <p className="text-xs text-muted-foreground">
                You can still apply, but this is a DC-based cohort.
              </p>
            ) : null}
          </div>

          <label className="block text-sm cursor-pointer">
            <input
              type="checkbox"
              className="mr-2"
              checked={eventsOptIn}
              onChange={(e) => setEventsOptIn(e.target.checked)}
            />
            Tell me about Public AI events in DC, whether or not I'm selected.
          </label>

          {/* Honeypot: hidden from people, filled in by some bots. */}
          <div aria-hidden="true" className="hidden">
            <label>
              Website
              <input
                tabIndex={-1}
                autoComplete="off"
                value={website}
                onChange={(e) => setWebsite(e.target.value)}
              />
            </label>
          </div>

          {submitError ? (
            <Alert variant="destructive">
              <AlertTitle>Not sent</AlertTitle>
              <AlertDescription>{submitError}</AlertDescription>
            </Alert>
          ) : null}
          <div className="flex gap-2">
            <Button
              variant="outline"
              onClick={() => setStep("primer")}
              className={btnCls}
            >
              Back to the primer
            </Button>
            <Button disabled={!canSubmit} onClick={() => void submit()} className={btnCls}>
              {submitting ? "Sending…" : "Send my application"}
            </Button>
          </div>
          <p className="text-[10px] text-muted-foreground">
            We use your details only to review your application and contact you about it.
          </p>
        </section>
      )}
    </div>
  );
}
