import { useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { useAuth } from "@/features/auth/auth-context";
import { returnHere } from "@/features/auth/return-to";
import { csvCell } from "@/lib/csv";
import type { FellowshipPerson } from "@shared/fellowship-pilot";

const btnCls = "rounded-none uppercase tracking-wider text-[10px] h-7 px-2";

export default function FellowshipReviewPage() {
  const [, setLocation] = useLocation();
  const { refresh } = useAuth();
  const [people, setPeople] = useState<FellowshipPerson[] | null>(null);
  const [error, setError] = useState<{ status: number; message: string } | null>(null);

  useEffect(() => {
    fetch("/api/fellowship/people", { credentials: "include" })
      .then(async (r) => {
        const data = (await r.json().catch(() => ({}))) as {
          message?: string;
          people?: FellowshipPerson[];
        };
        if (!r.ok) {
          setError({ status: r.status, message: data.message ?? `Error ${r.status}` });
          return;
        }
        setPeople(data.people ?? []);
      })
      .catch((e: Error) => setError({ status: 0, message: e.message }));
  }, []);

  const [signingIn, setSigningIn] = useState(false);
  const open = useRef(false);
  useEffect(() => {
    open.current = true;
    return () => void (open.current = false);
  }, []);

  const signIn = async () => {
    const state = returnHere();
    setSigningIn(true);
    // If their session ended while this tab was open, we still think they're signed in, and the
    // sign-in page would send them straight back here. So ask again first.
    await refresh();
    // They may have gone elsewhere while we asked.
    if (open.current) setLocation("/login", { state });
  };

  const exportCsv = () => {
    const header = ["name", "email", "joined", "bio", "profile_url"];
    const lines = (people ?? []).map((p) =>
      [p.name, p.email, p.joinedAt, p.bio, `${window.location.origin}/node/${p.userId}`]
        .map(csvCell)
        .join(","),
    );
    const blob = new Blob([[header.join(","), ...lines].join("\n")], { type: "text/csv" });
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
        <Alert variant={error.status === 401 ? "default" : "destructive"}>
          <AlertTitle>{error.status === 401 ? "Sign in to see this page" : "Can't open this page"}</AlertTitle>
          <AlertDescription>{error.message}</AlertDescription>
        </Alert>
        {error.status === 401 ? (
          <Button
            onClick={() => void signIn()}
            disabled={signingIn}
            className="rounded-none uppercase tracking-wider text-xs"
          >
            Sign in
          </Button>
        ) : null}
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
          Everyone here started a Sourceful interview from the Public AI Policy Fellowship page and
          created a profile. Each of them wants to be part of public AI.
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
              <a href={`/node/${p.userId}`} className="font-semibold underline">
                {p.name}
              </a>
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
