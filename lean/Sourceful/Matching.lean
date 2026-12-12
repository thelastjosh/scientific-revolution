/-
  The matchmaking rule rules-v0.1, in core Lean 4 (no Mathlib).

  Source: server/matchmaking/modules/rules-v0.1.ts.
    eligible  = candidates minus the owner and excluded (declined) people
    score     = skill overlap (Jaccard) + org boost
    ranked    = eligible sorted by score, highest first (stable: ties keep input order)
    second    = score of ranked[1], or 0 when there is only one eligible person
    decision  = wait if top < MIN_SCORE or top - second < MIN_MARGIN, else propose top

  Scores here are exact natural numbers (for example thousandths). The code
  compared floating point numbers, which disagrees with the exact rule when the
  margin lands on the threshold; see lean/check/rules_check.ts.

  Proved below, for any scores and any thresholds with 0 < margin ≤ minScore:
    1. `propose_safe`: the proposed person is a candidate, not the owner, not excluded.
    2. `propose_iff_clear_winner`: the rule proposes u exactly when u has a
       score of at least minScore and beats every other eligible entry by at
       least margin. So a tie at the top always waits.
    3. `order_independent`: the order of the candidate list never changes the decision.
    4. `no_eligible_waits`: with nobody eligible the rule waits.
    5. `propose_has_skill`: with scores built from skill overlap plus the org
       boost, nobody with zero skill overlap is ever proposed, however large
       the boost. (Finding H: the code used to add the boost on its own.)
-/
namespace Sourceful.Matching

abbrev User := Nat

structure Cand where
  user : User
  score : Nat
  deriving DecidableEq, Repr

inductive Decision where
  | wait
  | propose (u : User)
  deriving DecidableEq, Repr

def eligible (owner : User) (excluded : List User) (cs : List Cand) : List Cand :=
  cs.filter (fun c => decide (c.user ≠ owner ∧ c.user ∉ excluded))

/-- First entry with the highest score (what a stable descending sort puts first). -/
def best (c : Cand) : List Cand → Cand
  | [] => c
  | d :: ds => best (if c.score < d.score then d else c) ds

/-- Highest score in a list, 0 when empty (`ranked[1]?.score ?? 0`). -/
def maxScore : List Cand → Nat
  | [] => 0
  | c :: cs => if c.score ≤ maxScore cs then maxScore cs else c.score

/-- The decision on the eligible list. `second` is the best of the rest. -/
def choose (minScore margin : Nat) : List Cand → Decision
  | [] => .wait
  | c :: cs =>
    let t := best c cs
    if t.score < minScore ∨ t.score < maxScore ((c :: cs).erase t) + margin then .wait
    else .propose t.user

def decideMatch (minScore margin : Nat) (owner : User) (excluded : List User)
    (cs : List Cand) : Decision :=
  choose minScore margin (eligible owner excluded cs)

/-- The declarative rule: some entry for u clears minScore and beats every other
    eligible entry by at least margin. -/
def Spec (minScore margin : Nat) (el : List Cand) (u : User) : Prop :=
  ∃ t ∈ el, t.user = u ∧ minScore ≤ t.score ∧ ∀ c ∈ el.erase t, c.score + margin ≤ t.score

/-! ### Lemmas about `best` and `maxScore` -/

theorem best_mem : ∀ (c : Cand) (l : List Cand), best c l ∈ c :: l
  | c, [] => by simp [best]
  | c, d :: ds => by
    simp only [best]
    by_cases hcd : c.score < d.score
    · rw [if_pos hcd]
      exact List.mem_cons_of_mem _ (best_mem d ds)
    · rw [if_neg hcd]
      rcases List.mem_cons.mp (best_mem c ds) with h | h
      · simp [h]
      · simp [h]

