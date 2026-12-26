/** The numbers and words on the admin page about matching. The parts with offers need a migrated, throwaway Postgres on this machine. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { eq, inArray } from "drizzle-orm";
import type { MatchmakingCandidate } from "@shared/matchmaking";
import { percent, runInWords } from "../client/src/features/admin/matching-words";

const host = new URL(process.env.POSTGRES_URL ?? "postgres://unset").hostname;
assert.ok(["localhost", "127.0.0.1"].includes(host), "Run this against a local database only.");
for (const name of ["EMAIL_PROVIDER", "RESEND_API_KEY", "AGENTMAIL_API_KEY", "MATCHMAKER_MODULE_ID", "MATCHMAKER_RERUN_ON_DECLINE"]) {
  delete process.env[name];
}
process.env.MATCHMAKER_SKIP_EMAIL = "true";

const { countMatchmaking, loadRunsWithOffers, wholeShares } = await import("./matchmaking/metrics-service");
const { acceptMatchProposal, declineMatchProposal, submitTaskForMatching } = await import("./matchmaking/runner");
const { runRulesV01 } = await import("./matchmaking/modules/rules-v0.1");
const { getDb } = await import("./db");
const { matchmakingProposals, matchmakingRuns, networkTasks, users } = await import("@shared/schema");
type Row = Awaited<ReturnType<typeof loadRunsWithOffers>>[number];

const hour = 60 * 60 * 1000;
let made = 0;
/** A run, and its offer if there is one. */
function row(status?: NonNullable<Row["offer"]>["status"] | "ran out", run: Partial<Row["run"]> = {}): Row {
  const id = `run-${++made}`;
  const createdAt = new Date("2026-12-26T12:00:00Z");
  return {
    run: {
      id, moduleId: "rules", moduleVersion: "1", confidence: 300, createdAt,
      decision: status ? "propose" : "wait", proposedUserId: status ? "someone" : null, ...run,
    },
    offer: status
      ? {
          id: `offer-${made}`,
          status: status === "ran out" ? "pending" : status,
          expiresAt: new Date(Date.now() + (status === "ran out" ? -hour : hour)),
          respondedAt: status === "accepted" || status === "declined" ? createdAt : null,
        }
      : null,
  };
}
const answered = ({ rates }: ReturnType<typeof countMatchmaking>) => [rates.acceptRate, rates.declineRate, rates.expireRate];

test("shares are whole, and add up to 100%", () => {
  assert.equal(wholeShares([]), null);
  assert.equal(wholeShares([0, 0, 0]), null);
  assert.deepEqual(wholeShares([1, 0, 0]), [1, 0, 0]);
  assert.deepEqual(wholeShares([2, 2, 0]), [0.5, 0.5, 0]);
  assert.deepEqual(wholeShares([1, 1, 1]), [0.34, 0.33, 0.33]);
  assert.deepEqual(wholeShares([1, 2, 3]), [0.17, 0.33, 0.5]);
  for (let a = 0; a < 25; a++) for (let b = 0; b < 25; b++) for (let c = 0; c < 25; c++) {
    if (a + b + c === 0) continue;
    const shown = wholeShares([a, b, c])!.map((s) => Number(percent(s).replace("%", "")));
    assert.equal(shown[0]! + shown[1]! + shown[2]!, 100, `${a} ${b} ${c}`);
    [a, b, c].forEach((n, i) => assert.ok(Math.abs(shown[i]! - (n * 100) / (a + b + c)) < 1, `${a} ${b} ${c}`));
  }
});

test("with nothing to count, there is no share", () => {
  const nothing = countMatchmaking([]);
  assert.deepEqual(Object.values(nothing.rates), [null, null, null, null, null]);
  assert.ok(Object.values(nothing.totals).every((n) => n === 0));
  assert.deepEqual([nothing.byModule, nothing.daily], [[], []]);

  // Runs, but no offers. Then offers, but none that is over.
  const noOffers = countMatchmaking([row(), row()]);
  assert.deepEqual([noOffers.rates.matchRate, noOffers.rates.waitRate], [0, 1]);
  assert.deepEqual(answered(noOffers), [null, null, null]);
  const waiting = countMatchmaking([row("pending")]);
  assert.deepEqual(answered(waiting), [null, null, null]);
  assert.equal(waiting.totals.pendingProposals, 1);
});

