import type { Task, TaskDraft, WorkspaceChatMessage, WorkspaceSession } from "@shared/network-feed";
import type { TaskMatchmakingStatus } from "@shared/matchmaking";
import { reached, SIGNED_OUT, whatWentWrong } from "./form-errors";

/** Everything here needs someone signed in, so a 401 means they no longer are. */
const refusal = (status: number, data: unknown, otherwise: string) =>
  status === 401 ? SIGNED_OUT : whatWentWrong(status, data, otherwise);

export type DashboardOrganization = {
  id: string;
  name: string;
  description: string | null;
  canInvite: boolean;
};

export type DashboardProfile = {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  bio: string | null;
  profileMarkdown: string;
  relationshipMarkdown: string;
  skillMarkdown: string;
};

/** Members see names. Email and bio are only sent to admins. */
export type DashboardPerson = {
  id: string;
  firstName: string;
  lastName: string;
  email?: string;
  bio?: string | null;
};

export type DashboardPayload = {
  isAdmin: boolean;
  profile: DashboardProfile;
  organizations: DashboardOrganization[];
  tasks: Task[];
  people: DashboardPerson[];
  workspaceSession: WorkspaceSession;
  workspaceMessages: WorkspaceChatMessage[];
};

/**
 * Load dashboard from Postgres. Returns 401 / 503 / 500 for auth, missing DB, or server errors.
 */
export async function fetchDashboard(): Promise<DashboardPayload> {
  const r = await reached(fetch("/api/dashboard", { credentials: "include", cache: "no-store" }));
  const data = (await r.json().catch(() => ({}))) as {
    message?: string;
  } & Partial<DashboardPayload>;
  if (!r.ok) {
    throw new Error(
      r.status === 401
        ? "You've been signed out. Sign in again to see your dashboard."
        : whatWentWrong(r.status, data, "We couldn't load your dashboard. Please try again in a moment."),
    );
  }
  if (
    typeof data.isAdmin !== "boolean" ||
    !data.profile ||
    !Array.isArray(data.tasks) ||
    !Array.isArray(data.people) ||
    !Array.isArray(data.organizations) ||
    !data.workspaceSession ||
    !Array.isArray(data.workspaceMessages)
  ) {
    throw new Error("We couldn't load your dashboard. Please try again in a moment.");
  }
  return data as DashboardPayload;
}

export async function saveProfileDraft(input: {
  firstName?: string;
  lastName?: string;
  bio?: string | null;
  profileMarkdown?: string;
  relationshipMarkdown?: string;
  skillMarkdown?: string;
}): Promise<DashboardProfile> {
  const r = await reached(
    fetch("/api/profile/me", {
      method: "PUT",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    }),
  );
  const data = (await r.json().catch(() => ({}))) as {
    message?: string;
    profile?: DashboardProfile;
  };
  if (!r.ok || !data.profile) {
    throw new Error(refusal(r.status, data, "We couldn't save your profile. Please try again in a moment."));
  }
  return data.profile;
}

export async function sendWorkspaceChat(input: {
  sessionId: string;
  content: string;
}): Promise<{ userMessage: WorkspaceChatMessage; assistantMessage: WorkspaceChatMessage }> {
  const r = await reached(
    fetch("/api/workspace/chat", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    }),
  );
  const data = (await r.json().catch(() => ({}))) as {
    message?: string;
    userMessage?: WorkspaceChatMessage;
    assistantMessage?: WorkspaceChatMessage;
  };
  if (!r.ok || !data.userMessage || !data.assistantMessage) {
    throw new Error(refusal(r.status, data, "We couldn't send your message. Please try again in a moment."));
  }
  return { userMessage: data.userMessage, assistantMessage: data.assistantMessage };
}

/** The same limit POST /api/tasks/extract has. */
const MAX_DOCUMENT = 50_000;

export async function extractTaskDraft(rawSourceDoc: string): Promise<TaskDraft> {
  if (rawSourceDoc.length > MAX_DOCUMENT) {
    const [length, most] = [rawSourceDoc.length, MAX_DOCUMENT].map((n) => n.toLocaleString("en-US"));
    throw new Error(`This document is ${length} characters long, and we can read ${most} at a time. Paste it in smaller parts.`);
  }
  const r = await reached(
    fetch("/api/tasks/extract", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rawSourceDoc }),
    }),
  );
  const data = (await r.json().catch(() => ({}))) as {
    message?: unknown;
    draft?: TaskDraft;
  };
  if (!r.ok || !data.draft) {
    throw new Error(refusal(r.status, data, "We couldn't read this document. Please try again in a moment."));
  }
  return data.draft;
}

/** The server looked at it and said no, so nothing was created. Any other error leaves that open. */
export class TaskRefusedError extends Error {}

export async function createTask(input: {
  title: string;
  description: string;
  rawSourceDoc?: string | null;
  organizationId?: string | null;
  deliveryChannels?: { kind: "email"; address: string; state?: string }[];
}): Promise<Task> {
  const r = await reached(
    fetch("/api/tasks", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    }),
  );
  const data = (await r.json().catch(() => ({}))) as { message?: unknown; task?: Task };
  if (r.status >= 400 && r.status < 500) {
    const otherwise =
      r.status === 400
        ? "This one wasn't accepted. Try changing the title or description."
        : "We couldn't create this task. Please try again in a moment.";
    throw new TaskRefusedError(refusal(r.status, data, otherwise));
  }
  if (!r.ok || !data.task) {
    throw new Error("We couldn't create this task. Please try again in a moment.");
  }
  return data.task;
}

export async function updateTask(
  taskId: string,
  patch: Partial<
    Pick<Task, "title" | "description" | "status" | "organizationId" | "deliveryChannels">
  >,
): Promise<Task> {
  const r = await reached(
    fetch(`/api/tasks/${encodeURIComponent(taskId)}`, {
      method: "PUT",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    }),
  );
  const data = (await r.json().catch(() => ({}))) as { message?: string; task?: Task };
  if (!r.ok || !data.task) {
    throw new Error(refusal(r.status, data, "We couldn't save this task. Please try again in a moment."));
  }
  return data.task;
}

export async function fetchTaskMatchmaking(taskId: string): Promise<TaskMatchmakingStatus> {
  const r = await reached(
    fetch(`/api/tasks/${encodeURIComponent(taskId)}/matchmaking`, {
      credentials: "include",
      cache: "no-store",
    }),
  );
  const data = (await r.json().catch(() => ({}))) as {
    message?: string;
    matchmaking?: TaskMatchmakingStatus;
  };
  if (!r.ok || !data.matchmaking) {
    throw new Error(refusal(r.status, data, "We couldn't check for a match. Please try again in a moment."));
  }
  return data.matchmaking;
}

export async function submitTaskForMatching(taskId: string): Promise<{
  decision: "wait" | "propose";
  runId: string;
  matchmaking: TaskMatchmakingStatus;
}> {
  const r = await reached(
    fetch(`/api/tasks/${encodeURIComponent(taskId)}/submit-for-matching`, {
      method: "POST",
      credentials: "include",
    }),
  );
  const data = (await r.json().catch(() => ({}))) as {
    message?: string;
    decision?: "wait" | "propose";
    runId?: string;
    matchmaking?: TaskMatchmakingStatus;
  };
  if (!r.ok || !data.decision || !data.runId || !data.matchmaking) {
    throw new Error(refusal(r.status, data, "We couldn't look for a match. Please try again in a moment."));
  }
  return {
    decision: data.decision,
    runId: data.runId,
    matchmaking: data.matchmaking,
  };
}
