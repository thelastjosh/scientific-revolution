/**
 * Hiring an organization's agent for one task (see ARCHITECTURE-AGENT-GATEWAY.md).
 *
 * Each offer is a row in `network_sensitive_approvals`: agent work that waits for a person.
 * An agent can write task references and timeline events itself, so neither can say where an offer
 * stands. It can also ask for approvals, but those always start as `pending`, which no offer is.
 *
 * Every change first locks the task's row, so an owner and an agent can't act at the same moment.
 */
import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { AgentOffer, AgentOfferEntry, AgentOfferStatus, TaskAgentState } from "@shared/agent-offer";
import { networkSensitiveApprovals as offers, networkTasks } from "@shared/schema";
import { getDb, mayWrite } from "./db";
import { logFailure } from "./errors";
import type { DispatchEnvelope, TaskAnswerBody } from "./network-agent/contract";
import { dispatchToOrgAgent } from "./network-dispatch-service";
import { getAgentByOrganizationId } from "./organization-agent-service";
import { assertUserOrganizationMember } from "./task-organization";

export const TASK_ANSWER_PATH = "/api/network/task-answer";

const OFFER_KIND = "task_offer";
const HOURS_TO_ANSWER = 48;
const MAX_PROGRESS_NOTES = 50;

const OPEN = ["offered", "working", "review"];
const STORED = [...OPEN, "done", "declined", "withdrawn", "undelivered", "expired", "stopped"];

type Db = NonNullable<ReturnType<typeof getDb>>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Task = typeof networkTasks.$inferSelect;
type OfferRow = typeof offers.$inferSelect;
type OfferPayload = {
  taskId: string;
  title: string;
  description: string;
  answerBy: string;
  log: AgentOfferEntry[];
};

function fail(status: number, message: string): never {
  throw Object.assign(new Error(message), { status });
}

function writableDb(): Db {
  if (!mayWrite()) fail(403, "Agents are off on previews");
  return getDb() ?? fail(503, "Database is not configured");
}

const payloadOf = (offer: OfferRow) => offer.payload as OfferPayload;
const isFinished = (task: Task) => task.status === "completed" || task.status === "archived";

/**
 * Where an offer stands now. Time can end it without anyone touching it. A change to the task ends it
 * in `stopOfferIfOver`; it is checked here as well, in case the task was changed some other way.
 */
function statusOf(offer: OfferRow, task: Task): AgentOfferStatus {
  if (OPEN.includes(offer.status)) {
    if (isFinished(task) || task.organizationId !== offer.organizationId) return "stopped";
    if (offer.status === "offered" && Date.now() > Date.parse(payloadOf(offer).answerBy)) return "expired";
  }
  return offer.status as AgentOfferStatus;
}

async function lockTask(tx: Tx, taskId: string): Promise<Task | undefined> {
  return (await tx.select().from(networkTasks).where(eq(networkTasks.id, taskId)).for("update"))[0];
}

async function latestOffer(db: Db | Tx, taskId: string): Promise<OfferRow | undefined> {
  const rows = await db.select().from(offers).where(and(
    eq(offers.requestKind, OFFER_KIND),
    inArray(offers.status, STORED),
    sql`${offers.payload}->>'taskId' = ${taskId}`,
  )).orderBy(desc(offers.createdAt)).limit(1);
  return rows[0];
}

/** Moves an offer on, and notes the step in the task's history. Call with the task locked. */
async function moveOffer(
  tx: Tx,
  offer: OfferRow,
  status: string,
  log: AgentOfferEntry[],
  resolution: { resolvedByUserId?: string } = {},
): Promise<void> {
  await tx.update(offers).set({
    status,
    payload: { ...payloadOf(offer), log },
    resolvedAt: OPEN.includes(status) ? null : new Date(),
    ...resolution,
  }).where(eq(offers.id, offer.id));
  if (status !== offer.status) await noteInHistory(tx, payloadOf(offer).taskId, offer.id, status);
}

async function noteInHistory(tx: Tx, taskId: string, offerId: string, status: string) {
  const entry = JSON.stringify([{ kind: `agent_offer_${status}`, at: new Date().toISOString(), offerId }]);
  await tx.update(networkTasks).set({
    history: sql`${networkTasks.history} || ${entry}::jsonb`,
    updatedAt: new Date(),
  }).where(eq(networkTasks.id, taskId));
}

/**
 * Ends the task's offer for good if these changes finish the task or move it to another organization,
 * so it can't start again when the task is reopened or moved back. Call it in the transaction that
 * makes the changes, before they are made.
 */
export async function stopOfferIfOver(
  tx: Tx,
  taskId: string,
  changes: Partial<Pick<Task, "status" | "organizationId">>,
): Promise<void> {
  const task = await lockTask(tx, taskId);
  const offer = task && (await latestOffer(tx, taskId));
  if (!offer || !OPEN.includes(offer.status)) return;
  if (statusOf(offer, { ...task, ...changes }) !== "stopped") return;
  await moveOffer(tx, offer, "stopped", payloadOf(offer).log);
}

