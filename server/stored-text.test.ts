/** Which words of an email we keep. No database, and no mail. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";

process.env.TASK_EMAIL_ROUTE_SECRET = randomBytes(32).toString("hex");
const { encodeTaskEmailRouteToken } = await import("./task-email-route-token");
const { inboundBodyText } = await import("./email/apply-inbound-task-email");
const { withoutLinks } = await import("./email/stored-text");

const token = encodeTaskEmailRouteToken({ taskId: "T-1", ownerUserId: "owner", exp: Date.now() + 60_000 });
const signature = token.split(".")[1]!;
const key = randomBytes(32).toString("hex");
const reply = `reply-${token}@example.org`;
const offer = `https://example.org/match/offer/${key}?action=accept`;

/** Neither can be put together again from the letters that are left. */
function assertGone(kept: string, from: string) {
  const letters = kept.replace(/&[#\w]+;/g, "").replace(/[^\w-]/g, "");
  assert.ok(!letters.includes(signature) && !letters.toLowerCase().includes(key), from);
  assert.ok(kept.startsWith("Yes") && kept.endsWith("later"), `${from}: ${kept}`);
}

test("a link broken anywhere, by whatever a mail program puts there, is left out", () => {
  const breaks = [
    "\n", "\r\n> ", "\n> > ", "\n| ", "=\r\n", "\n>\u00a0", "\n\t", "\n* ", "\n: ", "\n» ",
    "\u00ad", "\u200b", "\u200e", "\u2028", "\u2063", "\ufeff",
  ];
  for (const link of [reply, `Or review: ${offer}`]) {
    for (const by of breaks) {
      for (let at = 1; at < link.length; at++) {
        const text = `Yes ${link.slice(0, at)}${by}${link.slice(at)} later`;
        assertGone(withoutLinks(text), JSON.stringify([by, at]));
      }
    }
    for (const width of [20, 40, 60, 64, 72, 78]) {
      const text = link.replace(new RegExp(`.{${width}}`, "g"), "$&\r\n> ");
      assertGone(withoutLinks(`Yes ${text} later`), `${width} columns`);
    }
  }
});

test("a link that a mail program rewrote is left out", () => {
  const twice = (s: string) => encodeURIComponent(encodeURIComponent(s));
  const rewrites: ((s: string) => string)[] = [
    encodeURIComponent, twice, (s) => s.replace(/\./g, "%2E"), (s) => s.replace(/[/_]/g, "\\$&"),
    (s) => `https://example.net/?url=${encodeURIComponent(s)}&data=05`,
    (s) => encodeURIComponent(s).replace(/_/g, "%5F").replace(/%2F/g, "_").replace(/%/g, "-"),
  ];
  for (const link of [reply, offer]) {
    for (const rewrite of rewrites) assertGone(withoutLinks(`Yes ${rewrite(link)} later`), rewrite(link));
  }
});

test("a link in a reply that is only HTML is left out", () => {
  const every = (by: string) => (s: string) => s.replace(/.{30}/g, `$&${by}`);
  const written: ((s: string) => string)[] = [
    every("<wbr>"), every("<br>&gt; "), every("&shy;"), every("&#8203;"), every("&#x200b;"), every("&nbsp;"), every("&#0;"),
    (s) => s.replace(/\./g, "&#46;"), (s) => s.replace(/\//g, "&#x2F;"), (s) => s.replace("@", "&#64;"),
    (s) => s.replace(/./g, "<span>$&</span>"), (s) => `<a title="a>b" href="${s}">x</a>`,
  ];
  for (const link of [reply, offer]) {
    for (const write of written) {
      assertGone(inboundBodyText(null, `<p>Yes</p>${write(link)}<p>later</p>`), write(link));
    }
  }
});

test("everything else stays as it was written", () => {
  for (const text of [
    "I offer 3 hours. Write to reply-to me@example.org", "https://example.org/offer/abc",
    "Call 555 0100 1234 5678 9012 3456 7890 1234 5678 9012 3456 7890 1234 5678 9012 3456 or 555 0199",
    "550e8400-e29b-41d4-a716-446655440000 550e8400-e29b-41d4-a716-446655440001", "add a bed, a cafe and a face",
    `${"2019 | 1200\n".repeat(8)}A few more to come`, `Added:\n${"2019 | 1200\n".repeat(8)}Add a bed too`,
  ]) assert.equal(withoutLinks(text), text);
  assert.equal(withoutLinks(`add ${key} bed`), "add [removed] bed");
  assert.equal(inboundBodyText(null, "<p>Fish &amp; chips &lt;3 &eacute;</p>"), "Fish & chips <3 &eacute;");
});

test("a long reply is read quickly", () => {
  const long = (s: string) => s.repeat(500_000 / s.length);
  const start = Date.now();
  for (const text of ["<", "<a", "&a", "a ", "eyJ0YXNrSWQi", "r" + " ".repeat(999), "reply-   eyJ0YXNrSWQi"]) {
    inboundBodyText(long(text), null);
    inboundBodyText(null, long(text));
  }
  assert.ok(Date.now() - start < 10_000);
  // Short words of hex digits, more of them than fit in one go.
  for (const text of ["a ", "1 ", "ab\n"]) assert.equal(inboundBodyText(text.repeat(5_000_000), null).length <= 100_000, true);
});
