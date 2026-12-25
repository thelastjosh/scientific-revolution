/** What "Why you" says in the email that offers someone a task. No database, and no mail leaves this machine. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { MatchmakingInput } from "@shared/matchmaking";
import type { MatchmakingProposal, NetworkTask, User } from "@shared/schema";

for (const name of ["MATCHMAKER_SKIP_EMAIL", "AGENTMAIL_API_KEY", "AGENTMAIL_INBOX_ID"]) {
  delete process.env[name];
}
Object.assign(process.env, {
  APP_BASE_URL: "https://example.org",
  EMAIL_PROVIDER: "resend",
  RESEND_API_KEY: "re_not_a_key",
  // Nobody answers here. The offer goes out the same when its log can't be written.
  POSTGRES_URL: "postgres://nobody@localhost:1/none",
});

// Every request stops here, so emails are kept instead of sent.
const sent: { to: string; html: string }[] = [];
const realFetch = globalThis.fetch;
before(() => {
  globalThis.fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    assert.equal(url, "https://api.resend.com/emails");
    sent.push(JSON.parse(String(init?.body)));
    return Response.json({ id: "kept-here" });
  };
});
after(() => {
  globalThis.fetch = realFetch;
});

const { sendTaskMatchOfferEmail } = await import("./email/task-match-offer-email");
const { runRulesV01 } = await import("./matchmaking/modules/rules-v0.1");

const profileLine = "It touches on skills or interests in your profile.";
const organizationLine = "It comes from an organization you belong to.";

/** Sends an offer for these reasons, and returns the lines under "Why you", or null without that heading. */
async function whyYou(reasons: string[]) {
  sent.length = 0;
  await sendTaskMatchOfferEmail({
    task: { id: "task", title: "Draw a tide map", description: "Map the kelp beds." } as NetworkTask,
    proposal: {
      id: "proposal", token: "token", expiresAt: new Date("2030-01-02T00:00:00Z"),
    } as MatchmakingProposal,
    candidate: { id: "ada", firstName: "Ada", email: "ada@example.org" } as User,
    reasons,
    organizationDisplayName: "Kelp Watch",
  });
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.to, "ada@example.org");
  const { html } = sent[0]!;
  // The rest of the offer is there whatever the reasons are.
  for (const part of ["Hi Ada", "Draw a tide map", "Map the kelp beds.", "Kelp Watch", "action=accept", "action=decline"]) {
    assert.ok(html.includes(part), part);
  }
  if (!html.includes("Why you")) {
    assert.ok(!html.includes("<li>"));
    return null;
  }
  return Array.from(html.matchAll(/<li>(.*?)<\/li>/g), (m) => m[1]);
}

/** The matcher's own notes for Ada, so this fails if the matcher starts wording them differently. */
function matcherNotes(organizationIds: string[]) {
  const input: MatchmakingInput = {
    task: {
      id: "task", title: "Draw a tide map", description: "Map the kelp beds.",
      rawSourceDocExcerpt: null, organizationId: "kelp-watch", ownerUserId: "owner",
    },
    candidates: [
      {
        userId: "ada", firstName: "Ada", lastName: "Example", bio: "I draw kelp and tide maps",
        skillMarkdown: null, organizationIds,
      },
    ],
    excludedUserIds: [],
  } as MatchmakingInput;
  const output = runRulesV01(input);
  assert.equal(output.decision, "propose");
  return output.reasons;
}

test("the matcher's notes reach the email in plain words", async () => {
  const notes = matcherNotes(["kelp-watch"]);
  assert.ok(notes.some((n) => n.startsWith("skill overlap score")), "the notes this is about");
  assert.ok(notes.some((n) => n.startsWith("same organization")), "the notes this is about");
  assert.deepEqual(await whyYou(notes), [profileLine, organizationLine]);
});

test("the email only mentions an organization when that was a reason", async () => {
  assert.deepEqual(await whyYou(matcherNotes([])), [profileLine]);
  assert.deepEqual(await whyYou(["same organization (+0.15)"]), [organizationLine]);
});

test("a reason we have no words for stays out of the email", async () => {
  const unknown = [
    "Selected Ada Example", "Score 0.36 (margin 0.36)", "rules-v0.2 says yes",
    "not the same organization (-0.15)", "no skill overlap score",
  ];
  assert.deepEqual(await whyYou([...unknown, "skill overlap score 0.21"]), [profileLine]);
  assert.equal(await whyYou(unknown), null);
});

test("without reasons there is no \"Why you\"", async () => {
  assert.equal(await whyYou([]), null);
});

test("the same reason twice is said once", async () => {
  assert.deepEqual(await whyYou(["skill overlap score 0.21", "skill overlap score 0.30"]), [profileLine]);
});