test("one answer is all of them", () => {
  for (const [i, status] of (["accepted", "declined", "expired"] as const).entries()) {
    assert.deepEqual(answered(countMatchmaking([row(status), row("pending")])), [0, 1, 2].map((n) => (n === i ? 1 : 0)));
  }
});

test("offers still waiting are in no share, and one that ran out is, however it was saved", () => {
  const some = [row("accepted"), row("accepted"), row("declined"), row("declined")];
  const waiting = [row("pending"), row("pending"), row("pending"), row("pending")];
  assert.deepEqual(answered(countMatchmaking(some)), [0.5, 0.5, 0]);
  assert.deepEqual(answered(countMatchmaking([...some, ...waiting])), [0.5, 0.5, 0]);
  const all = countMatchmaking([...some, ...waiting, row("expired"), row("ran out"), row()]);
  assert.deepEqual(answered(all), [0.34, 0.33, 0.33]);
  assert.deepEqual(all.totals, {
    runs: 11, proposeRuns: 10, waitRuns: 1, proposals: 10, acceptedProposals: 2, declinedProposals: 2,
    pendingProposals: 4, expiredProposals: 2, unsentProposals: 0,
  });
});

test("an offer that never went out is counted apart, and one from a deleted account isn't mistaken for it", () => {
  const { totals, rates } = countMatchmaking([
    row("accepted"), row(undefined, { decision: "propose", proposedUserId: "someone" }),
    row(undefined, { decision: "propose", proposedUserId: null }),
  ]);
  assert.deepEqual([totals.runs, totals.proposeRuns, totals.proposals, totals.unsentProposals], [3, 3, 1, 1]);
  assert.equal(rates.acceptRate, 1);
});

test("days are days in the time zone that was asked for", () => {
  const late = [row("accepted", { createdAt: new Date("2026-12-27T03:30:00Z") })];
  const days = (timeZone?: string) => countMatchmaking(late, timeZone).daily.map((d) => [d.date, d.runs, d.accepted]);
  // The run was at 03:30 UTC on the 27th, and the yes at noon UTC on the 26th.
  assert.deepEqual(days(), [["2026-12-26", 0, 1], ["2026-12-27", 1, 0]]);
  assert.deepEqual(days("America/New_York"), [["2026-12-26", 1, 1]]);
  assert.deepEqual(days("Pacific/Auckland"), [["2026-12-27", 1, 1]]);
  assert.deepEqual(days("Not/AZone"), days("UTC"));
});

const person = (userId: string, bio: string): MatchmakingCandidate => ({
  userId, bio, email: `${userId}@example.org`, firstName: userId, lastName: "Example", skillMarkdown: null, organizationIds: [],
});
/** The real matcher's notes, so this says so when it words them differently. */
const notesFor = (...candidates: MatchmakingCandidate[]) => notesWithout([], ...candidates);
const notesWithout = (excludedUserIds: string[], ...candidates: MatchmakingCandidate[]) => runRulesV01({
  moduleId: "rules-v0.1",
  task: { id: "T-1", title: "Look after the beehives", description: "", organizationId: null, ownerUserId: "owner" },
  candidates, excludedUserIds, context: { submittedAt: "2026-12-25T00:00:00.000Z" },
});

test("the reason says what it means, and keeps its numbers", () => {
  const found = runInWords(notesFor(person("Ana", "beehives"), person("Ben", "sourdough")));
  assert.match(found, /^Ana Example fits best of the people we could ask\. The score is 0\.\d\d, which is 0\.\d\d ahead of anyone else we could ask\.$/);
  assert.equal(
    runInWords(notesFor(person("Ben", "sourdough"))),
    "Nobody we could ask fits well enough. The best score was 0.00, and we ask someone from 0.12.",
  );
  assert.match(
    runInWords(notesFor(person("Ana", "beehives"), person("Cleo", "beehives"))),
    /^More than one person we could ask fits about equally well\. The best score, 0\.\d\d, was 0\.00 ahead of the next, and we ask someone from 0\.03 ahead\.$/,
  );
  assert.match(runInWords(notesFor()), /^There was nobody left to ask\./);

  const wait = (...reasons: string[]) => runInWords({ decision: "wait", reasons });
  assert.match(wait("Top score 0.12 below threshold 0.12"), /was just under 0\.12, and we ask someone from 0\.12\.$/);
  assert.match(wait("Margin 0.03 below threshold 0.03"), /The best score was just under 0\.03 ahead/);
  assert.equal(wait("A note from another matcher: 7"), "A note from another matcher: 7");
  assert.equal(wait(), "No reason was saved.");
  assert.equal(runInWords({ decision: "propose", reasons: ["Selected"] }), "Selected");
});

