/** Hiring an organization's agent for one task, as the task's owner sees it. */
export type AgentOfferStatus =
  | "offered"
  | "working"
  | "review"
  | "done"
  | "declined"
  | "withdrawn"
  | "undelivered"
  // These two are worked out from the clock and the task when someone looks.
  | "expired"
  | "stopped";

export type AgentOfferEntry = {
  kind: "accept" | "decline" | "progress" | "result" | "return";
  at: string;
  /** Written by the agent, or by the owner for `return`. Always shown as plain text. */
  text?: string;
  /** The agent's own id for its message, so a repeat is recognized. */
  messageId?: string;
};

export type AgentOffer = {
  id: string;
  status: AgentOfferStatus;
  /** What the agent was given, even if the task has changed since. */
  title: string;
  description: string;
  offeredAt: string;
  answerBy: string;
  log: AgentOfferEntry[];
};

export type TaskAgentState = {
  /** Whether the owner's organization, the one the task belongs to, has an agent that is on. */
  hasAgent: boolean;
  /** Why the task can't be offered now, or null when it can. */
  blocked: string | null;
  offer: AgentOffer | null;
};
