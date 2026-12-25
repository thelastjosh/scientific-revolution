/**
 * Choosing which of the tasks found in a document to create: the state, and the creating itself.
 *
 * No React in here, so a plain node test can go through it (server/task-choices.test.ts). The
 * dashboard page holds the state, so it survives a look at another pane while tasks are being made.
 */
import type { ExtractedTask, Task, TaskDraft } from "@shared/network-feed";
import { TaskRefusedError, type DashboardOrganization, type createTask } from "@/lib/dashboard-api";

/** The same limits POST /api/tasks has. */
export const MAX_TITLE = 200;
export const MAX_DESCRIPTION = 10_000;

export interface TaskChoice {
  id: string;
  /** The document it came from. The text box may have changed since, or hold another one. */
  doc: string;
  /** As it was found: the lines, the confidence and the reason don't change with editing. */
  found: ExtractedTask;
  title: string;
  description: string;
  kept: boolean;
  /** Whether it started ticked, and what we said beside it, so we can tell what the person did. */
  start: { kept: boolean; problem: string | null };
  /** Why it couldn't be created, if we tried. */
  problem: string | null;
  /**
   * Set when we sent it and never heard back, so it may exist already: the words we sent, and the
   * tasks we knew about before. That is how we look for it, whatever its text says by now. It stays
   * on the list until we know.
   */
  unsure: { title: string; description: string; knownTaskIds: string[] } | null;
}

/** A task from before: as it was found, the line it came from, what we sent it as, and whether we know it was created. */
interface Seen {
  title: string;
  line: string;
  sentAs: string;
  created: boolean;
}

export interface TaskChoices {
  /** Counts documents, so choices from different ones never share an id. */
  round: number;
  items: TaskChoice[];
  /** Tasks made from this list and the ones before it, so none is taken for one that may exist. */
  createdIds: string[];
  /** Those, and any that may exist from a list since cleared, so finding them again doesn't tick them again. */
  seen: Seen[];
  creating: boolean;
  /** The latest news, shown on the page and read out by screen readers. */
  news: string;
}

export const NO_CHOICES: TaskChoices = { round: 0, items: [], createdIds: [], seen: [], creating: false, news: "" };

export type TaskChoicesAction =
  | { type: "found"; draft: TaskDraft; doc: string }
  | { type: "keep"; id: string; kept: boolean }
  | { type: "edit"; id: string; title?: string; description?: string }
  | { type: "creating" }
  /** `title`: what it was created as. With `leftover`, the text here has changed since, so it stays on the list, unticked, saying why. */
  | { type: "created"; id: string; taskId: string; title: string; leftover?: string }
  | { type: "failed"; id: string; problem: string; unsure: TaskChoice["unsure"] }
  /** `already`: the ones that turned out to exist, but not as they are chosen now, by where they are. */
  | { type: "finished"; created: string[]; already: Map<string, string[]>; failed: number }
  | { type: "say"; news: string }
  | { type: "clear" };

export const CONFIDENCE_WORDS: Record<ExtractedTask["confidence"], string> = {
  high: "Sure",
  medium: "Fairly sure",
  low: "Not sure",
};

export const countTasks = (n: number) => `${n} ${n === 1 ? "task" : "tasks"}`;
export const keptOnes = (choices: TaskChoices) => choices.items.filter((item) => item.kept);

const startsKept = (found: ExtractedTask) => found.confidence !== "low";
const sameWords = (a: ExtractedTask, b: ExtractedTask) => a.title === b.title && a.description === b.description;

const seenAs = ({ doc, found }: TaskChoice, sentAs: string, created: boolean): Seen => ({ title: found.title, line: firstLine(doc, found), sentAs, created });
const unsettled = (items: TaskChoice[]) => items.flatMap((item) => (item.unsure ? [seenAs(item, item.unsure.title, false)] : []));

const BULLET_OR_NUMBER = new RegExp("^(?:[^\\p{L}\\p{N}]|\\d+[.)] )+", "u");
/** Without its bullet or number, which may change. */
const firstLine = (doc: string, found: ExtractedTask) =>
  (sourceText(doc, found.sourceLines.slice(0, 1))[0]?.text ?? "").replace(BULLET_OR_NUMBER, "");

/**
 * Descriptions don't count, because they say where in the document it was. Titles can change with
 * the rest of the document too: once we know Ana is a person, "Ana: chairs" is called "Chairs".
 */
function isSameTask(seen: Seen, title: string, line: string): boolean {
  if (seen.title === title || seen.sentAs === title) return true;
  if (!line || seen.line !== line) return false;
  const [short, long] = [seen.title.toLowerCase(), title.toLowerCase()].sort((a, b) => a.length - b.length) as [string, string];
  return long.startsWith(short) || long.endsWith(short);
}

