import { memo, useEffect, useId, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fellowshipCsv } from "@/lib/fellowship-csv";
import { findPeople, folded, joinedDay, profileTexts } from "@/lib/fellowship-list";
import { reached, whatWentWrong } from "@/lib/form-errors";
import { cn } from "@/lib/utils";
import type { FellowshipPerson } from "@shared/fellowship-pilot";

const btnCls = "rounded-none uppercase tracking-wider text-xs";
const SMALL_CAPS = "text-[10px] uppercase tracking-widest text-muted-foreground";

class NotAReviewer extends Error {}

async function fetchPeople(): Promise<FellowshipPerson[]> {
  const r = await reached(fetch("/api/fellowship/people", { credentials: "include", cache: "no-store" }));
  const data = (await r.json().catch(() => null)) as { message?: string; people?: FellowshipPerson[] } | null;
  if (r.status === 403) throw new NotAReviewer();
  if (!r.ok || !data?.people) {
    throw new Error(whatWentWrong(r.status, data, "Something went wrong on our side. Please try again in a moment."));
  }
  return data.people;
}

function Page({ title, titleRef, children }: { title: string; titleRef: Ref<HTMLHeadingElement>; children: ReactNode }) {
  return (
    <main className="min-h-screen p-4 sm:p-6 max-w-3xl mx-auto font-mono space-y-4">
      <h1 ref={titleRef} tabIndex={-1} className="text-lg uppercase tracking-widest break-words focus:outline-none">
        {title}
      </h1>
      {children}
    </main>
  );
}

export default function FellowshipReviewPage() {
  const [search, setSearch] = useState("");
  const { data: people, error, isFetching, refetch } = useQuery({
    queryKey: ["fellowship-people"],
    queryFn: fetchPeople,
    // Read it again on every visit.
    gcTime: 0,
    // Without a connection, say so now.
    networkMode: "always",
  });
  const found = useMemo(() => findPeople(people ?? [], search), [people, search]);

  const refused = error instanceof NotAReviewer;
  // While we try again there's no error for a moment, and the button should stay where it is.
  const [tryingAgain, setTryingAgain] = useState(false);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const settled = Boolean(people) || refused;
  useEffect(() => {
    if (!tryingAgain || !settled) return;
    setTryingAgain(false);
    // "Try again" is gone, and the keyboard's place with it.
    titleRef.current?.focus();
  }, [tryingAgain, settled]);

  const exportCsv = () => {
    const blob = new Blob([fellowshipCsv(people ?? [], window.location.origin)], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "fellowship-people.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  if (refused) {
    return (
      <Page title="This list is for the fellowship's reviewers" titleRef={titleRef}>
        <p className="text-sm">
          Your account can't open it. If you're helping to review, ask one of Sourceful's admins to make you a reviewer.
        </p>
        <Button asChild variant="outline" className={btnCls}>
          <Link href="/dashboard">Open your dashboard</Link>
        </Button>
      </Page>
    );
  }
  if (!people && (error || tryingAgain)) {
    return (
      <Page title="We couldn't load the list" titleRef={titleRef}>
        <p role="alert" className="text-sm min-h-10">{error?.message ?? ""}</p>
        {/* Not `disabled`, which would drop the keyboard's place. */}
        <Button
          type="button"
          variant="outline"
          aria-disabled={isFetching}
          onClick={() => {
            if (isFetching) return;
            setTryingAgain(true);
            void refetch();
          }}
          className={cn(btnCls, isFetching && "opacity-50")}
        >
          {isFetching ? "Trying…" : "Try again"}
        </Button>
      </Page>
    );
  }
  if (!people) {
    return (
      <div role="status" className="min-h-screen flex items-center justify-center p-6 font-mono text-sm">
        Loading…
      </div>
    );
  }

  const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
  return (
    <Page title="People from the fellowship call" titleRef={titleRef}>
      <p className="text-xs text-muted-foreground">
        Everyone here has an account, and joined through the Public AI Policy Fellowship page or its link, or through an
        AI agent's introduction for it. Each of them wants to be part of public AI.
      </p>
      {people.length === 0 ? (
        <p className="text-sm">Nobody yet.</p>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">
            Newest first. The days are in your own time zone{timeZone ? ` (${timeZone.replace(/_/g, " ")})` : ""}. The
            CSV has everyone, with the exact time in UTC.
          </p>
          <Button variant="outline" onClick={exportCsv} className={btnCls}>
            Export CSV
          </Button>
          <label className="block max-w-md space-y-1">
            <span className={SMALL_CAPS}>Find someone by name or email</span>
            <Input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="rounded-none font-mono text-sm"
              autoComplete="off"
            />
          </label>
          <p role="status" className={SMALL_CAPS}>
            {`${found.length} ${found.length === 1 ? "person" : "people"}`}
            {search.trim() ? ` found, of ${people.length}` : ""}
          </p>
          <ul className="space-y-3">
            {found.map((p) => (
              <PersonRow key={p.userId} person={p} />
            ))}
          </ul>
        </>
      )}
    </Page>
  );
}

const PersonRow = memo(function PersonRow({ person }: { person: FellowshipPerson }) {
  const [open, setOpen] = useState(false);
  const textId = useId();
  const texts = useMemo(() => profileTexts(person.bio, person.profileExcerpt), [person]);
  const short = useMemo(() => texts.map(folded), [texts]);
  const folds = short.some((text, i) => text !== texts[i]);

  return (
    <li className="border border-border p-3 space-y-2 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div className="min-w-0 flex flex-wrap items-baseline gap-x-2">
          <h2 className="min-w-0 font-semibold normal-case tracking-normal wrap-anywhere">
            <a href={`/node/${person.userId}`} className="underline">
              {person.name}
            </a>
          </h2>
          {person.introducedByAgent ? (
            <span className="text-xs text-muted-foreground">Introduced by an AI agent</span>
          ) : null}
        </div>
        <p className="min-w-0 text-xs text-muted-foreground wrap-anywhere">
          {person.email} · joined <time dateTime={person.joinedAt}>{joinedDay(person.joinedAt)}</time>
        </p>
      </div>
      {folds ? (
        // Above the text, so it stays in place when the text opens, and a screen reader goes on into the text.
        <button
          type="button"
          aria-expanded={open}
          aria-controls={textId}
          onClick={() => setOpen(!open)}
          className="text-xs underline focus:outline-none focus-visible:ring-2 focus-visible:ring-foreground"
        >
          {open ? "Show less" : "Show all"}
          <span className="sr-only"> of what {person.name} wrote</span>
        </button>
      ) : null}
      {texts.length ? (
        <div id={textId} className="space-y-2">
          {(open ? texts : short).map((text, i) => (
            <p
              key={i}
              className={cn(
                "whitespace-pre-wrap wrap-anywhere",
                i > 0 && "text-xs text-muted-foreground border-l-2 border-border pl-3",
              )}
            >
              {text}
            </p>
          ))}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">They have an account, but there's no profile text to show yet.</p>
      )}
    </li>
  );
});
