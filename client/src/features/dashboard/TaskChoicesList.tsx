import { useEffect, useRef, useState, type Dispatch } from "react";
import { Plus } from "lucide-react";
import type { Task } from "@shared/network-feed";
import { createTask, fetchDashboard, type DashboardOrganization } from "@/lib/dashboard-api";
import { useAuth } from "@/features/auth/auth-context";
import { cn } from "@/lib/utils";
import {
  CONFIDENCE_WORDS,
  MAX_DESCRIPTION,
  MAX_TITLE,
  countTasks,
  createKept,
  keptOnes,
  looksLikeEmail,
  sourceText,
  type TaskChoice,
  type TaskChoices,
  type TaskChoicesAction,
} from "./task-choices";

const SMALL_CAPS = "text-[10px] uppercase tracking-widest text-muted-foreground";
const FIELD = "w-full border border-border bg-transparent px-2 py-2 text-xs";
const EMAIL_NEWS = "That notify email doesn't look right. Fix it or leave it empty, then create the tasks.";

type TaskChoicesListProps = {
  choices: TaskChoices;
  dispatch: Dispatch<TaskChoicesAction>;
  /** A new document is being read, and its tasks are about to replace these. */
  busy: boolean;
  organizations: DashboardOrganization[];
  organizationId: string;
  onOrganizationChange: (id: string) => void;
  notifyEmail: string;
  onNotifyEmailChange: (email: string) => void;
  knownTaskIds: string[];
  onCreated: (task: Task) => void;
  onOnlyOneCreated: (task: Task) => void;
  /** Load the tasks again: one that may already exist was let go without finding out. */
  onRefreshTasks: () => void;
  actionButtonClass: string;
};

