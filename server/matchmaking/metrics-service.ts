import { and, desc, eq, sql, type SQL } from "drizzle-orm";
import { matchmakingProposals, matchmakingRuns, networkTasks, users } from "@shared/schema";
import { getDb } from "../db";
import { offerStatus } from "./runner";

export type MatchmakingMetrics = {
  totals: {
    runs: number;
    proposeRuns: number;
    waitRuns: number;
    /** Offers that went out, or may have. */
    proposals: number;
    acceptedProposals: number;
    declinedProposals: number;
    pendingProposals: number;
    expiredProposals: number;
    /** Runs that chose someone we then couldn't email. Nobody was asked, so they aren't among the proposals. */
    unsentProposals: number;
  };
  /** Whole hundredths that add up to 1. Null when there is nothing to take a share of. */
  rates: {
    /** Of all runs. */
    matchRate: number | null;
    waitRate: number | null;
    /** Of the offers that are over. Those still waiting for an answer don't count yet. */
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
  /** By calendar day in the time zone that was asked for. */
  daily: Array<{
    date: string;
    runs: number;
    proposeRuns: number;
    waitRuns: number;
    accepted: number;
  }>;
};

/** The made-up people and task from `npm run db:seed`, which the test on the admin page needs. */
export const DEMO_OWNER_EMAIL = "demo@scientific-revolution.test";
export const DEMO_TASK_ID = "T-500103";

/**
 * Shares in whole hundredths that add up to exactly 1: each is rounded down, and what's left goes to those that
 * lost the most. Null when there is nothing to share, because 0% would say that something happened.
 */
export function wholeShares(counts: number[]): number[] | null {
  const total = counts.reduce((sum, n) => sum + n, 0);
  if (total === 0) return null;
  const shares = counts.map((n) => Math.floor((n * 100) / total));
  const left = 100 - shares.reduce((sum, n) => sum + n, 0);
  const lost = (i: number) => (counts[i]! * 100) % total;
  const mostLost = counts.map((_, i) => i).sort((a, b) => lost(b) - lost(a));
  for (const i of mostLost.slice(0, left)) shares[i]!++;
  return shares.map((n) => n / 100);
}

/** Runs with their offers, all read at one moment, so that an offer never shows up without its run. */
export async function loadRunsWithOffers(only?: SQL) {
  const db = getDb();
  if (!db) return [];
  return db
    .select({
      run: {
        id: matchmakingRuns.id,
        moduleId: matchmakingRuns.moduleId,
        moduleVersion: matchmakingRuns.moduleVersion,
        decision: matchmakingRuns.decision,
        proposedUserId: matchmakingRuns.proposedUserId,
        confidence: matchmakingRuns.confidence,
        createdAt: matchmakingRuns.createdAt,
      },
      offer: {
        id: matchmakingProposals.id,
        status: matchmakingProposals.status,
        expiresAt: matchmakingProposals.expiresAt,
        respondedAt: matchmakingProposals.respondedAt,
      },
    })
    .from(matchmakingRuns)
    .leftJoin(matchmakingProposals, eq(matchmakingProposals.runId, matchmakingRuns.id))
    .where(only)
    .orderBy(desc(matchmakingRuns.createdAt));
}

export type RunWithOffer = Awaited<ReturnType<typeof loadRunsWithOffers>>[number];

/** Dates such as 2026-12-26. A time zone we don't know counts as UTC. */
function dayIn(timeZone: string | undefined): (at: Date) => string {
  const options = { year: "numeric", month: "2-digit", day: "2-digit" } as const;
  let format: Intl.DateTimeFormat;
  try {
    format = new Intl.DateTimeFormat("en-CA", { ...options, timeZone: timeZone || "UTC" });
  } catch {
    format = new Intl.DateTimeFormat("en-CA", { ...options, timeZone: "UTC" });
  }
  return (at) => {
    const part = Object.fromEntries(format.formatToParts(at).map((p) => [p.type, p.value]));
    return `${part.year}-${part.month}-${part.day}`;
  };
}

/**
 * Each offer counts once, by its own answer. A yes stays a yes when that person no longer has the task, because
 * these numbers are about what people answer, not about who has what.
 */
export function countMatchmaking(rows: RunWithOffer[], timeZone?: string): MatchmakingMetrics {
  const runs = Array.from(new Map(rows.map(({ run }) => [run.id, run])).values());
  const offers = rows.flatMap(({ offer }) => (offer ? [offer] : []));
  const statuses = offers.map(offerStatus);
  const having = (status: (typeof statuses)[number]) => statuses.filter((s) => s === status).length;
  const totals = {
    runs: runs.length,
    proposeRuns: runs.filter((r) => r.decision === "propose").length,
    waitRuns: runs.filter((r) => r.decision === "wait").length,
    proposals: offers.length,
    acceptedProposals: having("accepted"),
    declinedProposals: having("declined"),
    pendingProposals: having("pending"),
    expiredProposals: having("expired"),
    // An offer that never went out is removed and its run stays (`takeBack` in runner.ts). When someone's account
    // is deleted the offer goes too, but then the run no longer says who it was.
    unsentProposals: rows.filter(({ run, offer }) => run.decision === "propose" && run.proposedUserId && !offer).length,
  };

  const [matchRate = null, waitRate = null] = wholeShares([totals.proposeRuns, totals.waitRuns]) ?? [];
  const [acceptRate = null, declineRate = null, expireRate = null] =
    wholeShares([totals.acceptedProposals, totals.declinedProposals, totals.expiredProposals]) ?? [];
  const rates = { matchRate, waitRate, acceptRate, declineRate, expireRate };

  const moduleMap = new Map<
    string,
    { moduleId: string; moduleVersion: string; runs: number; proposeRuns: number; waitRuns: number; confidenceSum: number }
  >();
  for (const r of runs) {
    const key = `${r.moduleId}::${r.moduleVersion}`;
    const entry = moduleMap.get(key) ?? {
      moduleId: r.moduleId,
      moduleVersion: r.moduleVersion,
      runs: 0,
      proposeRuns: 0,
      waitRuns: 0,
      confidenceSum: 0,
    };
    entry.runs++;
    if (r.decision === "propose") entry.proposeRuns++;
    else entry.waitRuns++;
    entry.confidenceSum += r.confidence / 1000;
    moduleMap.set(key, entry);
  }

  const byModule = Array.from(moduleMap.values()).map((m) => ({
    moduleId: m.moduleId,
    moduleVersion: m.moduleVersion,
    runs: m.runs,
    proposeRuns: m.proposeRuns,
    waitRuns: m.waitRuns,
    avgConfidence: m.confidenceSum / m.runs,
  }));

  const day = dayIn(timeZone);
  const dailyMap = new Map<string, MatchmakingMetrics["daily"][number]>();
  const onDay = (at: Date) => {
    const date = day(at);
    const entry = dailyMap.get(date) ?? { date, runs: 0, proposeRuns: 0, waitRuns: 0, accepted: 0 };
    dailyMap.set(date, entry);
    return entry;
  };
  for (const r of runs) {
    const entry = onDay(r.createdAt);
    entry.runs++;
    if (r.decision === "propose") entry.proposeRuns++;
    else entry.waitRuns++;
  }
  for (const o of offers) {
    if (o.status === "accepted" && o.respondedAt) onDay(o.respondedAt).accepted++;
  }
  const daily = Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date));

  return { totals, rates, byModule, daily };
}

