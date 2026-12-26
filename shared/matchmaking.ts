import { z } from "zod";

export const matchmakingDecisionSchema = z.enum(["wait", "propose"]);
export type MatchmakingDecision = z.infer<typeof matchmakingDecisionSchema>;

export const matchmakingTriggerSchema = z.enum(["submit", "rerun", "benchmark"]);
export type MatchmakingTrigger = z.infer<typeof matchmakingTriggerSchema>;

export const matchmakingProposalStatusSchema = z.enum([
  "pending",
  "accepted",
  "declined",
  "expired",
]);
export type MatchmakingProposalStatus = z.infer<typeof matchmakingProposalStatusSchema>;

export type MatchmakingTaskSnapshot = {
  id: string;
  title: string;
  description: string;
  organizationId: string | null;
  ownerUserId: string;
  rawSourceDocExcerpt?: string | null;
};

export type MatchmakingCandidate = {
  userId: string;
  email: string;
  firstName: string;
  lastName: string;
  /** Their own words from profile.md, the bio, or both. See server/matchmaking/profile-text.ts. */
  bio: string | null;
  /** From links and CVs they shared. Counts a little less than their own words. */
  additions?: string | null;
  skillMarkdown: string | null;
  organizationIds: string[];
};

export type MatchmakingInput = {
  moduleId: string;
  task: MatchmakingTaskSnapshot;
  candidates: MatchmakingCandidate[];
  excludedUserIds: string[];
  context: {
    submittedAt: string;
    organizationDisplayName?: string | null;
  };
};

export type MatchmakingOutput = {
  decision: MatchmakingDecision;
  proposedUserId?: string;
  confidence: number;
  reasons: string[];
  scores?: Record<string, number>;
  moduleId: string;
  moduleVersion: string;
};

export type MatchmakingProposalSummary = {
  id: string;
  taskId: string;
  runId: string;
  candidateUserId: string;
  status: MatchmakingProposalStatus;
  expiresAt: string;
  respondedAt: string | null;
  createdAt: string;
};

/** How matching is going, as the task's owner sees it. Only what their page shows. */
export type TaskMatchmakingStatus = {
  /** `reasons` says what kind of reason there is for no match yet, without a score. It is empty when an offer went out. */
  latestRun: { id: string; decision: MatchmakingDecision; reasons: string[] } | null;
  pendingProposal: { expiresAt: string } | null;
  waitingForMatch: boolean;
  /** How the newest offer ended. Null while an offer is open, or if there never was one. Never says whose it was. */
  lastOffer: Exclude<MatchmakingProposalStatus, "pending"> | null;
};
