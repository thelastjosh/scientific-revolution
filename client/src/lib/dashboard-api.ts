import type { Task, TaskDraft, WorkspaceChatMessage, WorkspaceSession } from "@shared/network-feed";
import type { TaskMatchmakingStatus } from "@shared/matchmaking";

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
  const r = await fetch("/api/dashboard", { credentials: "include", cache: "no-store" });
  const data = (await r.json().catch(() => ({}))) as {
    message?: string;
  } & Partial<DashboardPayload>;
  if (!r.ok) {
    throw new Error(
      typeof data.message === "string" ? data.message : `Dashboard failed (${r.status})`,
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
    throw new Error("Invalid dashboard response");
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
  const r = await fetch("/api/profile/me", {
    method: "PUT",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const data = (await r.json().catch(() => ({}))) as {
    message?: string;
    profile?: DashboardProfile;
  };
  if (!r.ok || !data.profile) {
    throw new Error(data.message ?? `Profile update failed (${r.status})`);
  }
  return data.profile;
}

export async function sendWorkspaceChat(input: {
  sessionId: string;
  content: string;
}): Promise<{ userMessage: WorkspaceChatMessage; assistantMessage: WorkspaceChatMessage }> {
  const r = await fetch("/api/workspace/chat", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const data = (await r.json().catch(() => ({}))) as {
    message?: string;
    userMessage?: WorkspaceChatMessage;
    assistantMessage?: WorkspaceChatMessage;
  };
  if (!r.ok || !data.userMessage || !data.assistantMessage) {
    throw new Error(data.message ?? `Workspace chat failed (${r.status})`);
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
  const r = await fetch("/api/tasks/extract", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ rawSourceDoc }),
  });
  const data = (await r.json().catch(() => ({}))) as {
    message?: unknown;
    draft?: TaskDraft;
  };
  if (!r.ok || !data.draft) {
    // The message can also be a list of fields, which isn't something to show anyone.
    throw new Error(typeof data.message === "string" ? data.message : `We couldn't read this document (${r.status}).`);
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
  const r = await fetch("/api/tasks", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const data = (await r.json().catch(() => ({}))) as { message?: unknown; task?: Task };
  if (r.status >= 400 && r.status < 500) {
    // A plain sentence, or a list of the fields that didn't fit.
    throw new TaskRefusedError(
      typeof data.message === "string"
        ? data.message
        : JSON.stringify(data.message ?? "").includes("deliveryChannels")
          ? "That notify email doesn't look right."
          : `This one wasn't accepted (${r.status}). Try changing the title or description.`,
    );
  }
  if (!r.ok || !data.task) {
    throw new Error(`Task create failed (${r.status})`);
  }
  return data.task;
}

export async function updateTask(
  taskId: string,
  patch: Partial<
    Pick<Task, "title" | "description" | "status" | "organizationId" | "deliveryChannels">
  >,
): Promise<Task> {
  const r = await fetch(`/api/tasks/${encodeURIComponent(taskId)}`, {
    method: "PUT",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  const data = (await r.json().catch(() => ({}))) as { message?: string; task?: Task };
  if (!r.ok || !data.task) {
    throw new Error(data.message ?? `Task update failed (${r.status})`);
  }
  return data.task;
}

export async function fetchTaskMatchmaking(taskId: string): Promise<TaskMatchmakingStatus> {
  const r = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/matchmaking`, {
    credentials: "include",
    cache: "no-store",
  });
  const data = (await r.json().catch(() => ({}))) as {
    message?: string;
    matchmaking?: TaskMatchmakingStatus;
  };
  if (!r.ok || !data.matchmaking) {
    throw new Error(data.message ?? `Matchmaking status failed (${r.status})`);
  }
  return data.matchmaking;
}

export async function submitTaskForMatching(taskId: string): Promise<{
  decision: "wait" | "propose";
  runId: string;
  matchmaking: TaskMatchmakingStatus;
}> {
  const r = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/submit-for-matching`, {
    method: "POST",
    credentials: "include",
  });
  const data = (await r.json().catch(() => ({}))) as {
    message?: string;
    decision?: "wait" | "propose";
    runId?: string;
    matchmaking?: TaskMatchmakingStatus;
  };
  if (!r.ok || !data.decision || !data.runId || !data.matchmaking) {
    throw new Error(data.message ?? `Submit for matching failed (${r.status})`);
  }
  return {
    decision: data.decision,
    runId: data.runId,
    matchmaking: data.matchmaking,
  };
}
