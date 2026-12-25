/**
 * Choosing which of the tasks found in a document to create: the state, and the creating itself.
 *
 * No React in here, so a plain node test can go through it (server/task-choices.test.ts). The
 * dashboard page holds the state, so it survives a look at another pane while tasks are being made.
 */
import type { ExtractedTask, Task, TaskDraft } from "@shared/network-feed";
import { TaskRefusedError, type createTask } from "@/lib/dashboard-api";

/** The same limits POST /api/tasks has. */
export const MAX_TITLE = 200;
export const MAX_DESCRIPTION = 10_000;

export interface TaskChoice {
  id: string;
  /** As it was found: the lines, the confidence and the reason don't change with editing. */
  found: ExtractedTask;
  title: string;
  description: string;
  kept: boolean;
  /** Why it couldn't be created, if we tried. */
  problem: string | null;
  /**
   * Set when we sent it and never heard back, so it may exist already: the ids of the tasks we knew
   * about before sending. Its text can't be edited until we know, because that is how we look for it.
   */
  unsure: string[] | null;
}

export interface TaskChoices {
  /** Counts documents, so choices from different ones never share an id. */
  round: number;
  /** The document the line numbers refer to. The text box may have changed since. */
  doc: string;
  items: TaskChoice[];
  createdIds: string[];
  creating: boolean;
  /** The latest news, shown on the page and read out by screen readers. */
  news: string;
}

export const NO_CHOICES: TaskChoices = { round: 0, doc: "", items: [], createdIds: [], creating: false, news: "" };

export type TaskChoicesAction =
  | { type: "found"; draft: TaskDraft; doc: string }
  | { type: "keep"; id: string; kept: boolean }
  | { type: "edit"; id: string; title?: string; description?: string }
  | { type: "creating" }
  | { type: "created"; id: string; taskId: string }
  | { type: "failed"; id: string; problem: string; unsure: string[] | null }
  | { type: "finished"; created: string[]; failed: number }
  | { type: "say"; news: string }
  | { type: "clear" };

export const CONFIDENCE_WORDS: Record<ExtractedTask["confidence"], string> = {
  high: "Sure",
  medium: "Fairly sure",
  low: "Not sure",
};

export const countTasks = (n: number) => `${n} ${n === 1 ? "task" : "tasks"}`;
export const keptOnes = (choices: TaskChoices) => choices.items.filter((item) => item.kept);

export function taskChoices(state: TaskChoices, action: TaskChoicesAction): TaskChoices {
  const change = (id: string, patch: Partial<TaskChoice>) =>
    state.items.map((item) => (item.id === id ? { ...item, ...patch } : item));

  switch (action.type) {
    case "found": {
      const round = state.round + 1;
      const items = action.draft.extractedTasks.map((found, i): TaskChoice => ({
        id: `${round}-${i}`,
        found,
        title: found.title,
        description: found.description,
        kept: found.confidence !== "low",
        problem: null,
        unsure: null,
      }));
      return { ...NO_CHOICES, round, doc: action.doc, items, news: foundNews(action.draft, items) };
    }
    case "keep":
      return { ...state, items: change(action.id, { kept: action.kept }) };
    case "edit": {
      const item = state.items.find((one) => one.id === action.id);
      if (!item || item.unsure) return state;
      const { title = item.title, description = item.description } = action;
      return { ...state, items: change(action.id, { title, description, problem: null }) };
    }
    case "creating":
      // Said out loud too: it also makes the same result twice in a row count as fresh news.
      return { ...state, creating: true, news: `Creating ${countTasks(keptOnes(state).length)}…` };
    case "created":
      return {
        ...state,
        items: state.items.filter((item) => item.id !== action.id),
        createdIds: [...state.createdIds, action.taskId],
      };
    case "failed":
      return { ...state, items: change(action.id, { problem: action.problem, unsure: action.unsure }) };
    case "finished":
      return { ...state, creating: false, news: finishedNews(action.created, action.failed) };
    case "say":
      return { ...state, news: action.news };
    case "clear":
      return { ...NO_CHOICES, round: state.round, news: "List cleared." };
  }
}