/** An agent that didn't answer last time still counts: sending is how we find out it is back. */
async function agentThatIsOn(organizationId: string) {
  const agent = await getAgentByOrganizationId(organizationId);
  return agent && ["active", "degraded"].includes(agent.status) ? agent : null;
}

async function tellAgent(
  organizationId: string,
  message: Pick<DispatchEnvelope, "traceId" | "dispatchKind" | "payload">,
): Promise<boolean> {
  const agent = await agentThatIsOn(organizationId);
  if (!agent) return false;
  const sent = await dispatchToOrgAgent(
    organizationId, { ...message, networkApiLevel: "1", organizationId }, agent.signingSecret,
  );
  if (!sent.ok) console.info(`[agent-offer] ${message.dispatchKind} not delivered:`, sent.reason);
  return sent.ok;
}

function answerUrl(): string {
  return (process.env.APP_BASE_URL?.trim() || "http://localhost:5000").replace(/\/+$/, "") + TASK_ANSWER_PATH;
}

function whyNotToOffer(task: Task, offer: OfferRow | undefined): string | null {
  if (isFinished(task)) return "This task is finished";
  if (offer && OPEN.includes(statusOf(offer, task))) return "This task is already with the agent";
  return null;
}

async function ownTask(taskId: string, ownerUserId: string): Promise<Task> {
  const db = getDb() ?? fail(503, "Database is not configured");
  const [task] = await db.select().from(networkTasks)
    .where(and(eq(networkTasks.id, taskId), eq(networkTasks.ownerUserId, ownerUserId)));
  return task ?? fail(404, "Task not found");
}

export async function getTaskAgentState(taskId: string, ownerUserId: string): Promise<TaskAgentState> {
  const task = await ownTask(taskId, ownerUserId);
  const offer = await latestOffer(getDb()!, task.id);
  let hasAgent = false;
  if (task.organizationId) {
    const isMember = await assertUserOrganizationMember(ownerUserId, task.organizationId).then(
      () => true,
      (e: { status?: number }) => {
        if (e.status === 403) return false;
        throw e;
      },
    );
    hasAgent = isMember && Boolean(await agentThatIsOn(task.organizationId));
  }
  return {
    hasAgent,
    blocked: hasAgent ? whyNotToOffer(task, offer) : "You have no agent to offer this task to",
    offer: offer ? toDto(offer, task) : null,
  };
}

function toDto(offer: OfferRow, task: Task): AgentOffer {
  const { title, description, answerBy, log } = payloadOf(offer);
  return {
    id: offer.id,
    status: statusOf(offer, task),
    title,
    description,
    offeredAt: offer.createdAt.toISOString(),
    answerBy,
    log,
  };
}

export async function offerTaskToAgent(taskId: string, ownerUserId: string): Promise<void> {
  const db = writableDb();
  const { organizationId } = await ownTask(taskId, ownerUserId);
  if (!organizationId) fail(409, "Give this task an organization first");
  await assertUserOrganizationMember(ownerUserId, organizationId);
  if (!(await agentThatIsOn(organizationId))) fail(409, "This organization has no active agent");

  const id = randomUUID();
  const traceId = `offer-${id}`;
  const shared = await db.transaction(async (tx) => {
    const task = await lockTask(tx, taskId);
    if (!task || task.organizationId !== organizationId) fail(409, "This task just changed. Try again");
    const previous = await latestOffer(tx, taskId);
    const blocked = whyNotToOffer(task, previous);
    if (blocked) fail(409, blocked);
    // An offer that ran out, or that was for another organization, must not come back to life.
    if (previous && OPEN.includes(previous.status)) {
      await moveOffer(tx, previous, statusOf(previous, task), payloadOf(previous).log);
    }
    const now = new Date();
    const payload: OfferPayload = {
      taskId,
      title: task.title,
      description: task.description,
      answerBy: new Date(now.getTime() + HOURS_TO_ANSWER * 3_600_000).toISOString(),
      log: [],
    };
    await tx.insert(offers).values({
      id, organizationId, traceId, requestKind: OFFER_KIND, status: "offered", payload, createdAt: now,
    });
    await noteInHistory(tx, taskId, id, "offered");
    return payload;
  });

  // Everything the agent gets to see.
  const { title, description, answerBy } = shared;
  const delivered = await tellAgent(organizationId, {
    traceId,
    dispatchKind: "task_offer",
    payload: { offerId: id, title, description, answerBy, answerUrl: answerUrl() },
  });
  if (delivered) return;
  const undelivered = await db.transaction(async (tx) => {
    await lockTask(tx, taskId);
    const offer = await latestOffer(tx, taskId);
    // It may have answered us, even though we didn't hear it take the offer.
    if (offer?.id !== id || offer.status !== "offered") return false;
    await moveOffer(tx, offer, "undelivered", []);
    return true;
  });
  if (undelivered) fail(502, "We couldn't reach the agent, so the offer is closed. You can try again later");
}

export type OwnerDecision =
  | { decision: "accept"; offerId: string; resultId: string }
  | { decision: "return"; offerId: string; resultId: string; note: string }
  | { decision: "withdraw"; offerId: string };