test("someone who was left out may fit better, so the reason speaks only of the people we could ask", () => {
  const ana = person("Ana", "beehives");
  const cleo = person("Cleo", "beehives, gardens, ponds, hedges, compost, orchards");
  const dan = person("Dan", "beehives, gardens, ponds, hedges, compost, orchards");
  const ben = person("Ben", "sourdough");
  assert.equal(notesFor(ana, cleo, ben).proposedUserId, "Ana");
  for (const [others, says] of [
    [[cleo, ben], /^Cleo Example fits best of the people we could ask\. .* ahead of anyone else we could ask\.$/],
    [[ben], /^Nobody we could ask fits well enough\./],
    [[cleo, dan], /^More than one person we could ask fits about equally well\./],
  ] as const) {
    assert.match(runInWords(notesWithout(["Ana"], ana, ...others)), says);
  }
});

const run = randomBytes(4).toString("hex");
const db = getDb()!;
const ids: Record<string, string> = {};
const taskId = `T-${run}`;

before(async () => {
  const words = ["kelp", "tides", "maps", "boats"].map((w) => w + run);
  const named = (name: string, skills: string[]) => ({
    email: `page-${name}-${run}@example.org`, passwordHash: "none", firstName: name, lastName: run, skillMarkdown: skills.join(" "),
  });
  const rows = await db.insert(users).values([
    named("owner", []), named("ada", words), named("ben", words.slice(0, 2)),
  ]).returning();
  for (const r of rows) ids[r.firstName] = r.id;
  await db.insert(networkTasks).values({
    id: taskId, ownerUserId: ids.owner!, title: words.slice(0, 2).join(" "), description: words.slice(2).join(" "),
  });
});

after(async () => {
  try {
    await db.delete(networkTasks).where(eq(networkTasks.id, taskId));
    await db.delete(users).where(inArray(users.id, Object.values(ids)));
  } finally {
    await (db.$client as unknown as { end(): Promise<void> }).end();
  }
});

test("real offers: answered twice, let go and taken over each count once", async () => {
  const totals = async () => {
    const { runs, proposals, acceptedProposals: yes, declinedProposals: no, pendingProposals: waiting, expiredProposals: ranOut } =
      countMatchmaking(await loadRunsWithOffers(eq(matchmakingRuns.taskId, taskId))).totals;
    return { runs, proposals, yes, no, waiting, ranOut };
  };
  const newestToken = async () => {
    const offers = await db.select().from(matchmakingProposals)
      .where(eq(matchmakingProposals.taskId, taskId)).orderBy(matchmakingProposals.createdAt);
    return offers.at(-1)!.token;
  };
  const submit = async () => assert.equal((await submitTaskForMatching({ taskId, ownerUserId: ids.owner! })).ok, true);

  await submit();
  assert.deepEqual(await totals(), { runs: 1, proposals: 1, yes: 0, no: 0, waiting: 1, ranOut: 0 });

  const first = await newestToken();
  assert.equal((await acceptMatchProposal({ token: first })).ok, true);
  assert.equal((await acceptMatchProposal({ token: first })).ok, false);
  assert.equal((await declineMatchProposal({ token: first })).ok, false);
  assert.deepEqual(await totals(), { runs: 1, proposals: 1, yes: 1, no: 0, waiting: 0, ranOut: 0 });

  // The first volunteer drops out, and the owner asks for someone new. Their yes still counts.
  await db.update(networkTasks).set({ status: "draft" }).where(eq(networkTasks.id, taskId));
  await submit();
  assert.deepEqual(await totals(), { runs: 2, proposals: 2, yes: 1, no: 0, waiting: 1, ranOut: 0 });
  assert.equal((await acceptMatchProposal({ token: await newestToken() })).ok, true);
  assert.deepEqual(await totals(), { runs: 2, proposals: 2, yes: 2, no: 0, waiting: 0, ranOut: 0 });
});