/** Would finding tasks again throw away something the person did, or something we couldn't create? */
export const hasWorkToLose = (choices: TaskChoices) =>
  choices.items.some(
    ({ unsure, problem, title, description, kept, found, start }) =>
      !unsure &&
      ((problem !== null && problem !== start.problem) || title !== found.title || description !== found.description || kept !== start.kept),
  );

/**
 * The organization to start with: one the person belongs to, or none. The server refuses tasks for
 * the others. For members `canInvite` means they belong; for admins it is true everywhere, so they pick.
 */
export const startingOrganization = (organizations: DashboardOrganization[], isAdmin: boolean): string =>
  (isAdmin ? undefined : organizations.find((organization) => organization.canInvite)?.id) ?? "";

export function taskChoices(state: TaskChoices, action: TaskChoicesAction): TaskChoices {
  const change = (id: string, patch: Partial<TaskChoice>) =>
    state.items.map((item) => (item.id === id ? { ...item, ...patch } : item));

  switch (action.type) {
    case "found": {
      const round = state.round + 1;
      // These may exist already. Dropping them would drop what we know about that, and make them twice.
      const waiting = state.items.filter((item) => item.unsure);
      const unmatched = [...waiting];
      const seen = [...unsettled(waiting), ...state.seen];
      const fresh: TaskChoice[] = [];
      action.draft.extractedTasks.forEach((found, i) => {
        const same = unmatched.findIndex((item) => item.doc === action.doc && sameWords(item.found, found));
        if (same >= 0) {
          unmatched.splice(same, 1); // The same task, still on the list.
          return;
        }
        const line = firstLine(action.doc, found);
        // Two tasks can share a title, so one from the same line goes first.
        const alike = seen.filter((one) => isSameTask(one, found.title, line));
        const before = alike.find((one) => one.line === line && one.title === found.title) ?? alike.find((one) => one.line === line) ?? alike[0];
        const problem = !before ? null : before.created ? createdBefore(before.sentAs, found.title) : LOOKALIKE;
        const start = { kept: startsKept(found) && !problem, problem };
        fresh.push({
          id: `${round}-${i}`,
          doc: action.doc,
          found,
          title: found.title,
          description: found.description,
          ...start,
          start,
          unsure: null,
        });
      });
      return {
        ...state,
        round,
        items: [...waiting, ...fresh],
        news: foundNews(action.draft, fresh, waiting.length),
      };
    }
    case "keep":
      return { ...state, items: change(action.id, { kept: action.kept }) };
    case "edit": {
      const item = state.items.find((one) => one.id === action.id);
      if (!item) return state;
      const { title = item.title, description = item.description } = action;
      // What was wrong may be fixed now. That it may already exist stays true.
      return { ...state, items: change(action.id, { title, description, problem: item.unsure ? item.problem : null }) };
    }
    case "creating":
      // Said out loud too: it also makes the same result twice in a row count as fresh news.
      return { ...state, creating: true, news: `Creating ${countTasks(keptOnes(state).length)}…` };
    case "created":
      return {
        ...state,
        items: action.leftover
          ? change(action.id, { kept: false, problem: action.leftover, unsure: null })
          : state.items.filter((item) => item.id !== action.id),
        createdIds: [...state.createdIds, action.taskId],
        seen: [...state.items.filter((item) => item.id === action.id).map((item) => seenAs(item, action.title, true)), ...state.seen],
      };
    case "failed":
      return { ...state, items: change(action.id, { problem: action.problem, unsure: action.unsure }) };
    case "finished":
      return { ...state, creating: false, news: finishedNews(action) };
    case "say":
      return { ...state, news: action.news };
    case "clear":
      return {
        ...NO_CHOICES,
        round: state.round,
        createdIds: state.createdIds,
        seen: [...unsettled(state.items), ...state.seen],
        news: "List cleared.",
      };
  }
}

function foundNews(draft: TaskDraft, fresh: TaskChoice[], waiting: number): string {
  const parts = [draft.notice ?? `We found ${countTasks(draft.extractedTasks.length)}.`];
  if (waiting > 0) {
    parts.push(`${countTasks(waiting)} from before ${waiting === 1 ? "is" : "are"} still on the list, because ${waiting === 1 ? "it" : "they"} may already exist.`);
  }
  const kept = fresh.filter((item) => item.kept).length;
  if (fresh.length === 0) return parts.join(" ");
  if (kept === fresh.length) parts.push("Untick anything you'd rather leave out.");
  else if (fresh.some((item) => item.problem)) parts.push(`We left ${fresh.length - kept} unticked and say why beside ${fresh.length - kept === 1 ? "it" : "each"}. Change anything you like.`);
  else if (kept === 0) parts.push(`We're not sure about ${fresh.length === 1 ? "it" : "them"}, so tick what you'd like to keep.`);
  else parts.push(`We ticked ${kept} and left out ${fresh.length - kept} we're not sure about. Change anything you like.`);
  return parts.join(" ");
}

