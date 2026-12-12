/-
  Sourceful task and offer lifecycle, in core Lean 4 (no Mathlib).

  Source of truth for the states:
    shared/schema.ts        task_status = draft | open | completed | archived
                            matchmaking_proposal_status = pending | accepted | declined | expired
                            matchmaking_decision = wait | propose
    server/matchmaking/runner.ts   submit / accept / decline / rerun
    server/routes.ts (PUT /api/tasks/:id)   owner may set any status

  `V0` mirrors the code as written today, one request at a time.
  `V1` is the repaired design. Its invariants are proved below; the
  `V0` section holds concrete traces (checked by `decide`) that break them.
  Interleaved requests (races) are not in this file; see lean/check/explore.py.
-/
namespace Sourceful

/-- `task_status`. `open` is a Lean keyword, so it is `opened` here. -/
inductive TaskStatus where
  | draft | opened | completed | archived
  deriving DecidableEq, Repr

/-- `matchmaking_proposal_status`, plus `withdrawn` (new in V1: an accepted
    match released when the owner moves the task back to draft). -/
inductive OfferStatus where
  | pending | accepted | declined | expired | withdrawn
  deriving DecidableEq, Repr

abbrev User := Nat

structure Offer where
  candidate : User
  status : OfferStatus
  deriving DecidableEq, Repr

/-- One task and its offers, newest first (index 0 = latest proposal). -/
structure TaskState where
  owner : User
  status : TaskStatus
  assignee : Option User
  offers : List Offer
  deriving DecidableEq, Repr

/-- What a matchmaking module returns (`MatchmakingOutput.decision`). -/
inductive Decision where
  | wait
  | propose (u : User)
  deriving DecidableEq, Repr

def TaskState.init (owner : User) : TaskState := ⟨owner, .draft, none, []⟩

def acceptedCount (t : TaskState) : Nat :=
  t.offers.countP (fun o => decide (o.status = .accepted))

/-- Someone the runner must never propose: the owner, or anyone who declined. -/
def TaskState.blocked (t : TaskState) (u : User) : Bool :=
  decide (u = t.owner) || t.offers.any (fun o => decide (o.status = .declined ∧ o.candidate = u))

/-! ## V1: the repaired lifecycle -/
namespace V1

inductive Event where
  | submit (d : Decision)
  | accept
  | decline (d : Decision)
  | expire
  | setStatus (s : TaskStatus)
  deriving Repr

/-- Change 4: the runner, not the module, enforces exclusions. A bad proposal becomes wait. -/
def runMatch (t : TaskState) : Decision → TaskState
  | .wait => t
  | .propose u => if t.blocked u then t else { t with offers := ⟨u, .pending⟩ :: t.offers }

/-- Change 2/3: what an owner status change does to each offer. -/
def release (toDraft : Bool) (o : Offer) : Offer :=
  match o.status with
  | .pending => { o with status := .expired }
  | .accepted => if toDraft then { o with status := .withdrawn } else o
  | _ => o

/-- Change 5: only the newest offer can be live (a partial unique index in SQL). -/
def headPending (t : TaskState) : Bool :=
  match t.offers with
  | o :: _ => decide (o.status = .pending)
  | [] => false

def step (t : TaskState) : Event → Option TaskState
  | .submit d =>
      if t.status = .draft ∧ headPending t = false then some (runMatch t d) else none
  | .accept =>
      match t.offers with
      | o :: rest =>
        -- Change 1: accept only while the task is still a draft.
        if o.status = .pending ∧ t.status = .draft then
          some { t with status := .opened, assignee := some o.candidate,
                        offers := { o with status := .accepted } :: rest }
        else none
      | [] => none
  | .decline d =>
      match t.offers with
      | o :: rest =>
        if o.status = .pending ∧ t.status = .draft then
          some (runMatch { t with offers := { o with status := .declined } :: rest } d)
        else none
      | [] => none
  | .expire =>
      match t.offers with
      | o :: rest =>
        if o.status = .pending then
          some { t with offers := { o with status := .expired } :: rest }
        else none
      | [] => none
  | .setStatus s =>
      if s = t.status then none
      else some { t with status := s,
                         assignee := if s = .draft then none else t.assignee,
                         offers := t.offers.map (release (decide (s = .draft))) }