/** The owner's say. Only `accept` completes the task. */
export async function decideOnOffer(taskId: string, ownerUserId: string, input: OwnerDecision): Promise<void> {
  const db = writableDb();
  const before = await ownTask(taskId, ownerUserId);
  if (input.decision === "return" && before.organizationId) {
    await assertUserOrganizationMember(ownerUserId, before.organizationId);
  }
  const { organizationId, log } = await db.transaction(async (tx) => {
    const task = await lockTask(tx, taskId);
    const offer = await latestOffer(tx, taskId);
    if (!task || offer?.id !== input.offerId) fail(404, "Offer not found");
    const { log } = payloadOf(offer);
    if (input.decision === "withdraw") {
      if (!OPEN.includes(offer.status)) fail(409, "This offer is already closed");
      await moveOffer(tx, offer, "withdrawn", log, { resolvedByUserId: ownerUserId });
      return { organizationId: offer.organizationId, log };
    }
    if (statusOf(offer, task) !== "review") fail(409, "There is no result waiting for you");
    // What was on the owner's screen, which may be older than the latest result.
    const result = log.filter((e) => e.kind === "result").at(-1);
    if (result?.messageId !== input.resultId) fail(409, "The agent sent a newer result. Take a look first");
    if (input.decision === "return") {
      if (offer.organizationId !== before.organizationId) fail(409, "This task just changed. Try again");
      const next: AgentOfferEntry[] = [
        ...log, { kind: "return", at: new Date().toISOString(), text: input.note },
      ];
      await moveOffer(tx, offer, "working", next);
      return { organizationId: offer.organizationId, log: next };
    }
    await moveOffer(tx, offer, "done", log, { resolvedByUserId: ownerUserId });
    await tx.update(networkTasks).set({ status: "completed" }).where(eq(networkTasks.id, taskId));
    return { organizationId: offer.organizationId, log };
  });

  const { offerId } = input;
  const traceId = `${input.decision}-${randomUUID()}`;
  if (input.decision !== "return") {
    // A courtesy: the owner's decision is saved whether or not this arrives.
    const outcome = input.decision === "accept" ? "accepted" : "withdrawn";
    try {
      await tellAgent(organizationId, { traceId, dispatchKind: "task_closed", payload: { offerId, outcome } });
    } catch (e) {
      logFailure("agent-offer/task-closed", e);
    }
    return;
  }
  const delivered = await tellAgent(organizationId, {
    traceId, dispatchKind: "task_returned", payload: { offerId, note: input.note, answerUrl: answerUrl() },
  });
  if (delivered) return;
  const undone = await db.transaction(async (tx) => {
    await lockTask(tx, taskId);
    const offer = await latestOffer(tx, taskId);
    if (offer?.id !== offerId || offer.status !== "working") return false;
    if (payloadOf(offer).log.length !== log.length) return false;
    await moveOffer(tx, offer, "review", log.slice(0, -1));
    return true;
  });
  if (undone) fail(502, "We couldn't reach the agent, so the result is still waiting for you. Try again later");
}

/** From where each message may come, and where it leads. */
const AGENT_MOVES: Record<TaskAnswerBody["kind"], { from: AgentOfferStatus[]; to: AgentOfferStatus }> = {
  accept: { from: ["offered"], to: "working" },
  decline: { from: ["offered", "working"], to: "declined" },
  progress: { from: ["working"], to: "working" },
  result: { from: ["working"], to: "review" },
};

/**
 * What an agent says about its offer. The caller has checked that the organization's agent signed it.
 * Its words are only kept for the owner to read.
 */
export async function recordAgentAnswer(
  input: TaskAnswerBody,
): Promise<{ status: AgentOfferStatus; duplicate: boolean }> {
  const db = writableDb();
  return db.transaction(async (tx) => {
    const mine = and(
      eq(offers.id, input.offerId),
      eq(offers.organizationId, input.organizationId),
      eq(offers.requestKind, OFFER_KIND),
      inArray(offers.status, STORED),
    );
    const [found] = await tx.select().from(offers).where(mine);
    const task = found && (await lockTask(tx, payloadOf(found).taskId));
    if (!task) fail(404, "Offer not found");
    const offer = (await tx.select().from(offers).where(mine))[0]!;
    const status = statusOf(offer, task);
    const { log } = payloadOf(offer);
    if (status !== "withdrawn" && log.some((e) => e.messageId === input.messageId)) {
      return { status, duplicate: true };
    }
    const move = AGENT_MOVES[input.kind];
    if (!move.from.includes(status)) fail(409, `Can't ${input.kind} now: this offer is ${status}`);
    if (input.kind === "progress" && log.filter((e) => e.kind === "progress").length >= MAX_PROGRESS_NOTES) {
      fail(409, "That is all the progress notes we keep for one offer");
    }
    await moveOffer(tx, offer, move.to, [
      ...log,
      { kind: input.kind, at: new Date().toISOString(), text: input.text, messageId: input.messageId },
    ]);
    return { status: move.to, duplicate: false };
  });
}
