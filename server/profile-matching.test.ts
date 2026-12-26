/** What someone adds in the interview counts when we look for people. Needs a migrated, throwaway Postgres on this machine. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { eq } from "drizzle-orm";
import { cvAddition, linkAddition, mergeAddition } from "../client/src/features/onboarding/profile-additions";
import { aboutThemselves } from "./matchmaking/profile-text";

const host = new URL(process.env.POSTGRES_URL ?? "postgres://unset").hostname;
assert.ok(["localhost", "127.0.0.1"].includes(host), "Run this against a local database only.");
for (const name of ["MATCHMAKER_MODULE_ID", "EMAIL_PROVIDER", "RESEND_API_KEY", "AGENTMAIL_API_KEY"]) delete process.env[name];
Object.assign(process.env, { MATCHMAKER_SKIP_EMAIL: "true", APP_BASE_URL: "https://example.org" });

const { getDb } = await import("./db");
const { submitTaskForMatching, getProposalByToken } = await import("./matchmaking/runner");
const { emailEvents, matchmakingProposals, matchmakingRuns, networkTasks, users } = await import("@shared/schema");

const db = getDb()!;
const run = randomBytes(4).toString("hex");
// Only people in this run have these words, so nobody else in the database fits.
const words = ["kelp", "tides", "maps", "boats"].map((w) => w + run).join(" ");
const realLog = console.log;
const ids: Record<string, string> = {};
const none = { bio: null as string | null, profileMarkdown: null as string | null, skillMarkdown: null as string | null };
const person = { id: "a", firstName: "Ana", lastName: "Example" };
const cv = cvAddition("cv.pdf", `Ten years with ${words}`, null);
const page = (url: string, summary: string) =>
  linkAddition({ displayName: "Ana", title: null, summary, sourceUrl: url, fromSearch: false }, null);
/** About `length` characters that no task here asks for, in lines. */
const pages = (length: number) =>
  Array.from({ length: Math.ceil(length / 40) }, (_, i) => `Baked rye bread number ${i} for the street.`).join("\n").slice(0, length);

before(async () => {
  console.log = () => {};
  const rows = await db.insert(users).values(["owner", "ana", "ben"].map((name) => ({
    email: `${name}-${run}@example.org`, passwordHash: "none", firstName: name, lastName: `Last${run}`,
  }))).returning();
  for (const r of rows) ids[r.firstName] = r.id;
});

after(async () => {
  console.log = realLog;
  for (const id of Object.values(ids)) {
    await db.delete(emailEvents).where(eq(emailEvents.userId, id));
    await db.delete(networkTasks).where(eq(networkTasks.ownerUserId, id));
  }
  for (const id of Object.values(ids)) await db.delete(users).where(eq(users.id, id));
  await db.$client.end();
});

let made = 0;
/** Saves both profiles, submits a new task and says who was asked. */
async function whoIsAsked(ana: Partial<typeof none>, ben: Partial<typeof none> = {}) {
  await db.update(users).set({ ...none, ...ana }).where(eq(users.id, ids.ana!));
  await db.update(users).set({ ...none, ...ben }).where(eq(users.id, ids.ben!));
  const [task] = await db.insert(networkTasks).values({
    id: `PM${++made}-${run}`, ownerUserId: ids.owner!, title: words, description: words,
  }).returning();
  const result = await submitTaskForMatching({ taskId: task!.id, ownerUserId: ids.owner! });
  assert.ok(result.ok);
  const [saved] = await db.select().from(matchmakingRuns).where(eq(matchmakingRuns.id, result.runId));
  const [offer] = await db.select().from(matchmakingProposals).where(eq(matchmakingProposals.runId, result.runId));
  const asked = Object.keys(ids).find((name) => ids[name] === saved!.proposedUserId) ?? null;
  return { asked, scores: saved!.scores!, run: saved!, status: result.status, offer: offer && (await getProposalByToken(offer.token)) };
}

test("a CV or a link from the interview counts at once, with a bio and without", async () => {
  const bio = "I like baking bread.";
  assert.equal((await whoIsAsked({ bio })).asked, null);
  for (const addition of [cv, page("https://ana.example.org/", `Works with ${words}`)]) {
    for (const had of [
      { bio, profileMarkdown: null },
      { bio, profileMarkdown: bio },
      { bio: null, profileMarkdown: null },
      { bio: pages(6_000), profileMarkdown: pages(40_000) },
    ]) {
      const after = { ...had, ...mergeAddition({ ...person, ...had }, addition)! };
      if (had.bio) assert.equal(after.bio, had.bio, "the bio stays as it was");
      assert.equal((await whoIsAsked(after)).asked, "ana", `${addition.kind}, ${JSON.stringify(had).slice(0, 80)}`);
    }
  }
});

