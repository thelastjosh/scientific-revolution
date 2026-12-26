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
import { aboutThemselves } from "./profile-text";
import { reasonForOwner, reasonsForCandidate } from "./why-you";
import {
  sendTaskMatchOfferEmail,
  matchOfferUrls,
  shouldSkipMatchOfferEmail,
} from "../email/task-match-offer-email";
import type { NeverSent } from "../email/send-app-email";
import { sendTaskHandoffEmailIfNeeded, taskEmailWentOut } from "../email/task-handoff-email";
import { letGoUserIds, MATCH_RELEASED } from "../task-organization";

const PROPOSAL_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const RERUN_ON_DECLINE = process.env.MATCHMAKER_RERUN_ON_DECLINE !== "false";

type Db = NonNullable<ReturnType<typeof getDb>>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Refusal = { ok: false; status: number; message: string };

const ALREADY_PENDING: Refusal = {
  ok: false,
  status: 409,
  message: "A match proposal is already pending for this task",
};
const TASK_CHANGED: Refusal = {
  ok: false,
  status: 409,
  message: "This task changed just now. Please reload the page and try again.",
};
/** Says nothing about who it was, or what the mail service answered. */
const NEVER_SENT: Refusal = {
  ok: false,
  status: 503,
  message: "We found a possible match, but our email didn't go out, so nobody has been asked. You can ask for a match again.",
};

/** Noted with a run when its email didn't go out because of us, and not because of who it was for. */
const OUR_SIDE = "emailTroubleOnOurSide";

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
    ...aboutThemselves(u),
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
  return [...rows.map((r) => r.candidateUserId), ...letGoUserIds(task)];
}

/**
 * People whose last offer of this task never went out, because the email to them was refused. Whoever we tried
 * longest ago comes first. An offer like that is taken back (see `takeBack`), so what's left is a run that chose
 * someone and has no offer. Trouble on our side says nothing about them, so it doesn't count.
 */
async function loadUnreachedUserIds(taskId: string): Promise<string[]> {
  const db = getDb();
  if (!db) return [];

  const rows = await db
    .select({
      userId: matchmakingRuns.proposedUserId,
      offerId: matchmakingProposals.id,
      snapshot: matchmakingRuns.inputSnapshot,
    })
    .from(matchmakingRuns)
    .leftJoin(matchmakingProposals, eq(matchmakingProposals.runId, matchmakingRuns.id))
    .where(and(eq(matchmakingRuns.taskId, taskId), eq(matchmakingRuns.decision, "propose")))
    .orderBy(matchmakingRuns.createdAt);
  const unreached = new Set<string>();
  for (const { userId, offerId, snapshot } of rows) {
    if (!userId || snapshot[OUR_SIDE]) continue;
    // Taken out first, so that someone tried again moves to the end.
    unreached.delete(userId);
    if (!offerId) unreached.add(userId);
  }
  return Array.from(unreached);
}

