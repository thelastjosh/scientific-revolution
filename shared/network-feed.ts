export interface Task {
  id: string;
  title: string;
  description: string;
  status: "draft" | "open" | "completed" | "archived";
  organizationId?: string | null;
  ownerUserId: string;
  assigneeUserId?: string | null;
  sourceSessionId?: string | null;
  rawSourceDoc?: string | null;
  extractedBy?: string | null;
  deliveryChannels: { kind: string; address: string; state?: string }[];
  externalRefs: { system: string; id: string }[];
  history: Record<string, unknown>[];
  createdAt: string;
  updatedAt: string;
}

/** One task found in a pasted document. Nothing here was written by a model: it all comes from the text. */
export interface ExtractedTask {
  title: string;
  /** The words around the task, the heading it was under, who and by when if the document says so. */
  description: string;
  /** Line numbers in the pasted document, counting from 1. More than one place if it was repeated. */
  sourceLines: number[];
  confidence: "high" | "medium" | "low";
  /** Why we think this is a task, in plain words. */
  reason: string;
  assignee: string | null;
  /** As written in the document ("Friday", "end of March"), not a calendar date. */
  due: string | null;
}

export interface TaskDraft {
  /** The clearest task, or a short note when there are none. */
  title: string;
  description: string;
  /** Empty when the document has no tasks in it. In document order. */
  extractedTasks: ExtractedTask[];
  /** How many we found. More than `extractedTasks` holds when `truncated` is true. */
  totalFound: number;
  truncated: boolean;
  /** Something to tell the person: that we found nothing, or that the list was cut. */
  notice: string | null;
}

export interface WorkspaceChatMessage {
  id: string;
  role: "assistant" | "user" | "system";
  content: string;
  createdAt: string;
}

export interface WorkspaceSession {
  id: string;
  type: "onboarding" | "workspace";
  title: string | null;
  graduatedFromSessionId: string | null;
  activeIntent: string | null;
  createdAt: string;
  updatedAt: string;
}