test("the last words of the longest profile we keep count too", async () => {
  const start = pages(50_000 - cv.summary.length - 1);
  const profileMarkdown = `${start}\n${cv.summary}`;
  assert.equal(profileMarkdown.length, 50_000);
  assert.equal((await whoIsAsked({ bio: start.slice(0, 6_000), profileMarkdown })).asked, "ana");
});

test("only a bio or only skill.md scores as before, and saying the same twice adds nothing", async () => {
  const text = `Ten years with ${words}\nBaking bread on Sundays`;
  const score = async (ana: Partial<typeof none>) => (await whoIsAsked(ana)).scores[ids.ana!]!;
  const expected = await score({ bio: text });
  assert.ok(expected > 0);
  assert.equal(await score({ skillMarkdown: text }), expected);
  assert.equal(await score({ profileMarkdown: text }), expected);
  assert.equal(await score({ bio: text, profileMarkdown: text }), expected);
});

test("neither the owner, the volunteer nor the saved run gets words from profile.md", async () => {
  const secret = `secret${run}`;
  const { asked, ...shown } = await whoIsAsked({ bio: "Baker", profileMarkdown: `Baker\n${words} ${secret}` });
  assert.equal(asked, "ana");
  assert.ok(shown.offer);
  assert.ok(!JSON.stringify(shown).includes(secret));
});

test("the matcher gets each thing once, with additions apart, and none of the lines we write around them", () => {
  const about = (bio: string | null, profileMarkdown: string | null) => aboutThemselves({ ...person, bio, profileMarkdown });
  const withAdditions = (bio: string | null, profileMarkdown: string | null) => {
    const one = mergeAddition({ ...person, bio, profileMarkdown }, cv)!;
    const two = mergeAddition({ ...person, bio, profileMarkdown, ...one }, page("https://github.com/ana", "Boats"))!;
    const { bio: own, additions } = about(one.bio ?? bio, two.profileMarkdown);
    assert.deepEqual(additions!.split(/\n+/), [cv.summary, "Boats"]);
    return own;
  };

  assert.equal(withAdditions("Baker", null), "Baker");
  assert.equal(withAdditions(null, null), null);
  assert.equal(withAdditions("# Me", "# Me\nSource: my gran\nBaker"), "# Me\nSource: my gran\nBaker");

  // Older ways of writing it, and ones that someone changed.
  for (const heading of [
    "## CV Summary\n", "# CV Summary\n\n", "## CV Import\n\nSource file: cv.pdf\n\n", "### CV Import\r\nSource file: cv.pdf\r\n", "CV Import\n",
    "## Link-Derived Profile\n\nSource: https://ana.example.org/\n\n", "# Link-Derived Profile\nSource: https://ana.example.org/\n", "## Link-Derived Profile\n",
  ]) {
    assert.deepEqual(about("Baker", `Baker\n\n${heading}Knots\n\n## Now\nSailor`), { bio: "Baker\n\n## Now\nSailor", additions: "Knots" }, heading);
  }
  for (const top of ["# Profile: Ana Example\n\n## Summary\n", "## Profile: Ana Example\n", "# Summary\n\n"]) {
    assert.equal(about(null, `${top}Baker`).bio, "Baker", top);
  }
  assert.equal(about(null, "# Profile: Translator").bio, "# Profile: Translator");

  const only = (bio: string | null) => ({ bio, additions: null });
  assert.deepEqual(about(null, null), only(null));
  assert.deepEqual(about(" ", ""), only(null));
  assert.deepEqual(about("Baker", null), only("Baker"));
  assert.deepEqual(about("Baker", " \n"), only("Baker"));
  assert.deepEqual(about("Baker", "Sailor"), only("Baker\nSailor"));
  assert.deepEqual(about("Art", "Partner in a firm"), only("Art\nPartner in a firm"));
  // The dashboard copies the first 6,000 characters, which can cut a word or an emoji in half.
  assert.deepEqual(about("Baker and sai", "Baker and sailor"), only("Baker and sailor"));
  assert.deepEqual(about("Baker \ufffd", "Baker \u{1F35E} and sailor"), only("Baker \u{1F35E} and sailor"));
});
