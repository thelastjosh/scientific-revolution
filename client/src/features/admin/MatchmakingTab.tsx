import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  fetchMatchmakingMetrics,
  fetchMatchmakingRuns,
  postMatchmakingDemo,
  type MatchmakingDemoResult,
  type MatchmakingMetricsPayload,
} from "@/lib/matchmaking-admin-api";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { percent, runInWords } from "./matching-words";

const RUNS_SHOWN = 30;

const when = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
// The server has already put each run on its local day, so a day such as 2026-12-26 is only written out here.
const dayFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" });
const shortDayFormat = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: "UTC" });

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="text-xs uppercase tracking-widest text-muted-foreground">{title}</h2>
      {children}
    </section>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="border border-border p-4">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1">
        <span className="text-2xl font-bold">{value}</span>
        {note ? <span className="block text-xs text-muted-foreground">{note}</span> : null}
      </dd>
    </div>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <p className="text-xs text-muted-foreground max-w-2xl leading-relaxed">{children}</p>;
}

function Offers({ totals, rates }: Pick<MatchmakingMetricsPayload, "totals" | "rates">) {
  const over = totals.acceptedProposals + totals.declinedProposals + totals.expiredProposals;
  const answers = [
    { label: "Said yes", share: rates.acceptRate, offers: totals.acceptedProposals },
    { label: "Said no", share: rates.declineRate, offers: totals.declinedProposals },
    { label: "Ran out without an answer", share: rates.expireRate, offers: totals.expiredProposals },
  ];
  return (
    <Section title="How offers end">
      <Note>
        {totals.proposals === 0
          ? "Nobody has been asked yet."
          : over === 0
            ? "No offer is over yet, so there are no shares to show."
            : `Shares of the ${count(over, "offer that is", "offers that are")} over. Offers still waiting for an answer aren't part of them. A yes stays a yes if that person no longer has the task.`}
      </Note>
      {totals.proposals > 0 ? (
        <dl className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {answers.map(({ label, share, offers }) =>
            share === null ? null : (
              <Stat key={label} label={label} value={percent(share)} note={count(offers, "offer", "offers")} />
            ),
          )}
          <Stat label="Still waiting for an answer" value={String(totals.pendingProposals)} />
        </dl>
      ) : null}
      {totals.unsentProposals > 0 ? (
        <Note>
          {count(totals.unsentProposals, "offer", "offers")} never went out, because our email couldn't be sent. Nobody was asked, so that isn't counted here.
        </Note>
      ) : null}
    </Section>
  );
}