/** Every task found in a document: keep it, leave it out or change it, then create the kept ones together. */
export function TaskChoicesList(props: TaskChoicesListProps) {
  const { choices, dispatch, organizationId, onOrganizationChange, actionButtonClass } = props;
  const { refresh } = useAuth();
  const newsRef = useRef<HTMLParagraphElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const shownNews = useRef(choices.news);
  const kept = keptOnes(choices).length;
  const notifyEmail = props.notifyEmail.trim();
  const emailIsWrong = notifyEmail !== "" && !looksLikeEmail(notifyEmail);

  // The button someone pressed may be gone by now. Rather than drop them at the top of the page,
  // take them to what just happened.
  useEffect(() => {
    if (shownNews.current === choices.news) return;
    shownNews.current = choices.news;
    if (document.activeElement === document.body) newsRef.current?.focus();
  }, [choices.news]);

  // The organization we start with depends on the person's role. Once it's shown beside their tasks it
  // stays, so a new role can't change it under them.
  const hasTasks = choices.items.length > 0;
  useEffect(() => {
    if (hasTasks) onOrganizationChange(organizationId);
  }, [hasTasks, organizationId, onOrganizationChange]);

  const create = async () => {
    if (emailIsWrong) {
      dispatch({ type: "say", news: EMAIL_NEWS });
      emailRef.current?.focus();
      return;
    }
    const made = await createKept(choices, {
      organizationId: organizationId || null,
      notifyEmail,
      organizations: props.organizations,
      knownTaskIds: props.knownTaskIds,
      create: (input) =>
        createTask(input).catch((e: unknown) => {
          // They may have been signed out. Then the page asks them to sign in again.
          void refresh();
          throw e;
        }),
      loadTasks: async () => (await fetchDashboard()).tasks,
      dispatch,
      onCreated: props.onCreated,
    });
    if (made.length === 1) props.onOnlyOneCreated(made[0]!);
  };

  const clear = () => {
    if (choices.items.some((item) => item.unsure)) props.onRefreshTasks();
    dispatch({ type: "clear" });
  };

  return (
    <div className={cn("space-y-3", choices.news && "border-t border-border pt-2")}>
      <p ref={newsRef} role="status" tabIndex={-1} className="text-xs break-words focus:outline-none">
        {choices.news}
      </p>
      {choices.items.length > 0 ? (
        <fieldset disabled={choices.creating || props.busy} className="min-w-0 space-y-3">
          <legend className={cn(SMALL_CAPS, "mb-2")}>Tasks we found</legend>
          <ul className="space-y-2">
            {choices.items.map((item) => (
              <ChoiceItem key={item.id} item={item} dispatch={dispatch} buttonClass={actionButtonClass} />
            ))}
          </ul>
          {props.organizations.length > 0 ? (
            <div className="space-y-1">
              <label className="block space-y-1">
                <span className={SMALL_CAPS}>Organization for all of them (optional)</span>
                <select
                  value={organizationId}
                  onChange={(e) => onOrganizationChange(e.target.value)}
                  aria-describedby="organization-help"
                  className={FIELD}
                >
                  <option value="">(none)</option>
                  {props.organizations.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              </label>
              <p id="organization-help" className="text-[11px] leading-relaxed text-muted-foreground">
                If you choose one, its coordinators can see when we send or get messages about these tasks. If it has a
                software agent, that may get the email replies. We only write to a notify email when there is an
                organization.
              </p>
            </div>
          ) : null}
          <label className="block space-y-1">
            <span className={SMALL_CAPS}>Notify email for all of them (optional)</span>
            <input
              ref={emailRef}
              type="email"
              value={props.notifyEmail}
              onChange={(e) => props.onNotifyEmailChange(e.target.value)}
              aria-invalid={emailIsWrong && choices.news === EMAIL_NEWS}
              placeholder="partner@example.com"
              className={cn(FIELD, "aria-invalid:border-destructive")}
            />
          </label>
          {choices.news && choices.items.length > 2 ? (
            // On a long list the news above is out of sight from here. Screen readers have heard it.
            <p aria-hidden className="text-xs break-words">
              {choices.news}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => void create()} disabled={kept === 0} className={actionButtonClass}>
              <Plus className="w-3 h-3 inline mr-1" aria-hidden />
              {choices.creating ? "Creating…" : `Create ${countTasks(kept)}`}
            </button>
            {kept === 0 && !choices.creating ? (
              <button type="button" onClick={clear} className={actionButtonClass}>
                Clear the list
              </button>
            ) : null}
          </div>
        </fieldset>
      ) : null}
    </div>
  );
}

function ChoiceItem({
  item,
  dispatch,
  buttonClass,
}: {
  item: TaskChoice;
  dispatch: Dispatch<TaskChoicesAction>;
  buttonClass: string;
}) {
  const [editing, setEditing] = useState(false);
  const id = `task-choice-${item.id}`;
  const title = item.title.trim() || "(no title yet)";
  const { assignee, due, confidence, reason, sourceLines } = item.found;

  return (
    <li className={cn("border p-3 space-y-2", item.kept ? "border-foreground/40" : "border-dashed border-border")}>
      <div className="flex items-start gap-2">
        <input
          type="checkbox"
          id={id}
          checked={item.kept}
          onChange={(e) => dispatch({ type: "keep", id: item.id, kept: e.target.checked })}
          aria-describedby={`${id}-why ${id}-problem`}
          className="mt-0.5 h-4 w-4 shrink-0 accent-foreground"
        />
        <label
          id={`${id}-name`}
          htmlFor={id}
          className={cn("min-w-0 flex-1 cursor-pointer text-sm break-words", !item.kept && "text-muted-foreground")}
        >
          {title}
        </label>
        <button
          type="button"
          onClick={() => setEditing(!editing)}
          aria-expanded={editing}
          aria-label={`${editing ? "Done editing" : "Edit"} ${title}`}
          className={cn(buttonClass, "shrink-0 px-2 py-1 text-[10px]")}
        >
          {editing ? "Done" : "Edit"}
        </button>
      </div>

      <div id={`${id}-why`} className="space-y-1 text-xs">
        <p>
          <span className={SMALL_CAPS}>
            {CONFIDENCE_WORDS[confidence]}
            {item.kept ? "" : ", left out"}
          </span>{" "}
          {reason}
        </p>
        {assignee || due ? (
          <p>{[assignee && `Who: ${assignee}`, due && `By when: ${due}`].filter(Boolean).join(" · ")}</p>
        ) : null}
      </div>
      {item.problem ? (
        <p id={`${id}-problem`} className="border-l-2 border-destructive pl-2 text-xs">
          {item.problem}
        </p>
      ) : null}

      {editing ? (
        <div role="group" aria-labelledby={`${id}-name`} className="space-y-2">
          <label className="block space-y-1">
            <span className={SMALL_CAPS}>Title</span>
            <input
              autoFocus
              value={item.title}
              maxLength={MAX_TITLE}
              onChange={(e) => dispatch({ type: "edit", id: item.id, title: e.target.value })}
              className={FIELD}
            />
          </label>
          <label className="block space-y-1">
            <span className={SMALL_CAPS}>Description</span>
            <textarea
              rows={5}
              value={item.description}
              maxLength={MAX_DESCRIPTION}
              onChange={(e) => dispatch({ type: "edit", id: item.id, description: e.target.value })}
              className={FIELD}
            />
          </label>
        </div>
      ) : item.description !== item.found.description ? (
        <p className="text-xs whitespace-pre-wrap break-words">{item.description}</p>
      ) : null}

      <SourceLines id={id} lines={sourceText(item.doc, sourceLines)} title={title} />
    </li>
  );
}

/** What the person pasted, word for word. A long passage starts folded. */
function SourceLines({ id, lines, title }: { id: string; lines: Array<{ line: number; text: string }>; title: string }) {
  const [unfolded, setUnfolded] = useState(false);
  const long = lines.length > 4 || lines.reduce((sum, { text }) => sum + text.length, 0) > 280;
  return (
    <div className="space-y-1">
      <p className={SMALL_CAPS}>From your document</p>
      <div id={`${id}-source`} className={cn("space-y-0.5 text-xs", long && !unfolded && "max-h-20 overflow-hidden")}>
        {lines.map(({ line, text }) => (
          <p key={line} className="flex gap-2">
            <span className="shrink-0 text-muted-foreground">
              <span className="sr-only">Line </span>
              {line}
            </span>
            <span className="min-w-0 break-words">{text}</span>
          </p>
        ))}
      </div>
      {long ? (
        <button
          type="button"
          onClick={() => setUnfolded(!unfolded)}
          aria-expanded={unfolded}
          aria-controls={`${id}-source`}
          aria-label={`${unfolded ? "Show less" : "Show all"} of the document text for ${title}`}
          className="text-[10px] underline underline-offset-2"
        >
          {unfolded ? "Show less" : "Show all"}
        </button>
      ) : null}
    </div>
  );
}