async function demoPeopleExist(): Promise<boolean> {
  const db = getDb();
  if (!db) return false;
  const rows = await db
    .select({ id: networkTasks.id })
    .from(networkTasks)
    .innerJoin(users, eq(users.id, networkTasks.ownerUserId))
    .where(and(eq(networkTasks.id, DEMO_TASK_ID), eq(users.email, DEMO_OWNER_EMAIL)))
    .limit(1);
  return rows.length > 0;
}

export async function getMatchmakingMetrics(
  input: { timeZone?: string } = {},
): Promise<MatchmakingMetrics & { demoAvailable: boolean }> {
  const [rows, demoAvailable] = await Promise.all([loadRunsWithOffers(), demoPeopleExist()]);
  return { ...countMatchmaking(rows, input.timeZone), demoAvailable };
}

export async function listMatchmakingRuns(input: { limit?: number; offset?: number }) {
  const db = getDb();
  if (!db) return { runs: [], total: 0 };

  const limit = Math.min(input.limit ?? 50, 200);
  const offset = input.offset ?? 0;

  const [rows, countRows] = await Promise.all([
    db
      .select()
      .from(matchmakingRuns)
      .orderBy(desc(matchmakingRuns.createdAt))
      .limit(limit)
      .offset(offset),
    db.select({ count: sql<number>`count(*)::int` }).from(matchmakingRuns),
  ]);

  return {
    runs: rows.map((r) => ({
      id: r.id,
      taskId: r.taskId,
      moduleId: r.moduleId,
      moduleVersion: r.moduleVersion,
      decision: r.decision,
      proposedUserId: r.proposedUserId ?? null,
      confidence: r.confidence / 1000,
      reasons: r.reasons ?? [],
      trigger: r.trigger,
      createdAt: r.createdAt.toISOString(),
    })),
    total: countRows[0]?.count ?? 0,
  };
}