theorem best_max : ∀ (c : Cand) (l : List Cand), ∀ x ∈ c :: l, x.score ≤ (best c l).score
  | c, [], x, hx => by
    simp at hx
    subst hx
    simp [best]
  | c, d :: ds, x, hx => by
    simp only [best]
    by_cases hcd : c.score < d.score
    · rw [if_pos hcd]
      have ih := best_max d ds
      have hd := ih d (by simp)
      rcases List.mem_cons.mp hx with h | h
      · subst h; omega
      · rcases List.mem_cons.mp h with h' | h'
        · subst h'; exact hd
        · exact ih x (by simp [h'])
    · rw [if_neg hcd]
      have ih := best_max c ds
      have hc := ih c (by simp)
      rcases List.mem_cons.mp hx with h | h
      · subst h; exact hc
      · rcases List.mem_cons.mp h with h' | h'
        · subst h'; omega
        · exact ih x (by simp [h'])

theorem le_maxScore : ∀ {l : List Cand} {c : Cand}, c ∈ l → c.score ≤ maxScore l
  | [], _, h => by simp at h
  | d :: ds, c, h => by
    simp only [maxScore]
    rcases List.mem_cons.mp h with h' | h'
    · subst h'; split <;> omega
    · have := le_maxScore h'
      split <;> omega

theorem maxScore_add_le : ∀ {l : List Cand} {m s : Nat},
    (∀ c ∈ l, c.score + m ≤ s) → m ≤ s → maxScore l + m ≤ s
  | [], _, _, _, hm => by simp only [maxScore]; omega
  | d :: ds, m, s, h, hm => by
    have hd := h d (by simp)
    have ih := maxScore_add_le (l := ds) (fun c hc => h c (by simp [hc])) hm
    simp only [maxScore]
    split <;> omega

/-! ### The rule matches its declarative form -/

theorem spec_of_choose {m g : Nat} {el : List Cand} {u : User}
    (h : choose m g el = .propose u) : Spec m g el u := by
  cases el with
  | nil => simp [choose] at h
  | cons c cs =>
    simp only [choose] at h
    split at h
    · cases h
    · rename_i hcond
      injection h with hu
      unfold Spec
      refine ⟨best c cs, best_mem c cs, hu, by omega, fun x hx => ?_⟩
      have := le_maxScore hx
      omega

theorem choose_of_spec {m g : Nat} {el : List Cand} {u : User}
    (hg : 0 < g) (hgm : g ≤ m) (h : Spec m g el u) : choose m g el = .propose u := by
  cases el with
  | nil =>
    unfold Spec at h
    obtain ⟨t, ht, _⟩ := h
    simp at ht
  | cons c cs =>
    unfold Spec at h
    obtain ⟨t, ht, hu, hmin, hall⟩ := h
    have hb : best c cs = t := by
      apply Classical.byContradiction
      intro hne
      have hbmem : best c cs ∈ (c :: cs).erase t :=
        (List.mem_erase_of_ne hne).mpr (best_mem c cs)
      have h1 := hall _ hbmem
      have h2 := best_max c cs t ht
      omega
    have hmax := maxScore_add_le hall (by omega : g ≤ t.score)
    have hc : ¬(t.score < m ∨ t.score < maxScore ((c :: cs).erase t) + g) := by omega
    simp only [choose]
    rw [hb, if_neg hc, hu]

theorem spec_of_perm {m g : Nat} {l l' : List Cand} {u : User}
    (p : l.Perm l') (h : Spec m g l u) : Spec m g l' u := by
  unfold Spec at h ⊢
  obtain ⟨t, ht, hu, hmin, hall⟩ := h
  exact ⟨t, p.mem_iff.mp ht, hu, hmin, fun c hc => hall c ((p.erase t).mem_iff.mpr hc)⟩

theorem choose_perm {m g : Nat} (hg : 0 < g) (hgm : g ≤ m) {l l' : List Cand}
    (p : l.Perm l') : choose m g l = choose m g l' := by
  cases h : choose m g l with
  | propose u =>
    exact (choose_of_spec hg hgm (spec_of_perm p (spec_of_choose h))).symm
  | wait =>
    cases h' : choose m g l' with
    | wait => rfl
    | propose v =>
      have h2 := choose_of_spec hg hgm (spec_of_perm p.symm (spec_of_choose h'))
      rw [h] at h2
      cases h2

/-! ### The four properties -/

/-- 1. Only a real candidate who is neither the owner nor excluded is ever proposed. -/
theorem propose_safe {m g : Nat} {owner : User} {ex : List User} {cs : List Cand} {u : User}
    (h : decideMatch m g owner ex cs = .propose u) :
    (∃ c ∈ cs, c.user = u) ∧ u ≠ owner ∧ u ∉ ex := by
  unfold decideMatch at h
  have hs := spec_of_choose h
  unfold Spec at hs
  obtain ⟨t, ht, hu, _, _⟩ := hs
  unfold eligible at ht
  obtain ⟨h1, h2⟩ := List.mem_filter.mp ht
  simp only [decide_eq_true_eq] at h2
  subst hu
  exact ⟨⟨t, h1, rfl⟩, h2.1, h2.2⟩

/-- 2. A proposal happens exactly when there is a clear winner. -/
theorem propose_iff_clear_winner {m g : Nat} (hg : 0 < g) (hgm : g ≤ m)
    {owner : User} {ex : List User} {cs : List Cand} {u : User} :
    decideMatch m g owner ex cs = .propose u ↔ Spec m g (eligible owner ex cs) u :=
  ⟨spec_of_choose, choose_of_spec hg hgm⟩

/-- 3. Reordering the candidates never changes the decision. -/
theorem order_independent {m g : Nat} (hg : 0 < g) (hgm : g ≤ m)
    {owner : User} {ex : List User} {cs cs' : List Cand} (p : cs.Perm cs') :
    decideMatch m g owner ex cs = decideMatch m g owner ex cs' := by
  unfold decideMatch eligible
  exact choose_perm hg hgm (p.filter _)

/-- 4. Nobody eligible means wait. -/
theorem no_eligible_waits {m g : Nat} {owner : User} {ex : List User} {cs : List Cand}
    (h : eligible owner ex cs = []) : decideMatch m g owner ex cs = .wait := by
  unfold decideMatch
  rw [h]
  rfl

/-! ### Examples, in thousandths (MIN_SCORE 120, MIN_MARGIN 30) -/

-- Margin exactly on the threshold (0.35 vs 0.32): the exact rule proposes.
-- The float code computed 0.35 - 0.32 = 0.0299... and waited.
example : decideMatch 120 30 0 [] [⟨1, 350⟩, ⟨2, 320⟩] = .propose 1 := by decide
-- A tie at the top waits, in either order.
example : decideMatch 120 30 0 [] [⟨1, 300⟩, ⟨2, 300⟩] = .wait := by decide
example : decideMatch 120 30 0 [] [⟨2, 300⟩, ⟨1, 300⟩] = .wait := by decide
-- The owner (0) and an excluded person (2) are skipped even with the top score.
example : decideMatch 120 30 0 [2] [⟨0, 900⟩, ⟨2, 800⟩, ⟨3, 200⟩] = .propose 3 := by decide
-- A lone person only needs minScore.
example : decideMatch 120 30 0 [] [⟨5, 120⟩] = .propose 5 := by decide

/-! ### Scores from profiles: skill overlap plus the org boost

`skill` is the skill overlap score (Jaccard, in thousandths) and `inOrg` says
whether the person is in the task's organization. The boost only counts when
there is some skill overlap; that is the Dec 12 fix (Finding H). -/

structure Profile where
  user : User
  skill : Nat
  inOrg : Bool
  deriving DecidableEq, Repr

def toCand (boost : Nat) (p : Profile) : Cand :=
  ⟨p.user, if p.skill = 0 then 0 else p.skill + (if p.inOrg then boost else 0)⟩

def decideProfiles (m g boost : Nat) (owner : User) (ex : List User) (ps : List Profile) :
    Decision :=
  decideMatch m g owner ex (ps.map (toCand boost))

/-- 5. Whoever is proposed has some skill overlap, for any boost. -/
theorem propose_has_skill {m g boost : Nat} {owner : User} {ex : List User}
    {ps : List Profile} {u : User} (hm : 0 < m)
    (h : decideProfiles m g boost owner ex ps = .propose u) :
    ∃ p ∈ ps, p.user = u ∧ 0 < p.skill := by
  unfold decideProfiles decideMatch at h
  have hs := spec_of_choose h
  unfold Spec at hs
  obtain ⟨t, ht, hu, hmin, _⟩ := hs
  unfold eligible at ht
  obtain ⟨h1, _⟩ := List.mem_filter.mp ht
  obtain ⟨p, hp, rfl⟩ := List.mem_map.mp h1
  refine ⟨p, hp, by simpa [toCand] using hu, ?_⟩
  by_cases hz : p.skill = 0
  · have h0 : (toCand boost p).score = 0 := by simp [toCand, hz]
    omega
  · omega

-- Org member with no skill overlap: waits. Before the fix their score was the
-- boost alone (150 ≥ 120) and they were proposed.
example : decideProfiles 120 30 150 0 [] [⟨1, 0, true⟩, ⟨2, 50, false⟩] = .wait := by decide
-- A little overlap lets the boost count: 10 + 150 = 160.
example : decideProfiles 120 30 150 0 [] [⟨1, 10, true⟩, ⟨2, 50, false⟩] = .propose 1 := by
  decide

end Sourceful.Matching
