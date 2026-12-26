import { useEffect, useRef } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { fetchRecord } from "./record-api";

const when = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

export default function RecordTab() {
  const record = useInfiniteQuery({
    queryKey: ["admin-record"],
    queryFn: ({ pageParam }) => fetchRecord(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.older,
    // Without a connection, say so now.
    networkMode: "always",
    // Start from the newest each time the tab opens.
    gcTime: 0,
  });

  // After "Show older", the keyboard and screen reader go on from the first of the older ones.
  const firstOlder = useRef<HTMLLIElement>(null);
  const pageCount = record.data?.pages.length ?? 0;
  useEffect(() => {
    if (pageCount > 1) firstOlder.current?.focus();
  }, [pageCount]);

  if (!record.data) {
    return record.error ? (
      <p role="alert" className="text-xs text-destructive">{record.error.message}</p>
    ) : (
      <p className="text-xs text-muted-foreground uppercase tracking-widest">Loading the record…</p>
    );
  }

  const { pages } = record.data;
  return (
    <div className="border border-border p-4 space-y-4">
      <p className="text-xs text-muted-foreground max-w-2xl leading-relaxed">
        What admins and reviewers changed, and when they read people's details. Newest first. Nobody can change or
        remove an entry here.
      </p>
      {pages[0]!.entries.length === 0 ? <p className="text-sm">Nothing yet.</p> : null}
      <ul className="divide-y divide-border border-y border-border">
        {pages.flatMap((page, p) =>
          page.entries.map((entry, i) => {
            const startsLastPage = p > 0 && p === pages.length - 1 && i === 0;
            return (
              <li
                key={entry.id}
                ref={startsLastPage ? firstOlder : undefined}
                tabIndex={startsLastPage ? -1 : undefined}
                className="py-2 flex flex-col md:flex-row md:gap-6 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-foreground"
              >
                <time dateTime={entry.at} className="text-xs text-muted-foreground md:w-48 md:pt-0.5 shrink-0">
                  {when.format(new Date(entry.at))}
                </time>
                <p className="min-w-0 break-words">
                  <span className="font-bold">{entry.who ?? "Someone whose account is gone"}</span> {entry.what}.
                  {entry.failed ? " It didn't go through." : ""}
                </p>
              </li>
            );
          }),
        )}
      </ul>
      {record.hasNextPage ? (
        // Not `disabled`, which would drop the keyboard's place while the older ones load.
        <Button
          type="button"
          variant="outline"
          aria-disabled={record.isFetching}
          onClick={() => {
            if (!record.isFetching) record.fetchNextPage();
          }}
          className={cn("h-9 rounded-none text-xs uppercase tracking-wider", record.isFetching && "opacity-50")}
        >
          {record.isFetching ? "Loading…" : "Show older"}
        </Button>
      ) : pages.length > 1 ? (
        <p className="text-xs text-muted-foreground">That's the whole record.</p>
      ) : null}
      <p role="alert" className="text-xs text-destructive">{record.error?.message ?? ""}</p>
    </div>
  );
}
