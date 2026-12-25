import type { TaskAgentState } from "@shared/agent-offer";

export type AgentOfferDecision =
  | { decision: "accept"; offerId: string; resultId: string }
  | { decision: "return"; offerId: string; resultId: string; note: string }
  | { decision: "withdraw"; offerId: string };

async function request(taskId: string, method: "GET" | "POST", action = "", body?: object): Promise<TaskAgentState> {
  const r = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/agent-offer${action}`, {
    method,
    credentials: "include",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = (await r.json().catch(() => ({}))) as { message?: string } & Partial<TaskAgentState>;
  if (!r.ok || typeof data.hasAgent !== "boolean") {
    throw new Error(data.message ?? `Agent request failed (${r.status})`);
  }
  return data as TaskAgentState;
}

export const fetchTaskAgent = (taskId: string) => request(taskId, "GET");
export const offerTaskToAgent = (taskId: string) => request(taskId, "POST");
export const decideOnAgentOffer = (taskId: string, decision: AgentOfferDecision) =>
  request(taskId, "POST", "/decision", decision);
