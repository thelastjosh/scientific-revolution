import { useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  FELLOWSHIP_ISSUE_AREAS,
  FELLOWSHIP_REVIEW_STATUSES,
  type FellowshipApplication,
  type FellowshipPilotMode,
  type FellowshipReviewStatus,
} from "@shared/fellowship-pilot";

const labelCls = "text-[10px] uppercase tracking-widest text-muted-foreground";
const btnCls = "rounded-none uppercase tracking-wider text-[10px] h-7 px-2";

const areaLabel = (id: string) => FELLOWSHIP_ISSUE_AREAS.find((a) => a.id === id)?.label ?? id;

function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export default function FellowshipReviewPage() {
  const [, setLocation] = useLocation();
  const [rows, setRows] = useState<FellowshipApplication[] | null>(null);
  const [mode, setMode] = useState<FellowshipPilotMode | null>(null);
  const [error, setError] = useState<{ status: number; message: string } | null>(null);
  const [statusFilter, setStatusFilter] = useState<FellowshipReviewStatus | "all">("all");
  const [areaFilter, setAreaFilter] = useState("all");
  const [openId, setOpenId] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});

  useEffect(() => {
    fetch("/api/fellowship/applications", { credentials: "include" })
      .then(async (r) => {
        const data = (await r.json().catch(() => ({}))) as {
          message?: string;
          mode?: FellowshipPilotMode;
          applications?: FellowshipApplication[];
        };
        if (!r.ok) {
          setError({ status: r.status, message: data.message ?? `Error ${r.status}` });
          return;
        }
        setMode(data.mode ?? null);
        setRows(data.applications ?? []);
      })
      .catch((e: Error) => setError({ status: 0, message: e.message }));
  }, []);

  const visible = useMemo(
    () =>
      (rows ?? []).filter(
        (r) =>
          (statusFilter === "all" || r.status === statusFilter) &&
          (areaFilter === "all" || r.issueAreaId === areaFilter),
      ),
    [rows, statusFilter, areaFilter],
  );

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: rows?.length ?? 0 };
    for (const s of FELLOWSHIP_REVIEW_STATUSES) c[s] = 0;
    for (const r of rows ?? []) c[r.status] = (c[r.status] ?? 0) + 1;
    return c;
  }, [rows]);

  const patch = async (id: string, body: { status?: FellowshipReviewStatus; reviewerNote?: string | null }) => {
    const r = await fetch(`/api/fellowship/applications/${encodeURIComponent(id)}`, {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = (await r.json().catch(() => ({}))) as {
      message?: string;
      application?: FellowshipApplication;
    };
    if (!r.ok || !data.application) {
      setError({ status: r.status, message: data.message ?? "Update failed" });
      return;
    }
    const updated = data.application;
    // Keep flags computed across all rows (the single-row response can't see duplicates).
    setRows((prev) =>
      (prev ?? []).map((x) =>
        x.id === id ? { ...x, status: updated.status, reviewerNote: updated.reviewerNote } : x,
      ),
    );
  };

  const exportCsv = () => {
    const header = ["status", "name", "email", "issue_area", "based", "primer", "words", "events", "flags", "draws_them", "hopes", "link", "note", "submitted"];
    const lines = visible.map((r) =>
      [
        r.status,
        r.name,
        r.email,
        areaLabel(r.issueAreaId),
        r.presence,
        `${r.primerScore}/${r.primerTotal}`,
        r.wordCount,
        r.eventsOptIn ? "yes" : "",
        r.flags.join("; "),
        r.reflection,
        r.hopes,
        r.link,
        r.reviewerNote,
        r.createdAt,
      ]
        .map(csvCell)
        .join(","),
    );
    const blob = new Blob([[header.join(","), ...lines].join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "fellowship-applications.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  if (error && !rows) {
    return (
      <div className="min-h-screen p-6 max-w-2xl mx-auto font-mono space-y-4">
        <Alert variant={error.status === 401 ? "default" : "destructive"}>
          <AlertTitle>{error.status === 401 ? "Sign in to review" : "Can't open the review page"}</AlertTitle>
          <AlertDescription>{error.message}</AlertDescription>
        </Alert>
        {error.status === 401 ? (
          <Button onClick={() => setLocation("/login")} className="rounded-none uppercase tracking-wider text-xs">
            Sign in
          </Button>
        ) : null}
      </div>
    );
  }
  if (!rows) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 font-mono text-sm">Loading…</div>
    );
  }

  return (
    <div className="min-h-screen p-6 max-w-4xl mx-auto font-mono space-y-4">
      <header className="space-y-1">
        <h1 className="text-lg uppercase tracking-widest">Fellowship applications</h1>
        <p className="text-xs text-muted-foreground">
          Each of these is a person who wants to be part of public AI. Flags help you sort, and
          nothing is rejected automatically.
          {mode === "memory" ? " Preview: these rows live in memory, include made-up examples, and reset on restart." : ""}
        </p>
      </header>

      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error.message}</AlertDescription>
        </Alert>
      ) : null}

      <div className="flex flex-wrap gap-2 items-center text-xs">
        {(["all", ...FELLOWSHIP_REVIEW_STATUSES] as const).map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setStatusFilter(s)}
            className={`border px-2 py-1 uppercase tracking-widest ${statusFilter === s ? "border-foreground" : "border-border text-muted-foreground"}`}
          >
            {s} ({counts[s] ?? 0})
          </button>
        ))}
        <select
          value={areaFilter}
          onChange={(e) => setAreaFilter(e.target.value)}
          className="border border-border bg-background px-2 py-1"
        >
          <option value="all">All issue areas</option>
          {FELLOWSHIP_ISSUE_AREAS.map((a) => (
            <option key={a.id} value={a.id}>
              {a.label}
            </option>
          ))}
        </select>
        <Button variant="outline" onClick={exportCsv} className={btnCls}>
          Export CSV
        </Button>
      </div>

      {visible.length === 0 ? <p className="text-sm text-muted-foreground">Nothing here yet.</p> : null}

      <ul className="space-y-3">
        {visible.map((r) => {
          const open = openId === r.id;
          return (
            <li key={r.id} className="border border-border p-3 space-y-2">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <button type="button" className="text-left" onClick={() => setOpenId(open ? null : r.id)}>
                  <span className="font-semibold text-sm">{r.name}</span>{" "}
                  <span className="text-xs text-muted-foreground">
                    {areaLabel(r.issueAreaId)} · primer {r.primerScore}/{r.primerTotal} · {r.wordCount} words
                  </span>
                </button>
                <span className={labelCls}>{r.status}</span>
              </div>
              {r.flags.length > 0 ? (
                <div className="flex flex-wrap gap-1">
                  {r.flags.map((f) => (
                    <span key={f} className="text-[10px] uppercase tracking-widest border border-amber-500 text-amber-700 px-1">
                      {f}
                    </span>
                  ))}
                </div>
              ) : null}
              {open ? (
                <div className="space-y-2 text-sm">
                  <p className="text-xs text-muted-foreground">
                    {r.email} · submitted {r.createdAt.slice(0, 16).replace("T", " ")} UTC
                    {r.eventsOptIn ? " · wants DC event news" : ""}
                    {r.demo ? " · made-up example" : ""}
                  </p>
                  <p className={labelCls}>What draws them</p>
                  <div className="whitespace-pre-wrap border-l-2 border-border pl-3">{r.reflection}</div>
                  <p className={labelCls}>What they hope for</p>
                  <div className="whitespace-pre-wrap border-l-2 border-border pl-3">{r.hopes}</div>
                  {r.link ? (
                    <p className="text-xs">
                      Link:{" "}
                      <a href={r.link} target="_blank" rel="noreferrer noopener" className="underline break-all">
                        {r.link}
                      </a>
                    </p>
                  ) : null}
                  <Textarea
                    rows={2}
                    className="rounded-none text-xs"
                    placeholder="Private note for reviewers"
                    value={notes[r.id] ?? r.reviewerNote ?? ""}
                    onChange={(e) => setNotes((n) => ({ ...n, [r.id]: e.target.value }))}
                  />
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="outline"
                      className={btnCls}
                      disabled={notes[r.id] === undefined}
                      onClick={() => void patch(r.id, { reviewerNote: notes[r.id] || null })}
                    >
                      Save note
                    </Button>
                    {FELLOWSHIP_REVIEW_STATUSES.map((s) => (
                      <Button
                        key={s}
                        variant={r.status === s ? "default" : "outline"}
                        className={btnCls}
                        onClick={() =>
                          void patch(r.id, {
                            status: s,
                            ...(notes[r.id] !== undefined ? { reviewerNote: notes[r.id] || null } : {}),
                          })
                        }
                      >
                        {s}
                      </Button>
                    ))}
                  </div>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
