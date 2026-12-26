import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { fellowshipCsv } from "@/lib/fellowship-csv";
import type { FellowshipPerson } from "@shared/fellowship-pilot";

const btnCls = "rounded-none uppercase tracking-wider text-[10px] h-7 px-2";

async function fetchPeople(): Promise<FellowshipPerson[]> {
  const r = await fetch("/api/fellowship/people", { credentials: "include", cache: "no-store" });
  const data = (await r.json().catch(() => ({}))) as { message?: string; people?: FellowshipPerson[] };
  if (!r.ok) throw new Error(data.message ?? `Error ${r.status}`);
  return data.people ?? [];
}

export default function FellowshipReviewPage() {
  const { data: people, error } = useQuery({
    queryKey: ["fellowship-people"],
    queryFn: fetchPeople,
    // Read it again on every visit.
    gcTime: 0,
  });

  const exportCsv = () => {
    const blob = new Blob([fellowshipCsv(people ?? [], window.location.origin)], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "fellowship-people.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  if (error) {
    return (
      <div className="min-h-screen p-6 max-w-2xl mx-auto font-mono space-y-4">
        <Alert variant="destructive">
          <AlertTitle>Can't open this page</AlertTitle>
          <AlertDescription>{error.message}</AlertDescription>
        </Alert>
      </div>
    );
  }
  if (!people) {
    return <div className="min-h-screen flex items-center justify-center p-6 font-mono text-sm">Loading…</div>;
  }

  return (
    <div className="min-h-screen p-6 max-w-3xl mx-auto font-mono space-y-4">
      <header className="space-y-1">
        <h1 className="text-lg uppercase tracking-widest">People from the fellowship call</h1>
        <p className="text-xs text-muted-foreground">
          Everyone here has an account, and came in through the Public AI Policy Fellowship page or
          an AI agent's introduction for it. Each of them wants to be part of public AI.
        </p>
      </header>
      <Button variant="outline" onClick={exportCsv} className={btnCls}>
        Export CSV
      </Button>
      {people.length === 0 ? <p className="text-sm text-muted-foreground">Nobody yet.</p> : null}
      <ul className="space-y-3">
        {people.map((p) => (
          <li key={p.userId} className="border border-border p-3 space-y-2 text-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <a href={`/node/${p.userId}`} className="font-semibold underline">
                  {p.name}
                </a>
                {p.introducedByAgent ? (
                  <span className="text-xs text-muted-foreground">Introduced by an AI agent</span>
                ) : null}
              </div>
              <span className="text-xs text-muted-foreground">
                {p.email} · joined {p.joinedAt.slice(0, 10)}
              </span>
            </div>
            {p.bio ? <p>{p.bio}</p> : null}
            {p.profileExcerpt ? (
              <p className="whitespace-pre-wrap text-xs text-muted-foreground border-l-2 border-border pl-3">
                {p.profileExcerpt}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
