export type MatchmakingMetricsPayload = {
  totals: {
    runs: number;
    proposeRuns: number;
    waitRuns: number;
    proposals: number;
    acceptedProposals: number;
    declinedProposals: number;
    pendingProposals: number;
    expiredProposals: number;
    /** Chose someone, but our email didn't go out, so nobody was asked. Not among the proposals. */
    unsentProposals: number;
  };
  /** From 0 to 1. Null when there is nothing to take a share of. */
  rates: {
    /** Of all runs. */
    matchRate: number | null;
    waitRate: number | null;
    /** Of the offers that are over. */
    acceptRate: number | null;
    declineRate: number | null;
    expireRate: number | null;
  };
  byModule: Array<{
    moduleId: string;
    moduleVersion: string;
    runs: number;
    proposeRuns: number;
    waitRuns: number;
    avgConfidence: number;
  }>;
  daily: Array<{
    date: string;
    runs: number;
    proposeRuns: number;
    waitRuns: number;
    accepted: number;
  }>;
  /** Whether the made-up people from `npm run db:seed` are in this database. */
  demoAvailable: boolean;
};

export type MatchmakingRunRow = {
  id: string;
  taskId: string;
  moduleId: string;
  moduleVersion: string;
  decision: "wait" | "propose";
  proposedUserId: string | null;
  confidence: number;
  reasons: string[];
  trigger: string;
  createdAt: string;
};

export async function fetchMatchmakingMetrics(): Promise<MatchmakingMetricsPayload> {
  // The days in the chart are days where the admin is, like the times on the page.
  const params = new URLSearchParams({ timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
  const r = await fetch(`/api/admin/matchmaking/metrics?${params}`, { credentials: "include" });
  const data = (await r.json().catch(() => ({}))) as {
    message?: string;
    metrics?: MatchmakingMetricsPayload;
  };
  if (!r.ok || !data.metrics) {
    throw new Error(data.message ?? `We couldn't load the numbers on matching (error ${r.status}). Please try again.`);
  }
  return data.metrics;
}

export async function fetchMatchmakingRuns(input?: {
  limit?: number;
  offset?: number;
}): Promise<{ runs: MatchmakingRunRow[]; total: number }> {
  const params = new URLSearchParams();
  if (input?.limit != null) params.set("limit", String(input.limit));
  if (input?.offset != null) params.set("offset", String(input.offset));
  const qs = params.toString();
  const r = await fetch(`/api/admin/matchmaking/runs${qs ? `?${qs}` : ""}`, {
    credentials: "include",
  });
  const data = (await r.json().catch(() => ({}))) as {
    message?: string;
    runs?: MatchmakingRunRow[];
    total?: number;
  };
  if (!r.ok || !Array.isArray(data.runs)) {
    throw new Error(data.message ?? `We couldn't load the latest runs (error ${r.status}). Please try again.`);
  }
  return { runs: data.runs, total: data.total ?? data.runs.length };
}

export type MatchmakingDemoResult = {
  decision: "wait" | "propose";
  runId: string;
  taskId: string;
  taskTitle: string;
  reasons: string[];
  candidateEmail?: string;
  urls?: {
    offerPage: string;
    acceptPage: string;
    declinePage: string;
    acceptApi: string;
    declineApi: string;
  };
  emailSkipped?: boolean;
};

export async function postMatchmakingDemo(input?: {
  taskId?: string;
  reset?: boolean;
}): Promise<MatchmakingDemoResult> {
  const r = await fetch("/api/admin/matchmaking/demo", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input ?? {}),
  });
  const data = (await r.json().catch(() => ({}))) as {
    message?: string;
    demo?: MatchmakingDemoResult;
  };
  if (!r.ok || !data.demo) {
    throw new Error(data.message ?? `The test run didn't work (error ${r.status}).`);
  }
  return data.demo;
}
