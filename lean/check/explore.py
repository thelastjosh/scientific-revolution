"""Bounded exhaustive check of the Sourceful offer lifecycle.

Mirrors lean/Sourceful/Lifecycle.lean. Two models:
  v0 = server/matchmaking/runner.ts + PUT /api/tasks/:id as written today
       (each handler = read phase, then write phase, so requests can interleave)
  v1 = the fixed design (each handler atomic, guards from the Lean model)
Explores every interleaving up to DEPTH steps and reports the shortest
trace that breaks each invariant.

Usage: python3 -I lean/check/explore.py
"""
from collections import deque

OWNER, USERS = 0, (1, 2)
DEPTH = 11
MAX_INFLIGHT = 2
STATUSES = ("draft", "open", "completed", "archived")


def eligible(offers, owner=OWNER):
    declined = {c for c, s in offers if s == "declined"}
    return [u for u in USERS if u != owner and u not in declined]


# state = (status, assignee, offers, inflight, flags)
#   offers: tuple of (candidate, status), oldest first (index = proposal id)
#   inflight: tuple of pending request phases, e.g. ("accept", i)
#   flags: frozenset of invariant violations seen on the way

def run(offers, decision, flags, sanitize):
    """Matchmaker run: decision is None (wait) or a user id."""
    if decision is None:
        return offers, flags
    if decision in {c for c, s in offers if s == "declined"} or decision == OWNER:
        if sanitize:
            return offers, flags  # v1: runner turns a bad proposal into wait
        flags = flags | {"I2 re-offer after decline"}
    return offers + ((decision, "pending"),), flags


def decisions(offers):
    # Any module that respects exclusions (rules-v0.1 does): wait or an eligible user.
    return [None] + eligible(offers)


def set_offer(offers, i, st):
    return offers[:i] + ((offers[i][0], st),) + offers[i + 1:]


def succ_v0(state):
    status, assignee, offers, inflight, flags = state
    out = []
    pend = [i for i, (_, s) in enumerate(offers) if s == "pending"]
    # --- start a request (read phase) ---
    if len(inflight) < MAX_INFLIGHT:
        if status == "draft" and not pend:
            out.append(("submit:read", (status, assignee, offers, inflight + (("submit",),), flags)))
        for i in pend:
            out.append((f"accept#{i}:read", (status, assignee, offers, inflight + (("accept", i),), flags)))
            out.append((f"decline#{i}:read", (status, assignee, offers, inflight + (("decline", i),), flags)))
    # --- finish a request (write phase), using the stale read ---
    for k, op in enumerate(inflight):
        rest = inflight[:k] + inflight[k + 1:]
        if op[0] == "submit":
            for d in decisions(offers):
                o2, f2 = run(offers, d, flags, sanitize=False)
                out.append((f"submit:write({d})", (status, assignee, o2, rest, f2)))
        elif op[0] == "accept":
            i = op[1]
            f2 = flags
            if status in ("completed", "archived"):
                f2 = f2 | {"accept reopens a closed task"}
            o2 = set_offer(offers, i, "accepted")
            out.append((f"accept#{i}:write", ("open", offers[i][0], o2, rest, f2)))
        elif op[0] == "decline":
            i = op[1]
            o2 = set_offer(offers, i, "declined")
            if status == "draft":
                for d in decisions(o2):
                    o3, f3 = run(o2, d, flags, sanitize=False)
                    out.append((f"decline#{i}:write+rerun({d})", (status, assignee, o3, rest, f3)))
            else:
                out.append((f"decline#{i}:write", (status, assignee, o2, rest, flags)))
    # --- atomic events ---
    for i in pend:
        out.append((f"expire#{i}", (status, assignee, set_offer(offers, i, "expired"), inflight, flags)))
    for s in STATUSES:
        if s != status:
            out.append((f"owner sets {s}", (s, assignee, offers, inflight, flags)))
    return out


def succ_v1(state):
    status, assignee, offers, inflight, flags = state
    out = []
    pend = [i for i, (_, s) in enumerate(offers) if s == "pending"]
    if status == "draft" and not pend:
        for d in [None] + list(USERS):  # module may propose anyone; runner sanitizes
            o2, f2 = run(offers, d, flags, sanitize=True)
            out.append((f"submit({d})", (status, assignee, o2, inflight, f2)))
    for i in pend:
        if status == "draft":  # guarded conditional update in one transaction
            out.append((f"accept#{i}", ("open", offers[i][0], set_offer(offers, i, "accepted"), inflight, flags)))
            o2 = set_offer(offers, i, "declined")
            for d in [None] + list(USERS):
                o3, f3 = run(o2, d, flags, sanitize=True)
                out.append((f"decline#{i}+rerun({d})", (status, assignee, o3, inflight, f3)))
        out.append((f"expire#{i}", (status, assignee, set_offer(offers, i, "expired"), inflight, flags)))
    for s in STATUSES:
        if s == status:
            continue
        o2 = tuple((c, "expired") if st == "pending" else (c, st) for c, st in offers)
        a2 = assignee
        if s == "draft":  # reopening releases the previous match
            o2 = tuple((c, "withdrawn") if st == "accepted" else (c, st) for c, st in o2)
            a2 = None
        out.append((f"owner sets {s}", (s, a2, o2, inflight, flags)))
    return out


def violations(state):
    status, assignee, offers, inflight, flags = state
    v = set(flags)
    if sum(1 for _, s in offers if s == "accepted") > 1:
        v.add("I1 two accepted offers")
    if sum(1 for _, s in offers if s == "pending") > 1:
        v.add("two live offers at once")
    if assignee is not None and status == "open":
        mine = [s for c, s in offers if c == assignee]
        if mine and mine[-1] == "declined":
            v.add("assigned to someone whose offer reads declined")
    if any(s == "pending" for _, s in offers) and status != "draft":
        v.add("live offer on a task that is not draft")
    return v


def explore(succ, name):
    init = ("draft", None, (), (), frozenset())
    seen, q, found = {init: None}, deque([(init, 0)]), {}
    while q:
        s, d = q.popleft()
        for v in violations(s):
            if v not in found:
                trace, cur = [], s
                while seen[cur] is not None:
                    prev, label = seen[cur]
                    trace.append(label)
                    cur = prev
                found[v] = list(reversed(trace))
        if d == DEPTH:
            continue
        for label, t in succ(s):
            if t not in seen:
                seen[t] = (s, label)
                q.append((t, d + 1))
    print(f"== {name}: {len(seen)} states, depth {DEPTH}")
    if not found:
        print("   no violations")
    for v, tr in sorted(found.items()):
        print(f"   {v}:\n      " + " -> ".join(tr))
    return found


if __name__ == "__main__":
    MAX_INFLIGHT = 1
    explore(succ_v0, "v0, one request at a time")
    MAX_INFLIGHT = 2
    explore(succ_v0, "v0, two requests can overlap")
    explore(succ_v1, "v1 (fixed design)")