const someNames = (titles: string[]) =>
  titles.slice(0, 3).map((title) => `“${title}”`).join(", ") + (titles.length > 3 ? ` and ${titles.length - 3} more` : "");

function finishedNews({ created, already, failed }: Extract<TaskChoicesAction, { type: "finished" }>): string {
  const parts: string[] = [];
  if (created.length > 0) parts.push(`Created ${countTasks(created.length)}: ${someNames(created)}.`);
  already.forEach((titles, place) => parts.push(`${someNames(titles)} had already been created, ${place}.`));
  if (already.size > 0) parts.push("You can change that under “Your tasks”.");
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
const NO_ANSWER_AGAIN = "It wasn't there when we checked, so we sent it again, and still didn't get a clear answer. Try again in a while, or change it first.";
const CANT_CHECK = "We couldn't check whether this one already exists, so we left it alone. Try again in a moment.";
const createdBefore = (createdAs: string, title: string) =>
  `This looks like ${createdAs === title ? "one you already created" : `“${createdAs}”, which you already created`}, so we left it out. Tick it if it's a separate task.`;
const LOOKALIKE = "This looks the same as one that may already exist, so we left it out for now. Tick it if it's a separate task.";
const leftoverOf = (title: string) =>
  `This was already created as “${title}”, before you changed it. Your version is still here: tick it to create it as a separate task.`;

/** Where a task that turned out to exist ended up, which may not be where the next ones are going. */
function whereItIs(task: Task, organizations: Pick<DashboardOrganization, "id" | "name">[]): string {
  const organization = organizations.find((one) => one.id === task.organizationId)?.name ?? "another organization";
  const email = emailOf(task);
  return `${task.organizationId ? `in ${organization}` : "without an organization"} and ${email ? `with ${email} as notify email` : "without a notify email"}`;
}
const emailOf = (task: Task) => task.deliveryChannels.find((channel) => channel.kind === "email")?.address ?? "";

/**
 * Creates every kept task, one after another so they stay in order. One that fails doesn't stop the
 * rest. One that was sent without an answer last time is looked for before it is sent again.
 */
export async function createKept(
  choices: TaskChoices,
  options: {
    organizationId: string | null;
    notifyEmail: string;
    organizations: Pick<DashboardOrganization, "id" | "name">[];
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
  const created: string[] = [];
  const already = new Map<string, string[]>();
  let failed = 0;
  const createdIds = () => [...choices.createdIds, ...made.map((task) => task.id)];
  const done = (item: TaskChoice, task: Task, leftover?: string) => {
    made.push(task);
    onCreated(task);
    dispatch({ type: "created", id: item.id, taskId: task.id, title: task.title, leftover });
  };
  const stuck = (item: TaskChoice, problem: string, unsure: TaskChoice["unsure"]) => {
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
      const sent = item.unsure;
      const spokenFor = new Set([...sent.knownTaskIds, ...createdIds()]);
      const existing = current.find(
        (task) =>
          !spokenFor.has(task.id) &&
          task.title === sent.title &&
          task.description === sent.description &&
          task.rawSourceDoc === item.doc,
      );
      if (existing) {
        const reworded = title !== sent.title || description !== sent.description;
        const asChosen = (existing.organizationId ?? null) === options.organizationId && emailOf(existing) === options.notifyEmail;
        if (reworded || !asChosen) {
          const place = whereItIs(existing, options.organizations);
          already.set(place, [...(already.get(place) ?? []), existing.title]);
        } else created.push(existing.title);
        done(item, existing, reworded ? leftoverOf(sent.title) : undefined);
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
        rawSourceDoc: item.doc,
        organizationId: options.organizationId,
        deliveryChannels: options.notifyEmail ? [{ kind: "email", address: options.notifyEmail }] : undefined,
      });
      created.push(task.title);
      done(item, task);
    } catch (e) {
      if (e instanceof TaskRefusedError) stuck(item, e.message, null);
      else stuck(item, item.unsure ? NO_ANSWER_AGAIN : NO_ANSWER, { title, description, knownTaskIds: options.knownTaskIds });
    }
  }
  dispatch({ type: "finished", created, already, failed });
  return made;
}