function Days({ daily }: Pick<MatchmakingMetricsPayload, "daily">) {
  return (
    <Section title="Day by day">
      <div className="border border-border p-4 space-y-4">
        {/* The table below has the same numbers in words. */}
        <div aria-hidden="true">
          <ChartContainer
            config={{
              proposeRuns: { label: "Chose someone", color: "hsl(var(--foreground))" },
              waitRuns: { label: "Chose nobody", color: "hsl(var(--muted-foreground))" },
            }}
            className="h-[220px] w-full aspect-auto"
          >
            <BarChart data={daily}>
              <CartesianGrid vertical={false} />
              <XAxis
                dataKey="date"
                tickFormatter={(date: string) => shortDayFormat.format(new Date(date))}
                tickLine={false}
                axisLine={false}
                fontSize={10}
              />
              <YAxis allowDecimals={false} tickLine={false} axisLine={false} fontSize={10} />
              <ChartTooltip
                content={<ChartTooltipContent labelFormatter={(date) => dayFormat.format(new Date(String(date)))} />}
              />
              <Bar dataKey="proposeRuns" fill="var(--color-proposeRuns)" radius={0} />
              <Bar dataKey="waitRuns" fill="var(--color-waitRuns)" radius={0} />
            </BarChart>
          </ChartContainer>
          <p className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-muted-foreground">
            <span className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 bg-foreground" /> Runs that chose someone
            </span>
            <span className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 bg-muted-foreground" /> Runs that chose nobody
            </span>
          </p>
        </div>
        <details>
          <summary className="cursor-pointer text-xs underline underline-offset-4">Show these numbers in a table</summary>
          <Table className="mt-3">
            <TableHeader>
              <TableRow className="border-border hover:bg-transparent">
                <TableHead className="text-xs">Day</TableHead>
                <TableHead className="text-xs">Runs</TableHead>
                <TableHead className="text-xs">Chose someone</TableHead>
                <TableHead className="text-xs">Chose nobody</TableHead>
                <TableHead className="text-xs">Said yes</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {daily.slice().reverse().map((d) => (
                <TableRow key={d.date} className="border-border">
                  <TableCell className="whitespace-nowrap">{dayFormat.format(new Date(d.date))}</TableCell>
                  <TableCell>{d.runs}</TableCell>
                  <TableCell>{d.proposeRuns}</TableCell>
                  <TableCell>{d.waitRuns}</TableCell>
                  <TableCell>{d.accepted}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </details>
      </div>
    </Section>
  );
}

function LatestRuns() {
  const { data, error } = useQuery({
    queryKey: ["admin-matchmaking-runs"],
    queryFn: () => fetchMatchmakingRuns({ limit: RUNS_SHOWN }),
  });
  if (!data) {
    return error ? (
      <p role="alert" className="text-xs text-destructive">{error.message}</p>
    ) : (
      <Note>Loading the latest runs…</Note>
    );
  }
  if (data.runs.length === 0) return <Note>No runs yet.</Note>;
  return (
    <>
      <Note>
        Scores compare the people a run could ask. It leaves out whoever posted the task, anyone who turned it down or
        had it before, and, unless nobody else fits, anyone our email couldn't reach.
      </Note>
      {data.total > data.runs.length ? <Note>The newest {data.runs.length} of {data.total}.</Note> : null}
      <div className="border border-border overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow className="border-border hover:bg-transparent">
              <TableHead className="text-xs">When</TableHead>
              <TableHead className="text-xs">Task</TableHead>
              <TableHead className="text-xs">Result</TableHead>
              <TableHead className="text-xs">Best score</TableHead>
              <TableHead className="text-xs">Why</TableHead>
              <TableHead className="text-xs">Matcher</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.runs.map((r) => (
              <TableRow key={r.id} className="border-border align-top">
                <TableCell className="text-xs whitespace-nowrap">
                  <time dateTime={r.createdAt}>{when.format(new Date(r.createdAt))}</time>
                </TableCell>
                <TableCell className="text-xs font-mono whitespace-nowrap">{r.taskId}</TableCell>
                <TableCell className="text-xs whitespace-nowrap">
                  {r.decision === "propose" ? "Chose someone" : "Chose nobody"}
                </TableCell>
                <TableCell className="text-xs">{r.confidence.toFixed(2)}</TableCell>
                <TableCell className="text-xs min-w-[240px] max-w-[360px] leading-relaxed">{runInWords(r)}</TableCell>
                <TableCell className="text-xs whitespace-nowrap">
                  {r.moduleId}, version {r.moduleVersion}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}

/** Works only with the made-up people from `npm run db:seed`, so it shows only where they are. */
function TestRun() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [result, setResult] = useState<MatchmakingDemoResult | null>(null);
  const test = useMutation({
    mutationFn: () => postMatchmakingDemo({ taskId: "T-500103", reset: true }),
    onSuccess: (demo) => {
      setResult(demo);
      queryClient.invalidateQueries({ queryKey: ["admin-matchmaking-metrics"] });
      queryClient.invalidateQueries({ queryKey: ["admin-matchmaking-runs"] });
    },
    onError: (e: Error) => {
      toast({ title: "The test run didn't work", description: e.message, variant: "destructive" });
    },
  });

  return (
    <Section title="Try it with made-up people">
      <div className="border border-border p-4 space-y-3">
        <Note>
          This database has the made-up people for testing. A test run makes the made-up task{" "}
          <span className="font-mono text-foreground">T-500103</span> a draft again, looks for someone to ask, and shows
          you the link in their offer. It counts in the numbers above.
        </Note>
        <Button
          type="button"
          variant="outline"
          disabled={test.isPending}
          onClick={() => test.mutate()}
          className="rounded-none text-xs uppercase tracking-wider"
        >
          {test.isPending ? "Looking…" : "Start a test run"}
        </Button>
        <div role="status" className="text-xs space-y-1 break-words">
          {result ? (
            <>
              <p>{runInWords(result)}</p>
              {result.candidateEmail ? (
                <p>
                  The offer is for {result.candidateEmail}.{" "}
                  {result.emailSkipped ? "Email is off here, so nothing was sent." : "We emailed it."}
                </p>
              ) : null}
              {result.urls ? (
                <p>
                  <a href={result.urls.offerPage} className="underline" target="_blank" rel="noreferrer">
                    Open the offer
                  </a>{" "}
                  to say yes or no (opens in a new tab).
                </p>
              ) : null}
            </>
          ) : null}
        </div>
      </div>
    </Section>
  );
}

export default function MatchmakingTab() {
  const { data: metrics, error } = useQuery({
    queryKey: ["admin-matchmaking-metrics"],
    queryFn: fetchMatchmakingMetrics,
  });

  if (!metrics) {
    return error ? (
      <p role="alert" className="text-xs text-destructive">{error.message}</p>
    ) : (
      <p className="text-xs text-muted-foreground uppercase tracking-widest">Loading the numbers on matching…</p>
    );
  }

  const { totals, rates } = metrics;
  return (
    <div className="space-y-8">
      <Note>
        A <b className="text-foreground">run</b> is one search for someone to ask about a task. An{" "}
        <b className="text-foreground">offer</b> is the email that asks that one person, who can say yes or no until it
        runs out. A <b className="text-foreground">score</b>, from 0 to 1, says how well someone's profile fits the task.
      </Note>

      <Offers totals={totals} rates={rates} />

      <Section title="How runs end">
        {rates.matchRate === null || rates.waitRate === null ? (
          <Note>No runs yet. The first comes when someone submits a task for matching.</Note>
        ) : (
          <>
            <Note>{totals.runs === 1 ? "There has been one run so far." : `Shares of all ${totals.runs} runs.`} A task can have several.</Note>
            <dl className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <Stat
                label="Chose someone"
                value={percent(rates.matchRate)}
                note={count(totals.proposeRuns, "run", "runs")}
              />
              <Stat
                label="Chose nobody"
                value={percent(rates.waitRate)}
                note={count(totals.waitRuns, "run", "runs")}
              />
            </dl>
          </>
        )}
      </Section>

      {metrics.daily.length > 0 ? <Days daily={metrics.daily} /> : null}

      {metrics.byModule.length > 0 ? (
        <Section title="By version of the matcher">
          <Note>The matcher is the part of Sourceful that scores people. Its version changes when we change its rules.</Note>
          <div className="border border-border overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="border-border hover:bg-transparent">
                  <TableHead className="text-xs">Matcher</TableHead>
                  <TableHead className="text-xs">Runs</TableHead>
                  <TableHead className="text-xs">Chose someone</TableHead>
                  <TableHead className="text-xs">Chose nobody</TableHead>
                  <TableHead className="text-xs">Average best score</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {metrics.byModule.map((m) => (
                  <TableRow key={`${m.moduleId}-${m.moduleVersion}`} className="border-border">
                    <TableCell className="whitespace-nowrap">
                      {m.moduleId}, version {m.moduleVersion}
                    </TableCell>
                    <TableCell>{m.runs}</TableCell>
                    <TableCell>{m.proposeRuns}</TableCell>
                    <TableCell>{m.waitRuns}</TableCell>
                    <TableCell>{m.avgConfidence.toFixed(2)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </Section>
      ) : null}

      <Section title="Latest runs">
        <LatestRuns />
      </Section>

      {metrics.demoAvailable ? <TestRun /> : null}
    </div>
  );
}