/** The offer someone can still answer, if there is one. */
async function getPendingProposal(taskId: string, db: Db | Tx | undefined = getDb()) {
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
  db: Db | Tx | undefined = getDb(),
): Promise<string> {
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

async function createProposal(
  input: { taskId: string; runId: string; candidateUserId: string },
  db: Tx,
): Promise<typeof matchmakingProposals.$inferSelect> {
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
    ? { id: run.id, decision: run.decision, reasons: run.decision === "wait" ? reasonForOwner(run.reasons?.[0]) : [] }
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

/**
 * Saves the matcher's choice and opens the offer, while the task is held. Two requests at the same time make one
 * offer, and the one that comes second leaves nothing behind.
 */
async function openOffer(input: {
  task: NetworkTask;
  matchInput: MatchmakingInput;
  output: MatchmakingOutput;
  candidateUserId: string;
  trigger: MatchmakingTrigger;
}): Promise<MatchmakingProposal | Refusal> {
  const { task, matchInput, output, candidateUserId, trigger } = input;
  return getDb()!.transaction(async (tx) => {
    const [now] = await tx.select().from(networkTasks).where(eq(networkTasks.id, task.id)).for("update");
    if (now?.status !== "draft" || now.assigneeUserId) return TASK_CHANGED;
    if (await getPendingProposal(task.id, tx)) return ALREADY_PENDING;
    const runId = await persistRun(task, matchInput, output, trigger, tx);
    return createProposal({ taskId: task.id, runId, candidateUserId }, tx);
  });
}

/**
 * Removes an offer whose email certainly didn't go out. Nobody was asked, so it must not count as open, run out or
 * turned down, and its link must not work. The run stays, for admins and for `loadUnreachedUserIds`.
 */
async function takeBack(offer: MatchmakingProposal, why: NeverSent): Promise<void> {
  await getDb()!.transaction(async (tx) => {
    await tx.delete(matchmakingProposals).where(eq(matchmakingProposals.id, offer.id));
    if (why !== "our side") return;
    await tx
      .update(matchmakingRuns)
      .set({ inputSnapshot: sql`${matchmakingRuns.inputSnapshot} || ${JSON.stringify({ [OUR_SIDE]: true })}::jsonb` })
      .where(eq(matchmakingRuns.id, offer.runId));
  });
}

/** Looks for a volunteer and emails the offer to at most one. The task has to be a draft that nobody has. */
async function runMatchmakingForTask(input: {
  task: NetworkTask;
  trigger: MatchmakingTrigger;
}): Promise<{ ok: true; decision: MatchmakingOutput["decision"]; runId: string } | Refusal> {
  const { task, trigger } = input;
  const module = getActiveMatchmaker();
  const everyone = await buildInput(task, trigger);
  const unreached = await loadUnreachedUserIds(task.id);
  // Someone we couldn't reach shouldn't keep the task from everyone else, so they are left out. When nobody else
  // fits, we let them back in one by one, starting with whoever we tried longest ago.
  const without = (left: string[]) => ({ ...everyone, excludedUserIds: [...everyone.excludedUserIds, ...left] });
  let matchInput = without(unreached);
  let output = module.run(matchInput);
  for (let back = 1; output.decision === "wait" && back <= unreached.length; back++) {
    matchInput = without(unreached.slice(back));
    output = module.run(matchInput);
  }

  if (output.decision !== "propose" || !output.proposedUserId) {
    return { ok: true, decision: "wait", runId: await persistRun(task, matchInput, output, trigger) };
  }

  const offer = await openOffer({ task, matchInput, output, candidateUserId: output.proposedUserId, trigger });
  if ("ok" in offer) return offer;

  const [candidate] = await getDb()!.select().from(users).where(eq(users.id, offer.candidateUserId)).limit(1);
  const sent = candidate
    ? await sendTaskMatchOfferEmail({
        task,
        proposal: offer,
        candidate,
        reasons: output.reasons,
        organizationDisplayName: matchInput.context.organizationDisplayName ?? null,
      })
    : { ok: false as const, neverSent: "refused" as const };
  // When we can't tell, the offer stays open: someone may have the link.
  if (!sent.ok && sent.neverSent) {
    await takeBack(offer, sent.neverSent);
    return NEVER_SENT;
  }
  return { ok: true, decision: "propose", runId: offer.runId };
}

export async function submitTaskForMatching(input: {
  taskId: string;
  ownerUserId: string;
}): Promise<{ ok: true; decision: MatchmakingOutput["decision"]; runId: string; status: TaskMatchmakingStatus } | Refusal> {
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
  if (pending) return ALREADY_PENDING;

  // Asking for a new match is what lets a volunteer go. Going back to draft alone, for a small edit, doesn't.
  const free = task.assigneeUserId ? await letVolunteerGo(task.id) : task;
  if (!free) return TASK_CHANGED;

  const result = await runMatchmakingForTask({ task: free, trigger: "submit" });
  if (!result.ok) return result;
  return { ...result, status: await getTaskMatchmakingStatus(task.id) };
}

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

/** `taskEmailSent` is as in `getProposalByToken`. */
export async function acceptMatchProposal(input: {
  token: string;
}): Promise<{ ok: true; taskId: string; taskEmailSent?: boolean } | Refusal> {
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

  // Their yes is saved, so not knowing about the email is no reason to say that something went wrong.
  let taskEmailSent: boolean | undefined;
  try {
    taskEmailSent = (await getProposalByToken(input.token))?.taskEmailSent;
  } catch (e) {
    logFailure("match-accept-email-sent", e);
  }
  return { ok: true, taskId: result.task.id, taskEmailSent };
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
    // Their no is saved. Whatever goes wrong with asking the next person isn't theirs to hear about.
    try {
      const free = task.assigneeUserId && replacesVolunteer(task, held.proposal) ? await letVolunteerGo(task.id) : task;
      // Someone who has the task keeps it when an older offer is turned down, so there is nobody to look for.
      if (free && !free.assigneeUserId) await runMatchmakingForTask({ task: free, trigger: "rerun" });
      rerun = await getTaskMatchmakingStatus(task.id);
    } catch (e) {
      logFailure("match-decline-rerun", e);
    }
  }

  return { ok: true, taskId: task.id, rerun };
}

/**
 * What the page behind an offer's link shows. Whoever has the link can read it, so of the task's email it says
 * only whether it went out: `taskEmailSent` is there after a yes, and only when we know.
 */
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
    taskEmailSent:
      summary.status === "accepted" && !letGo ? await taskEmailWentOut(task, candidate.email) : undefined,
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
