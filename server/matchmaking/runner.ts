import { randomBytes } from "crypto";
import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import type {
  MatchmakingInput,
  MatchmakingOutput,
  MatchmakingProposalSummary,
  MatchmakingTrigger,
  TaskMatchmakingStatus,
} from "@shared/matchmaking";
import type { MatchmakingProposal, NetworkTask } from "@shared/schema";
import {
  matchmakingProposals,
  matchmakingRuns,
  networkTasks,
  organizationMembers,
  organizations,
  users,
} from "@shared/schema";
import { getDb } from "../db";
import { logFailure } from "../errors";
import { getActiveMatchmaker } from "./registry";
import { reasonsForCandidate } from "./why-you";
import {
  sendTaskMatchOfferEmail,
  matchOfferUrls,
  shouldSkipMatchOfferEmail,
} from "../email/task-match-offer-email";
import { sendTaskHandoffEmailIfNeeded } from "../email/task-handoff-email";
import { MATCH_RELEASED } from "../task-organization";

const PROPOSAL_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const RERUN_ON_DECLINE = process.env.MATCHMAKER_RERUN_ON_DECLINE !== "false";

function confidenceToStored(confidence: number): number {
  return Math.round(Math.max(0, Math.min(1, confidence)) * 1000);
}

function excerpt(text: string | null | undefined, maxLen = 500): string | null {
  if (!text) return null;
  const t = text.trim();
  if (t.length <= maxLen) return t;
  return `${t.slice(0, maxLen)}…`;
}

/**
 * Where an offer stands now. One that ran out unanswered is still saved as pending,
 * so use this rather than the saved status.
 */
export function offerStatus(
  offer: Pick<MatchmakingProposal, "status" | "expiresAt">,
): MatchmakingProposal["status"] {
  return offer.status === "pending" && offer.expiresAt.getTime() < Date.now() ? "expired" : offer.status;
}

