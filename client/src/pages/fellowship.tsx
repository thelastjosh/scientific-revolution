import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  countWords,
  type FellowshipIssueArea,
  type FellowshipPilotMode,
  type FellowshipStarterTask,
} from "@shared/fellowship-pilot";

type PilotInfo = {
  mode: FellowshipPilotMode;
  cohort: {
    name: string;
    organizer: string;
    callUrl: string;
    basedIn: string;
    locationNote: string;
    dates: string;
    commitment: string;
    honorarium: string;
    deadlineLabel: string;
  };
  issueAreas: FellowshipIssueArea[];
  presenceOptions: { id: string; label: string }[];
  tasks: FellowshipStarterTask[];
  canReview: boolean;
};

const labelCls = "text-[10px] uppercase tracking-widest text-muted-foreground";
const btnCls = "rounded-none uppercase tracking-wider text-xs";

export default function FellowshipPage() {
  const [, setLocation] = useLocation();
  const [info, setInfo] = useState<PilotInfo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [issueAreaId, setIssueAreaId] = useState("");
  const [taskId, setTaskId] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [presence, setPresence] = useState("");
  const [contribution, setContribution] = useState("");
  const [link, setLink] = useState("");
  const [howMade, setHowMade] = useState("");
  const [website, setWebsite] = useState("");
  const openedAt = useRef<number | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    fetch("/api/fellowship/pilot", { credentials: "include" })
      .then(async (r) => {
        if (!r.ok) throw new Error(`Could not load the fellowship pilot (${r.status})`);
        return (await r.json()) as PilotInfo;
      })
      .then(setInfo)
      .catch((e: Error) => setLoadError(e.message));
  }, []);

  const task = useMemo(() => info?.tasks.find((t) => t.id === taskId), [info, taskId]);
  const words = countWords(contribution);

  useEffect(() => {
    if (task) openedAt.current = Date.now();
  }, [task]);

  const canSubmit =
    !!task &&
    !!issueAreaId &&
    name.trim().length >= 2 &&
    email.includes("@") &&
    !!presence &&
    words >= task.minWords &&
    words <= task.maxWords &&
    !submitting;

  const submit = async () => {
    if (!task) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const r = await fetch("/api/fellowship/contributions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          email,
          issueAreaId,
          taskId,
          presence,
          contribution,
          link,
          process: howMade,
          website,
          elapsedMs: openedAt.current ? Date.now() - openedAt.current : undefined,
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
          Apply by doing a small piece of real fellowship work. Instead of a cover letter, pick one
          starter task in your issue area and send us what you make. Organizers read every
          contribution, and good work goes into the fellowship's shared library whether or not you
          are selected.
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
            Preview: submissions here are kept in memory for testing and are not saved.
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
          <AlertTitle>Thanks, we have your contribution</AlertTitle>
          <AlertDescription className="space-y-2">
            <p>
              Organizers review contributions as they arrive and will write to you at {email}. You
              don't need to send anything else.
            </p>
            <p>
              Want to keep contributing to public AI beyond the fellowship?{" "}
              <button type="button" className="underline" onClick={() => setLocation("/")}>
                Tell Sourceful how you can help
              </button>
              .
            </p>
          </AlertDescription>
        </Alert>
      ) : (
        <>
          <section className="space-y-3">
            <h2 className={labelCls}>1. Your issue area</h2>
            <div className="grid gap-2">
              {info.issueAreas.map((a) => (
                <label
                  key={a.id}
                  className={`border p-2 text-sm cursor-pointer ${issueAreaId === a.id ? "border-foreground" : "border-border"}`}
                >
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
          </section>

          <section className="space-y-3">
            <h2 className={labelCls}>2. Pick one starter task</h2>
            <div className="grid gap-2">
              {info.tasks.map((t) => (
                <label
                  key={t.id}
                  className={`border p-3 text-sm cursor-pointer ${taskId === t.id ? "border-foreground" : "border-border"}`}
                >
                  <input
                    type="radio"
                    name="task"
                    className="mr-2"
                    checked={taskId === t.id}
                    onChange={() => setTaskId(t.id)}
                  />
                  <span className="font-semibold">{t.title}</span>
                  <span className="block text-xs text-muted-foreground mt-1 ml-5">
                    {t.summary} ({t.timeHint})
                  </span>
                </label>
              ))}
            </div>
          </section>

          {task ? (
            <>
              <section className="space-y-3 border border-border p-4">
                <h2 className={labelCls}>3. The task: {task.title}</h2>
                {task.brief.split(/\n\n+/).map((p) => (
                  <p key={p} className="text-sm">
                    {p}
                  </p>
                ))}
                <p className={labelCls}>What we look for</p>
                <ul className="text-sm list-disc pl-5 space-y-1">
                  {task.lookFor.map((l) => (
                    <li key={l}>{l}</li>
                  ))}
                </ul>
                <p className="text-xs text-muted-foreground">
                  {task.minWords}–{task.maxWords} words. You can use any tools you like; tell us how
                  you made it below.
                </p>
              </section>

              <section className="space-y-4">
                <h2 className={labelCls}>4. Your contribution</h2>
                <div className="space-y-1">
                  <Textarea
                    value={contribution}
                    onChange={(e) => setContribution(e.target.value)}
                    rows={14}
                    className="rounded-none text-sm"
                    placeholder="Write your contribution here."
                  />
                  <p
                    className={`text-xs ${words > 0 && (words < task.minWords || words > task.maxWords) ? "text-destructive" : "text-muted-foreground"}`}
                  >
                    {words} words ({task.minWords}–{task.maxWords})
                  </p>
                </div>
                <div className="space-y-1">
                  <Label className={labelCls}>Link (optional)</Label>
                  <Input
                    value={link}
                    onChange={(e) => setLink(e.target.value)}
                    className="rounded-none text-sm"
                    placeholder="https://… a doc with the same work, or your site"
                  />
                </div>
                <div className="space-y-1">
                  <Label className={labelCls}>How you made it (optional)</Label>
                  <Textarea
                    value={howMade}
                    onChange={(e) => setHowMade(e.target.value)}
                    rows={3}
                    className="rounded-none text-sm"
                    placeholder="Sources you used, who you talked to, and any AI tools."
                  />
                </div>
              </section>

              <section className="space-y-4">
                <h2 className={labelCls}>5. About you</h2>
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
                      You can still send your contribution, but this is a DC-based cohort.
                    </p>
                  ) : null}
                </div>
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
                <Button disabled={!canSubmit} onClick={() => void submit()} className={btnCls}>
                  {submitting ? "Sending…" : "Send my contribution"}
                </Button>
                <p className="text-[10px] text-muted-foreground">
                  We use your name and email only to review your application and contact you about
                  it.
                </p>
              </section>
            </>
          ) : null}
        </>
      )}
    </div>
  );
}
