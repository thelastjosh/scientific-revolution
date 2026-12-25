import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AgentOffer, AgentOfferEntry, AgentOfferStatus, TaskAgentState } from "@shared/agent-offer";
import type { Task } from "@shared/network-feed";
import { toast } from "@/hooks/use-toast";
import {
  decideOnAgentOffer,
  fetchTaskAgent,
  offerTaskToAgent,
  type AgentOfferDecision,
} from "@/lib/agent-offer-api";
import { cn } from "@/lib/utils";

const OPEN: AgentOfferStatus[] = ["offered", "working", "review"];

const ENTRY_LABEL: Record<AgentOfferEntry["kind"], string> = {
  accept: "The agent took the task",
  decline: "The agent turned the task down",
  progress: "Progress",
  result: "Result",
  return: "You sent it back",
};

const when = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });

function statusLine(offer: AgentOffer): string {
  switch (offer.status) {
    case "offered": return `Offered. The agent has until ${when(offer.answerBy)} to answer.`;
    case "working": return "The agent is working on it.";
    case "review": return "The agent sent a result. It waits for you: the task is only complete when you accept it.";
    case "done": return "You accepted the result. The agent is finished with this task.";
    case "declined": return "The agent turned this down.";
    case "withdrawn": return "You withdrew the offer. The agent can't send anything more about it.";
    case "undelivered": return "We couldn't reach the agent, so the last offer is closed.";
    case "expired": return "The agent didn't answer in time.";
    case "stopped": return "The task was finished or moved, so the agent can't send anything more about it.";
  }
}

/** Lets a task's owner hire their organization's agent for it. Shows nothing where there is no agent. */
export function AgentOfferPanel({ task, actionButtonClass }: { task: Task; actionButtonClass: string }) {
  const queryClient = useQueryClient();
  const [note, setNote] = useState("");
  // Saving the task can change whether it can be offered.
  const queryKey = ["task-agent", task.id, task.updatedAt];

  const query = useQuery({
    queryKey,
    queryFn: () => fetchTaskAgent(task.id),
    placeholderData: (previous: TaskAgentState | undefined) => previous,
    refetchInterval: (q) => (["offered", "working"].includes(q.state.data?.offer?.status ?? "") ? 10_000 : false),
  });

  const act = useMutation({
    mutationFn: (decision: AgentOfferDecision | null) =>
      decision ? decideOnAgentOffer(task.id, decision) : offerTaskToAgent(task.id),
    onSuccess: (state, decision) => {
      queryClient.setQueryData(queryKey, state);
      if (decision?.decision === "return") setNote("");
      if (decision?.decision === "accept") void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (e: Error) => {
      void queryClient.invalidateQueries({ queryKey: ["task-agent", task.id] });
      toast({ title: "That didn't work", description: e.message, variant: "destructive" });
    },
  });

  const state = query.data;
  const offer = state?.offer;
  if (!state || (!state.hasAgent && !offer)) return null;

  const button = cn(actionButtonClass, "px-3 py-1.5 text-xs uppercase tracking-wider");
  const resultId = offer?.log.filter((e) => e.kind === "result").at(-1)?.messageId;

  return (
    <div className="border border-border p-3 space-y-3" data-testid="agent-offer-panel">
      <p className="text-xs uppercase tracking-widest text-muted-foreground">Your organization's agent</p>

      {offer ? (
        <>
          <p className="text-xs leading-relaxed" role="status">{statusLine(offer)}</p>
          <details className="text-[11px] text-muted-foreground">
            <summary className="cursor-pointer">What the agent was given</summary>
            <p className="mt-1 whitespace-pre-wrap break-words">{offer.title}</p>
            <p className="mt-1 whitespace-pre-wrap break-words">{offer.description}</p>
          </details>
          {offer.log.length > 0 ? (
            <ol className="space-y-2">
              {offer.log.map((entry, i) => (
                <li key={i} className="border-l border-border pl-3 space-y-1">
                  <p className="text-[10px] text-muted-foreground">
                    {ENTRY_LABEL[entry.kind]} · {when(entry.at)}
                  </p>
                  {entry.text ? (
                    <p className="text-xs leading-relaxed whitespace-pre-wrap break-words max-h-80 overflow-y-auto">
                      {entry.text}
                    </p>
                  ) : null}
                </li>
              ))}
            </ol>
          ) : null}
        </>
      ) : null}

      {offer?.status === "review" && resultId ? (
        <div className="space-y-2">
          <button
            type="button"
            disabled={act.isPending}
            onClick={() => act.mutate({ decision: "accept", offerId: offer.id, resultId })}
            className={button}
          >
            Accept and complete the task
          </button>
          <label className="block space-y-1">
            <span className="text-[10px] uppercase tracking-widest text-muted-foreground">
              Or say what to change. The agent will read this note.
            </span>
            <textarea
              rows={3}
              maxLength={2000}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="w-full border border-border bg-transparent px-3 py-2 text-xs"
            />
          </label>
          <button
            type="button"
            disabled={act.isPending || !note.trim()}
            onClick={() => act.mutate({ decision: "return", offerId: offer.id, resultId, note })}
            className={button}
          >
            Send back
          </button>
        </div>
      ) : null}

      {offer && OPEN.includes(offer.status) ? (
        <button
          type="button"
          disabled={act.isPending}
          onClick={() => act.mutate({ decision: "withdraw", offerId: offer.id })}
          className={button}
        >
          Withdraw the offer
        </button>
      ) : null}

      {state.blocked === null ? (
        <div className="space-y-2">
          <p className="text-[11px] text-muted-foreground leading-relaxed">
            The agent will get this task's saved title and description, and nothing else: no names, addresses,
            source document or history. If either holds something you'd rather not share, change it first.
          </p>
          <button type="button" disabled={act.isPending} onClick={() => act.mutate(null)} className={button}>
            {act.isPending ? "Offering…" : offer ? "Offer it again" : "Offer to the agent"}
          </button>
        </div>
      ) : null}
    </div>
  );
}