def run (t : TaskState) : List Event → Option TaskState
  | [] => some t
  | e :: es => (step t e).bind (fun t' => run t' es)

inductive Reachable : TaskState → Prop
  | init (owner : User) : Reachable (TaskState.init owner)
  | next {t t' : TaskState} (e : Event) : Reachable t → step t e = some t' → Reachable t'

/-- The invariant carried through every step. -/
structure Inv (t : TaskState) : Prop where
  pendingHead  : ∀ o ∈ t.offers.tail, o.status ≠ .pending
  acceptedHead : ∀ o ∈ t.offers.tail, o.status ≠ .accepted
  pendingDraft : ∀ o ∈ t.offers, o.status = .pending → t.status = .draft
  acceptedOff  : ∀ o ∈ t.offers, o.status = .accepted → t.status ≠ .draft
  noReoffer    : t.offers.Pairwise
                   (fun newer older => older.status = .declined → newer.candidate ≠ older.candidate)
  notOwner     : ∀ o ∈ t.offers, o.candidate ≠ t.owner

/-! ### Small lemmas -/

theorem release_candidate (b : Bool) (o : Offer) : (release b o).candidate = o.candidate := by
  rcases o with ⟨c, s⟩
  cases s <;> cases b <;> simp [release]

theorem release_ne_pending (b : Bool) (o : Offer) : (release b o).status ≠ .pending := by
  rcases o with ⟨c, s⟩
  cases s <;> cases b <;> simp [release]

theorem release_accepted (b : Bool) (o : Offer) (h : (release b o).status = .accepted) :
    o.status = .accepted ∧ b = false := by
  rcases o with ⟨c, s⟩
  cases s <;> cases b <;> simp [release] at h ⊢

theorem release_declined (b : Bool) (o : Offer) :
    (release b o).status = .declined ↔ o.status = .declined := by
  rcases o with ⟨c, s⟩
  cases s <;> cases b <;> simp [release]

theorem runMatch_owner (t : TaskState) (d : Decision) : (runMatch t d).owner = t.owner := by
  cases d with
  | wait => rfl
  | propose u => simp only [runMatch]; split <;> rfl

theorem noPending_of_headPending {t : TaskState} (hI : Inv t) (h : headPending t = false) :
    ∀ o ∈ t.offers, o.status ≠ .pending := by
  rcases t with ⟨own, st, asg, offers⟩
  cases offers with
  | nil => intro o ho; simp at ho
  | cons x rest =>
    intro o ho
    rcases List.mem_cons.mp ho with rfl | ho'
    · simpa [headPending] using h
    · exact hI.pendingHead o ho'

/-- Running the matchmaker on a draft with no live offer keeps the invariant. -/
theorem inv_runMatch {t : TaskState} (d : Decision) (hI : Inv t) (hd : t.status = .draft)
    (hp : ∀ o ∈ t.offers, o.status ≠ .pending) : Inv (runMatch t d) := by
  cases d with
  | wait => exact hI
  | propose u =>
    simp only [runMatch]
    by_cases hb : t.blocked u = true
    · rw [if_pos hb]; exact hI
    · rw [if_neg hb]
      have hnd : ¬ (u = t.owner) ∧
          ∀ o ∈ t.offers, ¬ (o.status = .declined ∧ o.candidate = u) := by
        simpa [TaskState.blocked] using hb
      obtain ⟨hown, hdec⟩ := hnd
      refine ⟨?_, ?_, ?_, ?_, ?_, ?_⟩
      · intro o ho; exact hp o ho
      · intro o ho h; exact hI.acceptedOff o ho h hd
      · intro _ _ _; exact hd
      · intro o ho h
        rcases List.mem_cons.mp ho with rfl | ho'
        · simp at h
        · exact hI.acceptedOff o ho' h
      · refine List.Pairwise.cons ?_ hI.noReoffer
        intro o ho hdecl heq
        exact hdec o ho ⟨hdecl, heq.symm⟩
      · intro o ho
        rcases List.mem_cons.mp ho with rfl | ho'
        · exact hown
        · exact hI.notOwner o ho'

/-! ### Every step keeps the invariant -/

theorem inv_step {t t' : TaskState} {e : Event} (hI : Inv t) (hs : step t e = some t') :
    Inv t' ∧ t'.owner = t.owner := by
  cases e with
  | submit d =>
    simp only [step] at hs
    split at hs
    · rename_i hg
      injection hs with hs
      subst hs
      exact ⟨inv_runMatch d hI hg.1 (noPending_of_headPending hI hg.2), runMatch_owner t d⟩
    · simp at hs
  | accept =>
    rcases t with ⟨own, st, asg, offers⟩
    cases offers with
    | nil => simp [step] at hs
    | cons o rest =>
      simp only [step] at hs
      split at hs
      · rename_i hg
        injection hs with hs
        subst hs
        obtain ⟨h1, h2⟩ :=
          List.pairwise_cons.mp (show List.Pairwise _ (o :: rest) from hI.noReoffer)
        refine ⟨⟨?_, ?_, ?_, ?_, ?_, ?_⟩, rfl⟩
        · exact fun x hx => hI.pendingHead x hx
        · exact fun x hx => hI.acceptedHead x hx
        · intro x hx hxp
          rcases List.mem_cons.mp hx with rfl | hx'
          · simp at hxp
          · exact absurd hxp (hI.pendingHead x hx')
        · intro _ _ _; simp
        · exact List.Pairwise.cons (fun b hb hbd => h1 b hb hbd) h2
        · intro x hx
          rcases List.mem_cons.mp hx with rfl | hx'
          · exact hI.notOwner o (by simp)
          · exact hI.notOwner x (by simp [hx'])
      · simp at hs
  | decline d =>
    rcases t with ⟨own, st, asg, offers⟩
    cases offers with
    | nil => simp [step] at hs
    | cons o rest =>
      simp only [step] at hs
      split at hs
      · rename_i hg
        injection hs with hs
        subst hs
        obtain ⟨h1, h2⟩ :=
          List.pairwise_cons.mp (show List.Pairwise _ (o :: rest) from hI.noReoffer)
        have hI1 : Inv { (⟨own, st, asg, o :: rest⟩ : TaskState) with
                         offers := { o with status := .declined } :: rest } := by
          refine ⟨?_, ?_, ?_, ?_, ?_, ?_⟩
          · exact fun x hx => hI.pendingHead x hx
          · exact fun x hx => hI.acceptedHead x hx
          · intro _ _ _; exact hg.2
          · intro x hx hxa
            rcases List.mem_cons.mp hx with rfl | hx'
            · simp at hxa
            · exact hI.acceptedOff x (by simp [hx']) hxa
          · exact List.Pairwise.cons (fun b hb hbd => h1 b hb hbd) h2
          · intro x hx
            rcases List.mem_cons.mp hx with rfl | hx'
            · exact hI.notOwner o (by simp)
            · exact hI.notOwner x (by simp [hx'])
        have hnp : ∀ x ∈ ({ o with status := .declined } :: rest), x.status ≠ .pending := by
          intro x hx
          rcases List.mem_cons.mp hx with rfl | hx'
          · simp
          · exact hI.pendingHead x hx'
        exact ⟨inv_runMatch d hI1 hg.2 hnp, runMatch_owner _ d⟩
      · simp at hs
  | expire =>
    rcases t with ⟨own, st, asg, offers⟩
    cases offers with
    | nil => simp [step] at hs
    | cons o rest =>
      simp only [step] at hs
      split at hs
      · injection hs with hs
        subst hs
        obtain ⟨h1, h2⟩ :=
          List.pairwise_cons.mp (show List.Pairwise _ (o :: rest) from hI.noReoffer)
        refine ⟨⟨?_, ?_, ?_, ?_, ?_, ?_⟩, rfl⟩
        · exact fun x hx => hI.pendingHead x hx
        · exact fun x hx => hI.acceptedHead x hx
        · intro x hx hxp
          rcases List.mem_cons.mp hx with rfl | hx'
          · simp at hxp
          · exact absurd hxp (hI.pendingHead x hx')
        · intro x hx hxa
          rcases List.mem_cons.mp hx with rfl | hx'
          · simp at hxa
          · exact hI.acceptedOff x (by simp [hx']) hxa
        · exact List.Pairwise.cons (fun b hb hbd => h1 b hb hbd) h2
        · intro x hx
          rcases List.mem_cons.mp hx with rfl | hx'
          · exact hI.notOwner o (by simp)
          · exact hI.notOwner x (by simp [hx'])
      · simp at hs
  | setStatus s =>
    rcases t with ⟨own, st, asg, offers⟩
    simp only [step] at hs
    split at hs
    · simp at hs
    · injection hs with hs
      subst hs
      cases offers with
      | nil =>
        refine ⟨⟨?_, ?_, ?_, ?_, List.Pairwise.nil, ?_⟩, rfl⟩ <;> simp
      | cons a rest =>
        refine ⟨⟨?_, ?_, ?_, ?_, ?_, ?_⟩, rfl⟩
        · intro x hx
          obtain ⟨y, _, rfl⟩ := List.mem_map.mp hx
          exact release_ne_pending _ y
        · intro x hx hxa
          obtain ⟨y, hy, rfl⟩ := List.mem_map.mp hx
          exact hI.acceptedHead y hy (release_accepted _ y hxa).1
        · intro x hx hxp
          obtain ⟨y, _, rfl⟩ := List.mem_map.mp hx
          exact absurd hxp (release_ne_pending _ y)
        · intro x hx hxa
          obtain ⟨y, _, rfl⟩ := List.mem_map.mp hx
          have hb := (release_accepted _ y hxa).2
          simpa using hb
        · refine List.pairwise_map.mpr (List.Pairwise.imp (fun h hd => ?_) hI.noReoffer)
          rw [release_candidate, release_candidate]
          exact h ((release_declined _ _).mp hd)
        · intro x hx
          obtain ⟨y, hy, rfl⟩ := List.mem_map.mp hx
          rw [release_candidate]
          exact hI.notOwner y hy

theorem inv_init (owner : User) : Inv (TaskState.init owner) :=
  ⟨by simp [TaskState.init], by simp [TaskState.init], by simp [TaskState.init],
   by simp [TaskState.init], List.Pairwise.nil, by simp [TaskState.init]⟩

theorem inv_reachable {t : TaskState} (h : Reachable t) : Inv t := by
  induction h with
  | init owner => exact inv_init owner
  | next e _ hs ih => exact (inv_step ih hs).1

/-! ### The three properties -/

/-- 1. A task never has two accepted offers. -/
theorem at_most_one_accepted {t : TaskState} (h : Reachable t) : acceptedCount t ≤ 1 := by
  have hI := inv_reachable h
  rcases t with ⟨own, st, asg, offers⟩
  cases offers with
  | nil => simp [acceptedCount]
  | cons o rest =>
    have h0 : rest.countP (fun x => decide (x.status = .accepted)) = 0 := by
      rw [List.countP_eq_zero]
      intro x hx
      simpa using hI.acceptedHead x hx
    show (o :: rest).countP _ ≤ 1
    rw [List.countP_cons, h0, Nat.zero_add]
    split <;> decide

/-- 2. Nobody gets an offer on a task after declining one: no declined offer
    has a newer offer to the same person. -/
theorem no_reoffer_after_decline {t : TaskState} (h : Reachable t) :
    t.offers.Pairwise
      (fun newer older => older.status = .declined → newer.candidate ≠ older.candidate) :=
  (inv_reachable h).noReoffer

/-- Bonus: the owner is never offered their own task. -/
theorem owner_never_offered {t : TaskState} (h : Reachable t) :
    ∀ o ∈ t.offers, o.candidate ≠ t.owner :=
  (inv_reachable h).notOwner

/-- 3a. Wait leaves the task exactly as it was. -/
theorem runMatch_wait (t : TaskState) : runMatch t .wait = t := rfl

/-- 3b. Wait is always an allowed answer: whenever the system would take some
    matchmaker decision on submit, it takes wait, and nothing changes. -/
theorem wait_always_valid {t t' : TaskState} (d : Decision) (hs : step t (.submit d) = some t') :
    step t (.submit .wait) = some t := by
  simp only [step] at hs ⊢
  split at hs
  · rename_i hg
    rw [if_pos hg]
    rfl
  · simp at hs

/-- 3c. Wait never strands a task: after a decline answered with wait,
    the owner can submit again. -/
theorem submit_enabled_after_decline_wait {t t' : TaskState} (hs : step t (.decline .wait) = some t') :
    ∃ t'', step t' (.submit .wait) = some t'' := by
  rcases t with ⟨own, st, asg, offers⟩
  cases offers with
  | nil => simp [step] at hs
  | cons o rest =>
    simp only [step] at hs
    split at hs
    · rename_i hg
      injection hs with hs
      subst hs
      refine ⟨?_, ?_⟩
      rotate_left
      simp only [step]
      rw [if_pos ⟨hg.2, by simp [headPending, runMatch]⟩]
    · simp at hs

end V1

/-! ## V0: the code as written today (one request at a time) -/
namespace V0

inductive Event where
  | submit (d : Decision)
  | accept (i : Nat)
  | decline (i : Nat) (d : Decision)
  | expire (i : Nat)
  | setStatus (s : TaskStatus)
  deriving Repr

/-- runner.ts trusts the module to skip declined people and the owner (rules-v0.1 does). -/
def runMatch (t : TaskState) : Decision → TaskState
  | .wait => t
  | .propose u => { t with offers := ⟨u, .pending⟩ :: t.offers }

def hasPending (t : TaskState) : Bool := t.offers.any (fun o => decide (o.status = .pending))

def step (t : TaskState) : Event → Option TaskState
  -- submitTaskForMatching: draft and no pending proposal
  | .submit d =>
      if t.status = .draft ∧ hasPending t = false then some (runMatch t d) else none
  -- acceptMatchProposal: checks the offer is pending, never checks the task status
  | .accept i =>
      match t.offers[i]? with
      | some o =>
        if o.status = .pending then
          some { t with status := .opened, assignee := some o.candidate,
                        offers := t.offers.set i { o with status := .accepted } }
        else none
      | none => none
  -- declineMatchProposal: marks declined, reruns only if the task is a draft
  | .decline i d =>
      match t.offers[i]? with
      | some o =>
        if o.status = .pending then
          let t1 := { t with offers := t.offers.set i { o with status := .declined } }
          some (if t.status = .draft then runMatch t1 d else t1)
        else none
      | none => none
  -- accept on an expired offer, or the demo reset
  | .expire i =>
      match t.offers[i]? with
      | some o =>
        if o.status = .pending then
          some { t with offers := t.offers.set i { o with status := .expired } }
        else none
      | none => none
  -- PUT /api/tasks/:id: any status, offers untouched, assignee kept
  | .setStatus s => some { t with status := s }

def run (t : TaskState) : List Event → Option TaskState
  | [] => some t
  | e :: es => (step t e).bind (fun t' => run t' es)

/-- Accept, owner moves the task back to draft, resubmit, accept again. -/
def twoAccepted : List Event :=
  [.submit (.propose 1), .accept 0, .setStatus .draft, .submit (.propose 2), .accept 0]

/-- Property 1 fails in V0: two accepted offers on one task. -/
example : (run (TaskState.init 0) twoAccepted).map acceptedCount = some 2 := by decide

/-- The same steps in V1 end with one accepted offer (the first is withdrawn). -/
example : (V1.run (TaskState.init 0)
    [.submit (.propose 1), .accept, .setStatus .draft, .submit (.propose 2), .accept]).map
      acceptedCount = some 1 := by decide

/-- An offer still pending when the owner archives (or completes) the task can be
    accepted, and that reopens the task with a new assignee. -/
def reopenArchived : List Event :=
  [.submit (.propose 1), .setStatus .archived, .accept 0]

example : (run (TaskState.init 0) reopenArchived).map (·.status) = some .opened := by decide

/-- In V1 archiving expires the offer, so the accept is refused. -/
example : V1.run (TaskState.init 0) [.submit (.propose 1), .setStatus .archived, .accept] = none := by
  decide

/-- V0 trusts the module: a module that proposes someone who declined gets through. -/
example : (run (TaskState.init 0)
    [.submit (.propose 1), .decline 0 (.propose 1)]).map (·.offers.length) = some 2 := by decide

/-- V1's runner turns that proposal into wait. -/
example : (V1.run (TaskState.init 0)
    [.submit (.propose 1), .decline (.propose 1)]).map (·.offers.length) = some 1 := by decide

end V0
end Sourceful