function proposalToSummary(row: typeof matchmakingProposals.$inferSelect): MatchmakingProposalSummary {
  return {
    id: row.id,
    taskId: row.taskId,
    runId: row.runId,
    candidateUserId: row.candidateUserId,
    status: offerStatus(row),
    expiresAt: row.expiresAt.toISOString(),
    respondedAt: row.respondedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

async function loadCandidates(): Promise<MatchmakingInput["candidates"]> {
  const db = getDb();
  if (!db) return [];

  const userRows = await db.select().from(users);
  const memberRows = await db.select().from(organizationMembers);

  const orgsByUser = new Map<string, string[]>();
  for (const m of memberRows) {
    const list = orgsByUser.get(m.userId) ?? [];
    list.push(m.organizationId);
    orgsByUser.set(m.userId, list);
  }

  return userRows.map((u) => ({
    userId: u.id,
    email: u.email,
    firstName: u.firstName,
    lastName: u.lastName,
    bio: u.bio ?? null,
    skillMarkdown: u.skillMarkdown ?? null,
    organizationIds: orgsByUser.get(u.id) ?? [],
  }));
}

/** People who said no, and people who said yes and have been let go since. */
async function loadExcludedUserIds(task: NetworkTask): Promise<string[]> {
  const db = getDb();
  if (!db) return [];

  const rows = await db
    .select({ candidateUserId: matchmakingProposals.candidateUserId })
    .from(matchmakingProposals)
    .where(
      and(
        eq(matchmakingProposals.taskId, task.id),
        inArray(matchmakingProposals.status, ["declined"]),
      ),
    );
  const letGo = task.history.filter((h) => h?.kind === MATCH_RELEASED).map((h) => String(h.candidateUserId));
  return [...rows.map((r) => r.candidateUserId), ...letGo];
}

/** The offer someone can still answer, if there is one. */
async function getPendingProposal(taskId: string) {
  const db = getDb();
  if (!db) return null;

  const rows = await db
    .select()
    .from(matchmakingProposals)
    .where(
      and(
        eq(matchmakingProposals.taskId, taskId),
        eq(matchmakingProposals.status, "pending"),
        gte(matchmakingProposals.expiresAt, new Date()),
      ),
    )
    .orderBy(desc(matchmakingProposals.createdAt))
    .limit(1);
  return rows[0] ?? null;
}

async function buildInput(
  task: NetworkTask,
  trigger: MatchmakingTrigger,
): Promise<MatchmakingInput> {
  const module = getActiveMatchmaker();
  const candidates = await loadCandidates();
  const excludedUserIds = await loadExcludedUserIds(task);

  let organizationDisplayName: string | null = null;
  if (task.organizationId) {
    const db = getDb();
    if (db) {
      const orgRows = await db
        .select()
        .from(organizations)
        .where(eq(organizations.id, task.organizationId))
        .limit(1);
      organizationDisplayName = orgRows[0]?.name ?? null;
    }
  }

  return {
    moduleId: module.id,
    task: {
      id: task.id,
      title: task.title,
      description: task.description,
      organizationId: task.organizationId ?? null,
      ownerUserId: task.ownerUserId,
      rawSourceDocExcerpt: excerpt(task.rawSourceDoc),
    },
    candidates,
    excludedUserIds,
    context: {
      submittedAt: new Date().toISOString(),
      organizationDisplayName,
    },
  };
}

async function persistRun(
  task: NetworkTask,
  input: MatchmakingInput,
  output: MatchmakingOutput,
  trigger: MatchmakingTrigger,
): Promise<string> {
  const db = getDb();
  if (!db) throw new Error("Database is not configured");

  const rows = await db
    .insert(matchmakingRuns)
    .values({
      taskId: task.id,
      moduleId: output.moduleId,
      moduleVersion: output.moduleVersion,
      decision: output.decision,
      proposedUserId: output.proposedUserId ?? null,
      confidence: confidenceToStored(output.confidence),
      reasons: output.reasons,
      scores: output.scores ?? null,
      inputSnapshot: {
        taskId: task.id,
        taskTitle: task.title,
        organizationId: task.organizationId,
        candidateCount: input.candidates.length,
        excludedCount: input.excludedUserIds.length,
        moduleId: input.moduleId,
      },
      trigger,
    })
    .returning({ id: matchmakingRuns.id });

  return rows[0]!.id;
}

function generateProposalToken(): string {
  return randomBytes(32).toString("hex");
}

async function createProposal(input: {
  taskId: string;
  runId: string;
  candidateUserId: string;
}): Promise<typeof matchmakingProposals.$inferSelect> {
  const db = getDb();
  if (!db) throw new Error("Database is not configured");

  const expiresAt = new Date(Date.now() + PROPOSAL_TTL_MS);
  const rows = await db
    .insert(matchmakingProposals)
    .values({
      taskId: input.taskId,
      runId: input.runId,
      candidateUserId: input.candidateUserId,
      token: generateProposalToken(),
      expiresAt,
    })
    .returning();
  return rows[0]!;
}

/** For the task's owner. Admins read runs from metrics-service.ts. */
export async function getTaskMatchmakingStatus(taskId: string): Promise<TaskMatchmakingStatus> {
  const db = getDb();
  if (!db) {
    return { latestRun: null, pendingProposal: null, waitingForMatch: false, lastOffer: null };
  }

  const [runRows, pending, offerRows] = await Promise.all([
    db
      .select()
      .from(matchmakingRuns)
      .where(eq(matchmakingRuns.taskId, taskId))
      .orderBy(desc(matchmakingRuns.createdAt))
      .limit(1),
    getPendingProposal(taskId),
    db
      .select({
        status: matchmakingProposals.status,
        expiresAt: matchmakingProposals.expiresAt,
        candidateUserId: matchmakingProposals.candidateUserId,
        assigneeUserId: networkTasks.assigneeUserId,
      })
      .from(matchmakingProposals)
      .innerJoin(networkTasks, eq(networkTasks.id, matchmakingProposals.taskId))
      .where(eq(matchmakingProposals.taskId, taskId))
      .orderBy(desc(matchmakingProposals.createdAt))
      .limit(1),
  ]);

  const run = runRows[0];
  const latestRun = run
    ? { id: run.id, decision: run.decision, reasons: run.decision === "wait" ? (run.reasons ?? []).slice(0, 1) : [] }
    : null;
  const pendingProposal = pending ? { expiresAt: pending.expiresAt.toISOString() } : null;
  const waitingForMatch =
    latestRun?.decision === "wait" && !pendingProposal;

  const newest = offerRows[0] ? offerStatus(offerRows[0]) : null;
  // A yes from someone who has been let go since isn't news.
  const over = newest === "accepted" && offerRows[0]!.candidateUserId !== offerRows[0]!.assigneeUserId;
  const lastOffer = pendingProposal || newest === "pending" || over ? null : newest;

  return { latestRun, pendingProposal, waitingForMatch, lastOffer };
}

export async function runMatchmakingForTask(input: {
  task: NetworkTask;
  trigger: MatchmakingTrigger;
}): Promise<{
  output: MatchmakingOutput;
  runId: string;
  proposal: MatchmakingProposalSummary | null;
}> {
  const matchInput = await buildInput(input.task, input.trigger);
  const module = getActiveMatchmaker();
  const output = module.run(matchInput);
  const runId = await persistRun(input.task, matchInput, output, input.trigger);

  if (output.decision !== "propose" || !output.proposedUserId) {
    return { output, runId, proposal: null };
  }

  const proposalRow = await createProposal({
    taskId: input.task.id,
    runId,
    candidateUserId: output.proposedUserId,
  });

  const db = getDb();
  if (db) {
    const candidateRows = await db
      .select()
      .from(users)
      .where(eq(users.id, output.proposedUserId))
      .limit(1);
    const candidate = candidateRows[0];
    if (candidate) {
      await sendTaskMatchOfferEmail({
        task: input.task,
        proposal: proposalRow,
        candidate,
        reasons: output.reasons,
        organizationDisplayName: matchInput.context.organizationDisplayName ?? null,
      });
    }
  }

  return {
    output,
    runId,
    proposal: proposalToSummary(proposalRow),
  };
}

export async function submitTaskForMatching(input: {
  taskId: string;
  ownerUserId: string;
}): Promise<
  | { ok: true; decision: "wait"; runId: string; status: TaskMatchmakingStatus }
  | { ok: true; decision: "propose"; runId: string; status: TaskMatchmakingStatus }
  | { ok: false; status: number; message: string }
> {
  const db = getDb();
  if (!db) return { ok: false, status: 503, message: "Database is not configured" };

  const taskRows = await db
    .select()
    .from(networkTasks)
    .where(
      and(eq(networkTasks.id, input.taskId), eq(networkTasks.ownerUserId, input.ownerUserId)),
    )
    .limit(1);
  const task = taskRows[0];
  if (!task) return { ok: false, status: 404, message: "Task not found" };
  if (task.status !== "draft") {
    return { ok: false, status: 400, message: "Only draft tasks can be submitted for matching" };
  }

  const pending = await getPendingProposal(task.id);
  if (pending) {
    return { ok: false, status: 409, message: "A match proposal is already pending for this task" };
  }

  // Asking for a new match is what lets a volunteer go. Going back to draft alone, for a small edit, doesn't.
  const free = task.assigneeUserId ? await letVolunteerGo(task.id) : task;
  if (!free) {
    return { ok: false, status: 409, message: "This task changed just now. Please reload the page and try again." };
  }

  const { output, runId } = await runMatchmakingForTask({ task: free, trigger: "submit" });
  const status = await getTaskMatchmakingStatus(task.id);

  if (output.decision === "propose") {
    return { ok: true, decision: "propose", runId, status };
  }
  return { ok: true, decision: "wait", runId, status };
}

type Db = NonNullable<ReturnType<typeof getDb>>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Refusal = { ok: false; status: number; message: string };

/**
 * An offer that's still open, and its task. Both are held until the transaction ends, so answers
 * that arrive together are taken one at a time. Always the task first, or two answers could wait on each other.
 */
async function holdOpenOffer(tx: Tx, token: string) {
  const [found] = await tx
    .select({ taskId: matchmakingProposals.taskId })
    .from(matchmakingProposals)
    .where(eq(matchmakingProposals.token, token));
  const [task] = found
    ? await tx.select().from(networkTasks).where(eq(networkTasks.id, found.taskId)).for("update")
    : [];
  const [proposal] = await tx
    .select()
    .from(matchmakingProposals)
    .where(eq(matchmakingProposals.token, token))
    .for("update");
  if (!task || !proposal) return { ok: false, status: 404, message: "Offer not found" } satisfies Refusal;
  const status = offerStatus(proposal);
  if (status === "expired") {
    return {
      ok: false,
      status: 410,
      message: "This offer ran out before your answer came in, so nothing has changed. Thank you for thinking about it.",
    } satisfies Refusal;
  }
  if (status !== "pending") {
    return { ok: false, status: 400, message: `Offer already ${status}` } satisfies Refusal;
  }
  return { ok: true as const, task, proposal };
}

/** Notes that whoever has the task no longer does. The history keeps their yes. */
function released(task: NetworkTask) {
  return { kind: MATCH_RELEASED, at: new Date().toISOString(), candidateUserId: task.assigneeUserId };
}

/** Frees a draft from the volunteer who has it. Undefined when it was opened or taken on in the meantime. */
async function letVolunteerGo(taskId: string): Promise<NetworkTask | undefined> {
  return getDb()!.transaction(async (tx) => {
    const [task] = await tx.select().from(networkTasks).where(eq(networkTasks.id, taskId)).for("update");
    if (task?.status !== "draft") return undefined;
    if (!task.assigneeUserId) return task;
    const [updated] = await tx
      .update(networkTasks)
      .set({ assigneeUserId: null, history: [...task.history, released(task)], updatedAt: new Date() })
      .where(eq(networkTasks.id, taskId))
      .returning();
    return updated;
  });
}

/**
 * Whether this offer may pass on a task that someone already has. Only when it went out after their yes: then
 * the owner had asked for a new match, at a time when that didn't let anyone go yet. An older offer that is
 * still open can't take the task from them.
 */
function replacesVolunteer(task: NetworkTask, proposal: MatchmakingProposal): boolean {
  const yes = task.history.findLast((h) => h?.kind === "match_accepted" && h.candidateUserId === task.assigneeUserId);
  return !!yes && proposal.createdAt.getTime() > Date.parse(String(yes.at));
}

function withAnswer(task: NetworkTask, kind: "match_accepted" | "match_declined", proposal: MatchmakingProposal) {
  const passedOn = kind === "match_accepted" && task.assigneeUserId && task.assigneeUserId !== proposal.candidateUserId;
  return [
    ...(task.history ?? []),
    ...(passedOn ? [released(task)] : []),
    {
      kind,
      at: new Date().toISOString(),
      candidateUserId: proposal.candidateUserId,
      proposalId: proposal.id,
    },
  ];
}

export async function acceptMatchProposal(input: {
  token: string;
}): Promise<{ ok: true; taskId: string } | Refusal> {
  const db = getDb();
  if (!db) return { ok: false, status: 503, message: "Database is not configured" };

  const result = await db.transaction(async (tx) => {
    const held = await holdOpenOffer(tx, input.token);
    if (!held.ok) return held;
    const { task, proposal } = held;
    if (task.status !== "draft" || (task.assigneeUserId && !replacesVolunteer(task, proposal))) {
      return {
        ok: false,
        status: 409,
        message: "This task has already found someone or moved on. Thank you for being willing to help.",
      } satisfies Refusal;
    }

    const [updated] = await tx
      .update(networkTasks)
      .set({
        assigneeUserId: proposal.candidateUserId,
        status: "open",
        history: withAnswer(task, "match_accepted", proposal),
        updatedAt: new Date(),
      })
      .where(eq(networkTasks.id, task.id))
      .returning();
    await tx
      .update(matchmakingProposals)
      .set({ status: "accepted", respondedAt: new Date(), responseSource: "link" })
      .where(eq(matchmakingProposals.id, proposal.id));
    return { ok: true as const, task: updated!, previousStatus: task.status };
  });
  if (!result.ok) return result;

  try {
    await sendTaskHandoffEmailIfNeeded(result);
  } catch (e) {
    logFailure("match-accept-handoff", e);
  }

  return { ok: true, taskId: result.task.id };
}

export async function declineMatchProposal(input: {
  token: string;
}): Promise<{ ok: true; taskId: string; rerun: TaskMatchmakingStatus | null } | Refusal> {
  const db = getDb();
  if (!db) return { ok: false, status: 503, message: "Database is not configured" };

  const held = await db.transaction(async (tx) => {
    const held = await holdOpenOffer(tx, input.token);
    if (!held.ok) return held;
    const { task, proposal } = held;
    await tx
      .update(matchmakingProposals)
      .set({ status: "declined", respondedAt: new Date(), responseSource: "link" })
      .where(eq(matchmakingProposals.id, proposal.id));
    await tx
      .update(networkTasks)
      .set({ history: withAnswer(task, "match_declined", proposal), updatedAt: new Date() })
      .where(eq(networkTasks.id, task.id));
    return held;
  });
  if (!held.ok) return held;

  const { task } = held;
  let rerun: TaskMatchmakingStatus | null = null;
  if (RERUN_ON_DECLINE && task.status === "draft") {
    const free = task.assigneeUserId && replacesVolunteer(task, held.proposal) ? await letVolunteerGo(task.id) : task;
    // Someone who has the task keeps it when an older offer is turned down, so there is nobody to look for.
    if (free && !free.assigneeUserId) await runMatchmakingForTask({ task: free, trigger: "rerun" });
    rerun = await getTaskMatchmakingStatus(task.id);
  }

  return { ok: true, taskId: task.id, rerun };
}

export async function getProposalByToken(token: string) {
  const db = getDb();
  if (!db) return null;

  const proposalRows = await db
    .select()
    .from(matchmakingProposals)
    .where(eq(matchmakingProposals.token, token))
    .limit(1);
  const proposal = proposalRows[0];
  if (!proposal) return null;

  const [taskRows, candidateRows, runRows] = await Promise.all([
    db.select().from(networkTasks).where(eq(networkTasks.id, proposal.taskId)).limit(1),
    db.select().from(users).where(eq(users.id, proposal.candidateUserId)).limit(1),
    db.select().from(matchmakingRuns).where(eq(matchmakingRuns.id, proposal.runId)).limit(1),
  ]);

  const task = taskRows[0];
  const candidate = candidateRows[0];
  const run = runRows[0];
  if (!task || !candidate) return null;

  const summary = proposalToSummary(proposal);
  const letGo = summary.status === "accepted" && task.assigneeUserId !== proposal.candidateUserId;
  return {
    proposal: { ...summary, status: letGo ? ("released" as const) : summary.status },
    task: {
      id: task.id,
      title: task.title,
      description: task.description,
      organizationId: task.organizationId ?? null,
    },
    candidate: {
      firstName: candidate.firstName,
      lastName: candidate.lastName,
    },
    reasons: reasonsForCandidate(run?.reasons ?? []),
  };
}

/** Dev/demo: clear pending proposals and return task to draft for re-testing. */
export async function resetTaskMatchmakingForDemo(taskId: string): Promise<void> {
  const db = getDb();
  if (!db) throw new Error("Database is not configured");

  await db
    .update(matchmakingProposals)
    .set({ status: "expired", respondedAt: new Date() })
    .where(
      and(eq(matchmakingProposals.taskId, taskId), eq(matchmakingProposals.status, "pending")),
    );

  const entry = { kind: "matchmaking_demo_reset", at: new Date().toISOString() };
  await db
    .update(networkTasks)
    .set({
      status: "draft",
      assigneeUserId: null,
      updatedAt: new Date(),
      history: sql`${networkTasks.history} || ${JSON.stringify([entry])}::jsonb`,
    })
    .where(eq(networkTasks.id, taskId));
}

export async function getPendingProposalDetails(taskId: string) {
  const db = getDb();
  if (!db) return null;

  const proposal = await getPendingProposal(taskId);
  if (!proposal) return null;

  const candidateRows = await db
    .select()
    .from(users)
    .where(eq(users.id, proposal.candidateUserId))
    .limit(1);
  const candidate = candidateRows[0];
  if (!candidate) return null;

  return {
    proposal: proposalToSummary(proposal),
    token: proposal.token,
    candidate: {
      email: candidate.email,
      firstName: candidate.firstName,
      lastName: candidate.lastName,
    },
    urls: matchOfferUrls(proposal.token),
  };
}

export async function runMatchmakingDemo(input: {
  taskId: string;
  ownerUserId: string;
  reset?: boolean;
}): Promise<
  | {
      ok: true;
      decision: "wait" | "propose";
      runId: string;
      taskId: string;
      taskTitle: string;
      reasons: string[];
      candidateEmail?: string;
      urls?: ReturnType<typeof matchOfferUrls>;
      emailSkipped?: boolean;
    }
  | { ok: false; message: string }
> {
  if (input.reset !== false) {
    await resetTaskMatchmakingForDemo(input.taskId);
  }

  const result = await submitTaskForMatching({
    taskId: input.taskId,
    ownerUserId: input.ownerUserId,
  });
  if (!result.ok) {
    return { ok: false, message: result.message };
  }

  const db = getDb();
  const taskRows = db
    ? await db.select().from(networkTasks).where(eq(networkTasks.id, input.taskId)).limit(1)
    : [];
  const taskTitle = taskRows[0]?.title ?? input.taskId;

  const runRows = db
    ? await db
        .select()
        .from(matchmakingRuns)
        .where(eq(matchmakingRuns.id, result.runId))
        .limit(1)
    : [];
  const reasons = runRows[0]?.reasons ?? [];

  if (result.decision === "wait") {
    return {
      ok: true,
      decision: "wait",
      runId: result.runId,
      taskId: input.taskId,
      taskTitle,
      reasons,
    };
  }

  const pending = await getPendingProposalDetails(input.taskId);
  return {
    ok: true,
    decision: "propose",
    runId: result.runId,
    taskId: input.taskId,
    taskTitle,
    reasons,
    candidateEmail: pending?.candidate.email,
    urls: pending?.urls,
    emailSkipped: shouldSkipMatchOfferEmail(),
  };
}
