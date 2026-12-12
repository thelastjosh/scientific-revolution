# Lean model of the task and offer lifecycle

First building block for checking Sourceful's rules in Lean before anything
expensive runs. Core Lean 4 only (no Mathlib).

- `Sourceful/Lifecycle.lean`: states from `shared/schema.ts`, two step functions
  - `V0`: the code before the Dec 12 fixes (`server/matchmaking/runner.ts`, `PUT /api/tasks/:id`)
  - `V1`: the repaired design, with proofs of the three properties
- `Sourceful/Matching.lean`: the matching rule rules-v0.1, with proofs (see the last section)
- `check/explore.py`: bounded exhaustive check of the same models, including
  two requests overlapping (races). Run: `python3 -I lean/check/explore.py`

**Status (Dec 12, 2026): checked.** `lake build` passes on Lean v4.24.0 with no
`sorry` and no warnings. The GitHub workflow `.github/workflows/lean.yml` builds
`lean/` and runs the Python check on every push that touches it. The first build
had one error (a witness placeholder in `submit_enabled_after_decline_wait`),
fixed in one edit; every other proof and `decide` example checked as written.

## Properties

1. A task never has two accepted offers (`at_most_one_accepted`).
2. Nobody gets a new offer on a task they declined (`no_reoffer_after_decline`).
3. Wait is always a valid matchmaker answer: it changes nothing, it is accepted
   whenever any answer is, and it never strands a task (`wait_always_valid`,
   `submit_enabled_after_decline_wait`).

## What broke in V0 (the code before the fixes)

Shortest traces from `check/explore.py` (depth 11, users 1 and 2, owner 0).

| # | Finding | Needs a race? | Code |
|---|---------|---------------|------|
| A | Owner archives or completes a task while an offer is pending; the candidate clicks Accept within 7 days; the task flips back to `open` with them assigned and a handoff email goes out. | No | `acceptMatchProposal` never checks `task.status`; `PUT /api/tasks/:id` leaves proposals pending |
| B | Accept, owner sets the task back to `draft`, resubmit, second person accepts: two accepted offers, assignee overwritten. Property 1 fails. | No | same, plus reopening keeps the old assignee and accepted row |
| C | Double-click "submit for matching": both requests pass the "no pending proposal" check and both insert, so the same person gets two offers; accepting both gives two accepted rows. | Yes | check-then-insert in `submitTaskForMatching`, no unique index |
| D | Accept and decline on the same offer at once (the email link auto-posts on page load, plus a button click or second tab): the task ends assigned to someone whose offer reads `declined`, or the decline reruns and a second person is offered a task that is already taken. | Yes | both handlers read `status = pending`, then write unconditionally |
| E | An offer past its 7-day expiry stays `pending` until someone clicks Accept. Until then `submit` returns 409 and the task is stuck. | No | `getPendingProposal` ignores `expiresAt`; `declineMatchProposal` never checks it |
| F | Property 2 holds only because `rules-v0.1` filters declined users itself. The runner passes `excludedUserIds` and trusts the module. | No | `runMatchmakingForTask` |

Property 3 holds in V0: a wait run only appends a `matchmaking_runs` row.

## Definition changes (V0 to V1), each forced by a failed property

1. Accept requires the task to still be `draft` (fixes A, B).
2. Any owner status change expires pending offers (fixes A).
3. Moving a task back to `draft` clears the assignee and marks the accepted offer
   `withdrawn`, a new status (fixes B; keeps history honest).
4. The runner turns a proposal for the owner or a declined person into wait (fixes F).
5. At most one live offer per task, enforced by the database (fixes C).

## Fixes in the app code (Dec 12, 2026)

The code now follows V1. Every write locks the task row first, then its offers,
so the handlers cannot interleave or deadlock.

| Change | Fixes | Where |
|--------|-------|-------|
| Accept runs in one transaction: offer must be pending and unexpired, task must still be `draft`. Otherwise 400, 410 or 409, and nothing changes. | A, B, D | `acceptMatchProposal` |
| Decline runs in one transaction with the same checks; it reruns only if the task is still `draft`. | D, E | `declineMatchProposal` |
| A new offer is created only inside a transaction that sees the task as `draft`; a partial unique index allows one live offer per task. | C | `createProposal`, migration 0014 |
| An owner status change expires live offers; moving back to `draft` also clears the assignee and marks the accepted offer `withdrawn`. | A, B | `PUT /api/tasks/:id`, `releaseTaskProposals` |
| Expired offers no longer count as live, and are shown as expired. | E | `getPendingProposal`, `proposalToSummary` |
| The runner turns a proposal for the owner or a decliner into wait. | F | `enforceExclusions` |

Migration `0014_matchmaking_lifecycle_fixes.sql` adds the `withdrawn` status,
expires stale and duplicate live offers, then creates the index. Migrations do
not run on deploy here: run `npm run db:migrate` against production before
deploying this code.

Checked on a scratch Postgres 16: the migration cleans up bad rows as intended,
and a race test (three parallel submits, accept against decline, double accept,
archive against accept, reopen and resubmit, expiry, repeated declines) passes
15 rounds three times. The same test fails on the old code (double accepts,
accept and decline both succeeding, stuck expired offers).

## The matching rule (rules-v0.1)

`Sourceful/Matching.lean` models `server/matchmaking/modules/rules-v0.1.ts`:
drop the owner and excluded people, rank by score, wait unless the top score
clears `MIN_SCORE` and beats the runner-up by `MIN_MARGIN`. Proved for any exact
scores with `0 < MIN_MARGIN ≤ MIN_SCORE`:

1. `propose_safe`: only a real candidate who is neither the owner nor excluded is proposed.
2. `propose_iff_clear_winner`: the rule proposes u exactly when u clears
   `MIN_SCORE` and beats every other eligible person by at least `MIN_MARGIN`.
   A tie at the top always waits.
3. `order_independent`: reordering the candidates never changes the decision.
4. `no_eligible_waits`: with nobody eligible the rule waits.

`check/rules_check.ts` runs the real module on 278,216 inputs (every pair of
people for small tasks, plus random groups with the owner and decliners mixed
in) and compares it with the proved rule computed in exact fractions. CI runs it.

**Finding G (fixed Dec 12).** The module compared floating point scores. When
the margin was exactly 0.03 (for example 0.35 against 0.32, or 0.20 against
0.08 plus the 0.15 org boost), `top - second` came out as 0.0299... and the
module waited where the rule says propose: 34 of the checked inputs. Scores are
now exact fractions, and the checker finds no disagreements. The benchmark
fixtures give the same answers as before.

**Finding H (fixed Dec 12).** The org boost (0.15) is above `MIN_SCORE`
(0.12), so someone with no skill overlap at all was proposed if they were the
only member of the task's organization and nobody else scored 0.03 more. The
boost now counts only when there is some skill overlap. `propose_has_skill`
proves nobody with zero overlap is ever proposed, for any boost, and
`rules_check.ts` checks the same on the real code (the old code fails 11,124 of
its 278,216 cases). The benchmark answers did not change. Someone with a tiny
overlap can still be lifted past others by the boost.
