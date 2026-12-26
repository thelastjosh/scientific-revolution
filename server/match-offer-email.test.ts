/** What the email that offers someone a task says. No database, and no mail leaves this machine. */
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
const sent: { to: string; subject: string; html: string; text: string }[] = [];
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
const { offerStatus } = await import("./matchmaking/runner");
const { decodeEntities } = await import("./email/stored-text");
const { runRulesV01 } = await import("./matchmaking/modules/rules-v0.1");

const profileLine = "It touches on skills or interests in your profile.";
const organizationLine = "It comes from an organization you belong to.";

const usual = {
  title: "Draw a tide map", description: "Map the kelp beds.", firstName: "Ada", organization: "Kelp Watch" as string | null,
  expiresAt: new Date("2030-01-02T00:00:00Z"), reasons: [] as string[],
};

async function offerEmail(change: Partial<typeof usual> = {}) {
  const { title, description, firstName, organization, expiresAt, reasons } = { ...usual, ...change };
  sent.length = 0;
  await sendTaskMatchOfferEmail({
    task: { id: "task", title, description } as NetworkTask,
    proposal: { id: "proposal", token: "token", expiresAt } as MatchmakingProposal,
    candidate: { id: "ada", firstName, email: "ada@example.org" } as User,
    reasons,
    organizationDisplayName: organization,
  });
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.to, "ada@example.org");
  return sent[0]!;
}

/** Sends an offer for these reasons, and returns the lines under "Why you", or null without that heading. */
async function whyYou(reasons: string[]) {
  const { html } = await offerEmail({ reasons });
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

/** The words someone reads in the web page version, with each link's address after it, as the plain text has it. */
function readable(html: string): string {
  return decodeEntities(
    html
      .replace(/<a href="([^"]*)">(.*?)<\/a>/g, (_, url, label) => (label === url ? url : `${label}: ${url}`))
      .replace(/&nbsp;\|&nbsp;/g, " ")
      .replace(/<li>/g, "- ")
      .replace(/<br\/>|<\/(?:p|li)>/g, " ")
      .replace(/<\/?(?:p|b|ul|li)(?: style="[^"]*")?>/g, ""),
  );
}
const words = (text: string) => text.split(/\s+/).filter(Boolean).join(" ");

test("it says who it's from and why they get it before anything else", async () => {
  const { subject, html, text } = await offerEmail();
  assert.equal(subject, "Task offer from Sourceful: Draw a tide map");
  for (const body of [readable(html), text]) {
    assert.match(words(body), /^Hi Ada, This email is from Sourceful, .*? You're getting it because there is a Sourceful profile with this email address\. We think/);
  }
});

test("it says that a link doesn't answer for them, and that no is fine", async () => {
  const { text } = await offerEmail();
  assert.ok(text.includes("nothing is sent until you confirm on the page"));
  assert.ok(text.includes("It's fine to say no, or not to answer at all."));
});

test("the plain text has the same words and links", async () => {
  const odd = { title: "Fish & <b>chips</b>", description: "One\r\nTwo\rThree\n\n<script>4 < 5</script> &amp; \"six\"", firstName: "O'Ada" };
  for (const change of [{}, { reasons: ["skill overlap score 0.21", "same organization (+0.15)"] }, { organization: null }, odd]) {
    const { html, text } = await offerEmail(change);
    assert.equal(words(readable(html)), words(text));
    for (const end of ["?action=accept", "?action=decline", ""]) {
      const link = `https://example.org/match/offer/token${end}`;
      assert.ok(html.includes(`"${link}"`) && text.split(/\s/).includes(link), link);
    }
  }
});

test("what people typed is shown as they typed it, never as code", async () => {
  const nasty = "<img src=x onerror=alert(1)> \"&amp;'";
  const { subject, html, text } = await offerEmail({
    title: `Map\r\nBcc: eve@example.org\u2028${nasty}`, description: nasty, firstName: nasty, organization: nasty,
  });
  assert.equal(subject, `Task offer from Sourceful: Map Bcc: eve@example.org ${nasty}`);
  assert.ok(!html.includes("<img"));
  assert.equal(html.split("&lt;img src=x onerror=alert(1)&gt; &quot;&amp;amp;&#39;").length - 1, 4);
  assert.equal(text.split(nasty).length - 1, 4);
  assert.ok(text.includes(`\n\nMap Bcc: eve@example.org ${nasty}\n\n`));
});

test("the time to answer by is right wherever the server or the reader is", async () => {
  const zone = process.env.TZ;
  try {
    for (const TZ of ["Pacific/Kiritimati", "America/Los_Angeles", "UTC"]) {
      process.env.TZ = TZ;
      for (const [at, written] of [
        ["2026-12-31T23:59:59.999Z", "Thursday, December 31, 2026 at 23:59 UTC"],
        ["2027-01-01T00:00:00.000Z", "Friday, January 1, 2027 at 00:00 UTC"],
        ["2027-07-04T14:05:30.000Z", "Sunday, July 4, 2027 at 14:05 UTC"],
      ] as const) {
        const { html, text } = await offerEmail({ expiresAt: new Date(at) });
        for (const body of [html, text]) {
          assert.ok(body.includes(`You can answer until ${written} (Coordinated Universal Time), as long as`), `${TZ} ${at}`);
        }
      }
    }
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});

test("an answer by the time in the email still counts", async () => {
  const realNow = Date.now;
  try {
    for (const at of ["2027-07-04T14:05:00.000Z", "2027-07-04T14:05:59.999Z"]) {
      const expiresAt = new Date(at);
      const { text } = await offerEmail({ expiresAt });
      const [, day, time] = text.match(/until \w+, (.*?) at (\d\d:\d\d) UTC/)!;
      const statusAt = (ms: number) => {
        Date.now = () => ms;
        return offerStatus({ status: "pending", expiresAt });
      };
      assert.equal(statusAt(Date.parse(`${day} ${time} UTC`)), "pending");
      assert.equal(statusAt(expiresAt.getTime()), "pending");
      assert.equal(statusAt(expiresAt.getTime() + 1), "expired");
    }
  } finally {
    Date.now = realNow;
  }
});