function foundNews(draft: TaskDraft, items: TaskChoice[]): string {
  if (items.length === 0) return draft.notice ?? draft.description;
  const opening = draft.notice ?? `We found ${countTasks(items.length)}.`;
  const kept = items.filter((item) => item.kept).length;
  if (kept === items.length) return `${opening} Untick anything you'd rather leave out.`;
  if (kept === 0) return `${opening} We're not sure about ${items.length === 1 ? "it" : "them"}, so tick what you'd like to keep.`;
  return `${opening} We ticked ${kept} and left out ${items.length - kept} we're not sure about. Change anything you like.`;
}

function finishedNews(created: string[], failed: number): string {
  const parts: string[] = [];
  if (created.length > 0) {
    const names = created.slice(0, 3).map((title) => `“${title}”`).join(", ");
    const more = created.length > 3 ? ` and ${created.length - 3} more` : "";
    parts.push(`Created ${countTasks(created.length)}: ${names}${more}.`);
  }
  if (failed > 0) {
    parts.push(`${countTasks(failed)} didn't go through. ${failed === 1 ? "It's" : "They're"} still on the list, with the reason.`);
  }
  return parts.join(" ");
}

/** The lines a task came from, as the person wrote them. Split the way server/task-extraction.ts counts. */
export function sourceText(doc: string, lineNumbers: number[]): Array<{ line: number; text: string }> {
  const lines = doc.split(/\r\n?|\n/);
  return lineNumbers.map((line) => ({ line, text: (lines[line - 1] ?? "").trim() }));
}

export function looksLikeEmail(text: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@.]{2,}$/.test(text);
}

const whatIsMissing = (title: string, description: string) =>
  !title ? "It needs a title." : !description ? "It needs a description, even a short one." : null;

const NO_ANSWER = "We didn't get a clear answer, so this one may already exist. Press create again and we'll check first.";
const CANT_CHECK = "We couldn't check whether this one already exists, so we left it alone. Try again in a moment.";

/**
 * Creates every kept task, one after another so they stay in order. One that fails doesn't stop the
 * rest. One that was sent without an answer last time is looked for before it is sent again.
 */
export async function createKept(
  choices: TaskChoices,
  options: {
    organizationId: string | null;
    notifyEmail: string;
    knownTaskIds: string[];
    create: typeof createTask;
    loadTasks: () => Promise<Task[]>;
    dispatch: (action: TaskChoicesAction) => void;
    onCreated: (task: Task) => void;
  },
): Promise<Task[]> {
  const { create, dispatch, onCreated } = options;
  const kept = keptOnes(choices);
  if (choices.creating || kept.length === 0) return [];
  dispatch({ type: "creating" });

  const made: Task[] = [];
  let failed = 0;
  const createdIds = () => [...choices.createdIds, ...made.map((task) => task.id)];
  const done = (item: TaskChoice, task: Task) => {
    made.push(task);
    onCreated(task);
    dispatch({ type: "created", id: item.id, taskId: task.id });
  };
  const stuck = (item: TaskChoice, problem: string, unsure: string[] | null) => {
    failed += 1;
    dispatch({ type: "failed", id: item.id, problem, unsure });
  };

  const current = kept.some((item) => item.unsure) ? await options.loadTasks().catch(() => null) : null;
  for (const item of kept) {
    const title = item.title.trim();
    const description = item.description.trim();
    if (item.unsure) {
      if (!current) {
        stuck(item, CANT_CHECK, item.unsure);
        continue;
      }
      const spokenFor = new Set([...item.unsure, ...createdIds()]);
      const already = current.find(
        (task) =>
          !spokenFor.has(task.id) &&
          task.title === title &&
          task.description === description &&
          task.rawSourceDoc === choices.doc,
      );
      if (already) {
        done(item, already);
        continue;
      }
    }
    const missing = whatIsMissing(title, description);
    if (missing) {
      stuck(item, missing, null);
      continue;
    }
    try {
      const task = await create({
        title,
        description,
        rawSourceDoc: choices.doc,
        organizationId: options.organizationId,
        deliveryChannels: options.notifyEmail ? [{ kind: "email", address: options.notifyEmail }] : undefined,
      });
      done(item, task);
    } catch (e) {
      if (e instanceof TaskRefusedError) stuck(item, e.message, null);
      else stuck(item, NO_ANSWER, [...options.knownTaskIds, ...createdIds()]);
    }
  }
  dispatch({ type: "finished", created: made.map((task) => task.title), failed });
  return made;
}
