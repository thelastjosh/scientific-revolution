import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import http, { type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import { crc32, deflateRawSync, gzipSync } from "node:zlib";
import {
  CV_BUSY,
  CV_EMPTY,
  CV_MAX_BYTES,
  CV_NO_TEXT,
  CV_NOT_TEXT,
  CV_OLD_WORD,
  CV_TOO_BIG,
  CV_TOO_MANY,
  CV_UNREADABLE_DOCX,
  CV_UNREADABLE_PDF,
  CV_WRONG_TYPE,
  cvFileProblem,
  LINK_NOT_READABLE,
} from "@shared/cv-file";
import { extractCvText } from "./onboarding-cv-service";
import { buildProfileFromPublicUrl } from "./onboarding-link-profile";
import { readPublicPage } from "./public-page";
import { limitReading } from "./reading-limit";

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

function read(filename: string, content: string | Buffer, mimeType = "application/octet-stream") {
  return extractCvText({
    filename,
    mimeType,
    contentBase64: Buffer.from(content as string).toString("base64"),
  });
}

/** A one-page PDF that draws `content`. */
function pdf(content: string): Buffer {
  const objects = [
    "<</Type/Catalog/Pages 2 0 R>>",
    "<</Type/Pages/Kids[3 0 R]/Count 1>>",
    "<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>",
    `<</Length ${content.length}>>stream\n${content}\nendstream`,
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
  ];
  let out = "%PDF-1.4\n";
  const offsets = objects.map((body, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return `${String(at).padStart(10, "0")} 00000 n \n`;
  });
  const xref = out.length;
  out += `xref\n0 6\n0000000000 65535 f \n${offsets.join("")}`;
  return Buffer.from(`${out}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`);
}

const file = (name: string, size = 100, type = "") => ({ name, size, type });

test("files we can read are fine to send, whatever the case of the ending", () => {
  for (const name of ["cv.pdf", "CV.PDF", "cv.docx", "cv.txt", "cv.md"]) {
    assert.equal(cvFileProblem(file(name)), null, name);
  }
  assert.equal(cvFileProblem(file("My CV", 100, "application/pdf")), null);
  assert.equal(cvFileProblem(file("My CV", 100, DOCX)), null);
  assert.equal(cvFileProblem(file("cv.pdf", CV_MAX_BYTES)), null);
});

test("other files get a plain reason before anything is sent", () => {
  assert.equal(cvFileProblem(file("photo.png", 100, "image/png")), CV_WRONG_TYPE);
  assert.equal(cvFileProblem(file("cv.pages")), CV_WRONG_TYPE);
  assert.equal(cvFileProblem(file("cv.doc", 100, "application/msword")), CV_OLD_WORD);
  assert.equal(cvFileProblem(file("My CV", 100, "application/msword")), CV_OLD_WORD);
  assert.equal(cvFileProblem(file("cv.pdf", 0)), CV_EMPTY);
  assert.equal(cvFileProblem(file("cv.pdf", CV_MAX_BYTES + 1)), CV_TOO_BIG);
});

test("the biggest file we take still fits in one request to the live site", () => {
  const base64 = Math.ceil(CV_MAX_BYTES / 3) * 4;
  assert.ok(base64 + 1000 < 4_500_000);
});

test("text and PDF files are read", async () => {
  assert.equal((await read("cv.txt", "Ada Example.\n\nBotanist.")).summary, "Ada Example. Botanist.");
  const out = await read("cv.pdf", pdf("BT /F1 12 Tf 20 100 Td (Ada Example, botanist) Tj ET"));
  assert.equal(out.summary, "Ada Example, botanist");
  assert.match(out.manifestAppendBlock, /Source file: cv\.pdf/);
});

test("a file with no text in it isn't treated as read", async () => {
  await assert.rejects(read("cv.txt", " \n "), { status: 400, message: CV_NO_TEXT });
  await assert.rejects(read("scan.pdf", pdf("0 0 50 50 re f")), { status: 400, message: CV_NO_TEXT });
});

test("a file that won't open says so without technical words", async () => {
  await assert.rejects(read("cv.pdf", "not a pdf"), { status: 400, message: CV_UNREADABLE_PDF });
  await assert.rejects(read("cv.docx", "PK not a zip"), { status: 400, message: CV_UNREADABLE_DOCX });
});

test("another kind of file named .txt or .md isn't treated as text", async () => {
  const others: [string, string | Buffer][] = [
    ["a PDF", pdf("BT /F1 12 Tf 20 100 Td (Ada Example) Tj ET")],
    ["a rich text file", "{\\rtf1\\ansi Ada Example}"],
    ["a picture", Buffer.from("89504e470d0a1a0a0000000d49484452", "hex")],
    ["a .docx", Buffer.from("504b0304140006000800000021", "hex")],
    ["compressed data", deflateRawSync(Buffer.from(Array.from({ length: 500 }, (_, i) => `${i * 7919}`).join(" ")))],
    ["an older Word file", Buffer.from("d0cf11e0a1b11ae10000000000000000", "hex")],
  ];
  for (const [what, content] of others) {
    for (const name of ["cv.txt", "cv.md"]) {
      await assert.rejects(read(name, content, "text/plain"), { status: 400, message: CV_NOT_TEXT }, `${what} as ${name}`);
    }
  }
});

test("text files are read however they were saved", async () => {
  const words = "Zoë Example, café owner";
  const utf16 = Buffer.from(`\ufeff${words}`, "utf16le");
  const saved: [string, Buffer][] = [
    ["UTF-8", Buffer.from(words)],
    ["UTF-8 with a mark at the start", Buffer.from(`\ufeff${words}`)],
    ["Windows Unicode", utf16],
    ["Windows Unicode, big endian", Buffer.from(utf16).swap16()],
    ["older Windows", Buffer.from(words, "latin1")],
  ];
  for (const [how, content] of saved) {
    assert.equal((await read("cv.txt", content)).summary, words, how);
  }
  assert.equal((await read("cv.txt", "Ada\tExample\r\nBotanist\f")).summary, "Ada Example Botanist");
  const pasted = `${"Ada Example, botanist. ".repeat(10)}\u0002`;
  assert.match((await read("cv.txt", pasted)).summary, /^Ada Example, botanist\./);
  assert.equal((await read("cv.txt", "植物学者 🌱")).summary, "植物学者 🌱");
});

test("the server turns away the same kinds of file", async () => {
  await assert.rejects(read("cv.doc", "old", "application/msword"), { status: 400, message: CV_OLD_WORD });
  await assert.rejects(read("photo.png", "png", "image/png"), { status: 400, message: CV_WRONG_TYPE });
  await assert.rejects(read("cv.pdf", ""), { status: 400, message: CV_EMPTY });
});

/** A zip file, not compressed. */
function zip(entries: [string, string][]): Buffer {
  const files: Buffer[] = [];
  const list: Buffer[] = [];
  let at = 0;
  for (const [name, content] of entries) {
    const head = Buffer.alloc(26);
    head.writeUInt16LE(20, 0);
    head.writeUInt32LE(crc32(content), 10);
    head.writeUInt32LE(Buffer.byteLength(content), 14);
    head.writeUInt32LE(Buffer.byteLength(content), 18);
    head.writeUInt16LE(name.length, 22);
    const place = Buffer.alloc(14);
    place.writeUInt32LE(at, 10);
    const file = Buffer.concat([Buffer.from("PK\x03\x04"), head, Buffer.from(name + content)]);
    list.push(Buffer.from("PK\x01\x02\x14\0"), head, place, Buffer.from(name));
    files.push(file);
    at += file.length;
  }
  const end = Buffer.alloc(18);
  end.writeUInt16LE(entries.length, 4);
  end.writeUInt16LE(entries.length, 6);
  end.writeUInt32LE(Buffer.concat(list).length, 8);
  end.writeUInt32LE(at, 12);
  return Buffer.concat([...files, ...list, Buffer.from("PK\x05\x06"), end]);
}

function docx(words: string): Buffer {
  const pkg = "http://schemas.openxmlformats.org/package/2006";
  const office = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument";
  return zip([
    ["[Content_Types].xml", `<Types xmlns="${pkg}/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>`],
    ["_rels/.rels", `<Relationships xmlns="${pkg}/relationships"><Relationship Id="r1" Type="${office}" Target="word/document.xml"/></Relationships>`],
    ["word/document.xml", `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${words}</w:t></w:r></w:p></w:body></w:document>`],
  ]);
}

const sample = pdf("BT /F1 12 Tf 20 100 Td (Ada Example, botanist) Tj ET");
const words = "Ada Example, botanist";
const picture = Buffer.concat([
  Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"),
  deflateRawSync(Buffer.from(Array.from({ length: 500 }, (_, i) => `${i * 7919}`).join(" "))),
]);

test("several CVs at once are all read", async () => {
  const names = ["one", "two", "three", "four", "five", "six"];
  const read6 = await Promise.all(names.map((name, i) =>
    i % 2 ? read(`${name}.docx`, docx(name)) : read(`${name}.pdf`, pdf(`BT /F1 12 Tf 20 100 Td (${name}) Tj ET`))));
  assert.deepEqual(read6.map((cv) => cv.summary), names);
});

test("a file that's too much to read gets the usual message, and the server carries on", async (t) => {
  const errors = t.mock.method(console, "error", () => {});
  const huge = docx("Ada</w:t></w:r></w:p><w:p><w:r><w:t>".repeat(500_000));
  let longest = 0;
  let last = performance.now();
  const beat = setInterval(() => {
    longest = Math.max(longest, performance.now() - last);
    last = performance.now();
  }, 10);
  try {
    await assert.rejects(read("cv.docx", huge), { status: 400, message: CV_UNREADABLE_DOCX });
  } finally {
    clearInterval(beat);
  }
  assert.ok(longest < 1_000, `others waited ${Math.round(longest)} ms`);
  assert.deepEqual(errors.mock.calls.map((c) => c.arguments), [["[onboarding-cv] docx stopped"]]);
  assert.equal((await read("cv.docx", docx(words))).summary, words);
});

test("CVs are still read when the reader can't start", async (t) => {
  const errors = t.mock.method(console, "error", () => {});
  const node = process.execPath;
  process.execPath = "/nowhere/node";
  t.after(() => void (process.execPath = node));
  assert.equal((await read("cv.pdf", sample)).summary, words);
  assert.equal((await read("cv.docx", docx(words))).summary, words);
  await assert.rejects(read("cv.docx", "PK not a zip"), { status: 400, message: CV_UNREADABLE_DOCX });
  assert.match(String(errors.mock.calls[0]!.arguments), /reader didn't start/);
});

test("the live site gets the file that the PDF library loads while reading", () => {
  const { functions } = JSON.parse(readFileSync("vercel.json", "utf8"));
  const file = functions["api/index.js"].includeFiles;
  assert.match(file, /\/pdf\.worker\.mjs$/);
  assert.ok(existsSync(file), `${file} is gone, so PDFs can't be read on the live site`);
});

test("one person can add plenty of files and links, but not without end", () => {
  let time = 0;
  const limit = limitReading(() => time);
  const open: { end: () => void }[] = [];
  const ask = (from: { userId?: string; address?: string }, method = "POST", done = true) => {
    let answer: unknown[] = [];
    const res = { status: (code: number) => ({ json: (body: unknown) => void (answer = [code, body]) }), end() {} };
    const req = { method, userId: from.userId, socket: { remoteAddress: from.address } };
    limit(req as never, res as never, () => void (answer = ["read"]));
    open.push(res);
    if (done) open.splice(0).forEach((each) => each.end());
    return answer;
  };
  const ada = { userId: "ada", address: "192.0.2.1" };
  for (let i = 0; i < 4; i++) assert.deepEqual(ask(ada, "POST", false), ["read"]);
  assert.deepEqual(ask(ada, "POST", false), [429, { message: CV_BUSY }], "four are still being read");
  assert.deepEqual(ask({ userId: "grace" }), ["read"], "and that's no trouble for others");
  for (let i = 0; i < 36; i++) assert.deepEqual(ask(ada), ["read"]);
  assert.deepEqual(ask(ada), [429, { message: CV_TOO_MANY }]);
  assert.deepEqual(ask(ada, "GET"), ["read"]);
  assert.deepEqual(ask({ address: "192.0.2.1" }), ["read"], "someone else on the same connection");
  time += 10 * 60_000;
  assert.deepEqual(ask(ada), ["read"], "ten minutes later");
});

/** Opens links to a site on this machine. Any other connection is noted, and fails the test. */
async function site(t: TestContext, listener: RequestListener) {
  const server = http.createServer(listener).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: unknown) => {
    asked.push(String(input));
    return new Response("{}");
  });
  const key = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  t.after(() => {
    if (key !== undefined) process.env.ANTHROPIC_API_KEY = key;
    server.close();
    server.closeAllConnections();
    assert.deepEqual(asked, [], "only the link itself is opened");
  });
  const base = `http://people.test:${(server.address() as AddressInfo).port}`;
  const open = (address: string) =>
    readPublicPage(address, {
      isAllowed: (a) => a === "127.0.0.1",
      lookup: (_name, _options, done) => done(null, [{ address: "127.0.0.1", family: 4 }]),
    });
  return { base, open: (path: string) => open(base + path), profile: (path: string) => buildProfileFromPublicUrl(base + path, open) };
}

/** One site with one file at a time. */
async function shelf(t: TestContext) {
  let file: { type?: string; content: string | Buffer };
  const at = await site(t, (_req, res) => {
    if (file.type) res.setHeader("Content-Type", file.type);
    res.end(file.content);
  });
  return { ...at, put: (type: string | undefined, content: string | Buffer) => void (file = { type, content }) };
}

test("a link to a CV gives the words in it", async (t) => {
  const { put, open, profile } = await shelf(t);
  const cases: [string, string, string | undefined, string | Buffer][] = [
    ["a PDF", "/cv.pdf", "application/pdf", sample],
    ["a PDF at a plain address", "/files/17", "application/pdf; charset=binary", sample],
    ["a PDF without a type", "/files/17", undefined, sample],
    ["a PDF that's called a page", "/cv", "text/html", sample],
    ["a PDF that's called text", "/cv.txt", "text/plain", sample],
    ["a DOCX", "/cv", DOCX, docx(words)],
    ["a DOCX without a clear type", "/download", "application/octet-stream", docx(words)],
    ["a text file", "/cv", "text/plain; charset=utf-8", words],
    ["a text file without a clear type", "/cv.TXT", "application/octet-stream", words],
    ["a Markdown file", "/cv.md", "text/markdown", words],
    ["a Windows Unicode file", "/cv.txt", "text/plain", Buffer.from(`\ufeff${words}`, "utf16le")],
  ];
  for (const [what, path, type, content] of cases) {
    put(type, content);
    const read = await open(path);
    assert.ok(read.cv, what);
    assert.equal(read.body.trim(), words, what);
    assert.equal((await profile(path)).summary, words, what);
  }
  put("text/markdown", `# Ada <ada> Example\n\n${"Likes plants. ".repeat(500)}`);
  const long = (await profile("/cv.md")).summary;
  assert.match(long, /^# Ada <ada> Example Likes plants\. /);
  assert.ok(long.length > 2_900 && long.length <= 3_000, "as much as an uploaded CV adds");
});

test("a link to a file we can't read gets the same plain words as an upload", async (t) => {
  const { put, open } = await shelf(t);
  const cases: [string, string, string | undefined, string | Buffer, string][] = [
    ["an empty PDF", "/cv.pdf", "application/pdf", "", CV_EMPTY],
    ["an empty text file", "/cv.txt", "text/plain", "", CV_EMPTY],
    ["a scan", "/cv.pdf", "application/pdf", pdf("0 0 50 50 re f"), CV_NO_TEXT],
    ["a broken PDF", "/cv", "application/pdf", "not a pdf", CV_UNREADABLE_PDF],
    ["a PDF that's cut short", "/cv", undefined, sample.subarray(0, 40), CV_UNREADABLE_PDF],
    ["a broken DOCX", "/cv", DOCX, "not a zip", CV_UNREADABLE_DOCX],
    ["a DOCX that's cut short", "/cv", DOCX, docx(words).subarray(0, 700), CV_UNREADABLE_DOCX],
    ["a picture that's called text", "/cv.txt", "text/plain", picture, CV_NOT_TEXT],
    ["an older Word file", "/cv", "application/msword", Buffer.from("d0cf11e0a1b11ae10000", "hex"), CV_OLD_WORD],
    ["an older Word file by its name", "/cv.doc", undefined, Buffer.from("d0cf11e0a1b11ae10000", "hex"), CV_OLD_WORD],
  ];
  const errors = t.mock.method(console, "error", () => {});
  for (const [what, path, type, content, message] of cases) {
    put(type, content);
    await assert.rejects(open(`${path}?key=made-up`), (e: Error & { status?: number }) => {
      assert.equal(e.message, message, what);
      assert.ok(e.status === 400 || e.status === 422, what);
      return true;
    });
  }
  assert.doesNotMatch(JSON.stringify(errors.mock.calls.map((c) => c.arguments)), /made-up|people\.test/);
});

test("a link to anything else says what to do instead", async (t) => {
  const { put, open } = await shelf(t);
  const cases: [string, string, string | undefined, string | Buffer][] = [
    ["a picture", "/me.png", "image/png", picture],
    ["a picture named like a CV", "/cv.pdf", "image/png", picture],
    ["a picture that's called a page", "/me", "text/html", picture],
    ["a picture without a type", "/me", undefined, picture],
    ["a drawing", "/me.svg", "image/svg+xml", "<svg><text>Ada</text></svg>"],
    ["a zip", "/cv.zip", "application/zip", zip([["cv.txt", words]])],
    ["a zip named like a CV", "/cv.docx", DOCX, zip([["cv.txt", words]])],
    ["a rich text file", "/cv.rtf", "application/rtf", "{\\rtf1 Ada}"],
    ["a rich text file without a type", "/cv", undefined, "{\\rtf1 Ada}"],
    ["a program", "/cv", "application/octet-stream", "Ada"],
    ["data", "/cv.json", "application/json", "{}"],
  ];
  for (const [what, path, type, content] of cases) {
    put(type, content);
    await assert.rejects(open(path), { status: 422, message: LINK_NOT_READABLE }, what);
  }
});

test("a linked file may be as large as an upload, and a page as long as before", async (t) => {
  const { put, open } = await shelf(t);
  const large = (size: number) => Buffer.concat([sample, Buffer.alloc(size - sample.length, "\n")]);
  put("application/pdf", large(CV_MAX_BYTES));
  assert.equal((await open("/cv")).body.trim(), words);
  put("application/pdf", large(CV_MAX_BYTES + 1));
  await assert.rejects(open("/cv"), { status: 422, message: CV_TOO_BIG });
  put("text/plain", "x".repeat(CV_MAX_BYTES + 1));
  await assert.rejects(open("/cv"), { status: 422, message: CV_TOO_BIG });
  put("text/html", `<p>${"x".repeat(1_500_000)}`);
  await assert.rejects(open("/cv.pdf"), { status: 422, message: /^That page is too long/ });
  put("image/png", Buffer.concat([picture, Buffer.alloc(5_000_000)]));
  await assert.rejects(open("/me.png"), { status: 422, message: LINK_NOT_READABLE });
});

test("a compressed file that unpacks past the limit is stopped", async (t) => {
  const { open } = await site(t, (_req, res) => {
    res.writeHead(200, { "Content-Type": "application/pdf", "Content-Encoding": "gzip" });
    res.end(gzipSync(Buffer.concat([sample, Buffer.alloc(20_000_000)])));
  });
  await assert.rejects(open("/cv.pdf"), { status: 422, message: CV_TOO_BIG });
});

test("web pages are read as pages, whatever their address ends in", async (t) => {
  const { put, open, profile } = await shelf(t);
  const page = "<!doctype html><title>Ada Example | Plants</title><p>Botanist in caf\u00e9s.</p>";
  for (const [path, type] of [
    ["/ada", "text/html"], ["/view/cv.pdf", "text/html; charset=utf-8"], ["/ada", "application/xhtml+xml"],
    ["/ada", undefined], ["/cv.docx", "application/octet-stream"], ["/ada", "text/plain"],
    // Types that are written wrong, or that we don't know.
    ["/ada", "text/html, text/html"], ["/ada", "text/html charset=utf-8"], ["/ada", "html"], ["/cv.pdf", "text/x-page"],
  ] as const) {
    put(type, page);
    assert.deepEqual(await open(path), { body: page, finalUrl: (await profile(path)).sourceUrl }, `${path} ${type}`);
    const made = await profile(path);
    assert.deepEqual([made.displayName, made.fromSearch], ["Ada Example", false]);
    assert.match(made.summary, /^From page text: Ada Example \| Plants Botanist in cafés\.…$/);
  }
});

test("a page can start with a comment, and a drawing isn't a page", async (t) => {
  const { put, open } = await shelf(t);
  const page = '\ufeff<?xml version="1.0"?>\n<!-- Ada -->\n<!-- 2026 --><HTML><p>Ada</HTML>';
  put("unknown", page);
  assert.equal((await open("/ada")).body, page.slice(1));
  put("unknown", '<?xml version="1.0"?><svg><title>Ada</title></svg>');
  await assert.rejects(open("/ada"), { status: 422, message: LINK_NOT_READABLE });
});

test("HTML that's sent as plain text doesn't keep its tags", async (t) => {
  const { put, profile } = await shelf(t);
  for (const [content, summary] of [
    ["<h1>Ada Example</h1>\n<p class='x'>Botanist</p><script>no</script>", "Ada Example Botanist"],
    ["<p>Ada Example<br>Botanist", "Ada Example Botanist"],
    ["Ada Example, <b>botanist</b>", "Ada Example, botanist"],
    ["Ada <ada@example.org>, 2 < 3 and 5 > 4", "Ada <ada@example.org>, 2 < 3 and 5 > 4"],
  ] as const) {
    for (const [path, type] of [["/cv", "text/plain"], ["/cv.md", "text/markdown"]] as const) {
      put(type, content);
      assert.equal((await profile(path)).summary, summary, `${type} ${content}`);
    }
  }
});

test("only the page someone links to is opened, and a file keeps the address it was given", async (t) => {
  const seen: string[] = [];
  const { base, profile } = await site(t, (req, res) => {
    seen.push(req.url!);
    if (req.url!.startsWith("/share")) return void res.writeHead(302, { Location: "/kept/for-an-hour?at=1" }).end();
    if (req.url!.startsWith("/moved")) return void res.writeHead(301, { Location: "/ada" }).end();
    res.writeHead(200, { "Content-Type": req.url === "/ada" ? "text/html" : "application/pdf" });
    res.end(req.url === "/ada" ? "<p>Ada" : sample);
  });
  assert.equal((await profile("/share/cv?id=7")).sourceUrl, `${base}/share/cv?id=7`);
  assert.equal((await profile("/moved")).sourceUrl, `${base}/ada`);
  assert.deepEqual(seen, ["/share/cv?id=7", "/kept/for-an-hour?at=1", "/moved", "/ada"]);
});

/** `text` in an older character set, made by looking up which bytes each character is read from. */
function inSet(set: string, text: string): Buffer {
  const read = new TextDecoder(set);
  const bytes = new Map<string, number[]>();
  for (let a = 0x80; a < 0x100; a++) {
    for (let b = 0x40; b < 0x100; b++) bytes.set(read.decode(Uint8Array.of(a, b)), [a, b]);
  }
  for (let a = 0; a < 0x100; a++) bytes.set(read.decode(Uint8Array.of(a)), [a]);
  return Buffer.from(Array.from(text).flatMap((c) => bytes.get(c) ?? assert.fail(`${c} isn't in ${set}`)));
}

/** Japanese for older email and sites: only seven bits, with a sign at every change of alphabet. */
function inJis(text: string): Buffer {
  return Buffer.concat(text.split(/([^\x00-\x7f]+)/).map((part, i) => i % 2
    ? Buffer.concat([Buffer.from("\x1b$B"), Buffer.from(inSet("euc-jp", part).map((b) => b & 0x7f)), Buffer.from("\x1b(B")])
    : Buffer.from(part)));
}

const people: [string, string, string][] = [
  ["windows-1252", "Zoë Müller", "Universität Köln, “Straßen” – 5 €"],
  ["iso-8859-2", "Łucja Dvořák", "Żółta łódź i kůň"],
  ["windows-1254", "Çağla Işık", "Şişli, İstanbul"],
  ["iso-8859-7", "Ελένη Παππά", "Βοτανολόγος στην Αθήνα"],
  ["windows-1251", "Анна Щукина", "Ботаник, Київ і Москва"],
  ["koi8-r", "Анна Щукина", "Ботаник из Москвы"],
  ["windows-1255", "דנה לוי", "חוקרת צמחים"],
  ["windows-1256", "ليلى حداد", "باحثة في النبات"],
  ["windows-874", "สมศรี ใจดี", "นักพฤกษศาสตร์"],
  ["shift_jis", "山田花子", "植物学者です。いつも表を作っています"],
  ["euc-jp", "山田花子", "植物学者です。カフェも好き"],
  ["gbk", "王小明", "植物学家，住在北京"],
  ["gb18030", "王小明", "植物学家，住在北京"],
  ["big5", "陳怡君", "植物學家，住在臺北"],
  ["euc-kr", "김민수", "식물학자, 서울"],
];

test("a page is read in the character set it names", async (t) => {
  const { put, open, profile } = await shelf(t);
  const page = (name: string, about: string, head = "") => `<html>${head}<title>${name} | ${about}</title><p>${about}</html>`;
  const check = async (what: string, name: string, about: string) => {
    const made = await profile("/me");
    const summary = made.summary.replace("<!-- --> ", "");
    assert.deepEqual([made.displayName, summary], [name, `From page text: ${name} | ${about} ${about}…`], what);
  };
  for (const [set, name, about] of people) {
    const other = set === "koi8-r" ? "windows-1251" : "koi8-r";
    const older = `<META content='text/html; charset=${set}' http-equiv=Content-Type>`;
    const ways: [string, string, string][] = [
      ["header", `text/html; charset=${set}`, ""],
      ["header in quotes and capitals", `Text/HTML;Charset="${set.toUpperCase()}"`, ""],
      ["page", "text/html", `<meta charset="${set}">`],
      ["older way in a page", "text/html", older],
      ["XML line", "application/xhtml+xml", `<?xml version="1.0" encoding='${set}'?>`],
      ["both", `text/html; charset=${set}`, older],
      ["both, and the header counts", `text/html; charset=${set}`, `<meta charset=${other}>`],
      ["a header we don't know", "text/html; charset=made-up", older],
      ["a comment and a description first", "text/html",
        `<!-- <meta charset=${other}> --><meta name=description content="charset=${other}"><meta charset=made-up>${older}`],
    ];
    for (const [how, type, head] of ways) {
      put(type, inSet(set, page(name, about, head)));
      await check(`${set}, ${how}`, name, about);
    }
    // Some servers name one set for every page.
    put(`text/html; charset=${set}`, page(name, about, `<meta charset=${other}>`));
    await check(`UTF-8 that's called ${set}`, name, about);
    put(`text/plain; charset=${set}`, inSet(set, `${name}, ${about}`));
    assert.equal((await profile("/cv.txt")).summary, `${name}, ${about}`, `a text file in ${set}`);
  }
  const [name, about] = ["山田花子", "植物学者です"];
  put("text/html; charset=iso-2022-jp", inJis(page(name, about)));
  await check("the header, for seven-bit Japanese", name, about);
  const wide = Buffer.from(`\ufeff${page(name, about)}`, "utf16le");
  for (const [how, type, content] of [
    ["a mark at the start", "text/html; charset=utf-8", wide],
    ["a mark at the start, big endian", "text/html", Buffer.from(wide).swap16()],
    ["no mark", "text/html; charset=utf-16le", wide.subarray(2)],
  ] as const) {
    put(type, content);
    await check(`UTF-16 with ${how}`, name, about);
  }
  put("text/html; charset=utf-16", page(name, about, "<meta charset=utf-16>"));
  await check("UTF-8 that's called UTF-16", name, about);
  // Some Windows editors start a file with a mark that says UTF-8, and it counts before any name.
  for (const set of ["iso-8859-1", "windows-1251", "gbk"]) {
    for (const [type, head] of [[`text/html; charset=${set}`, ""], ["text/html", `<meta charset=${set}>`]] as const) {
      put(type, `\ufeff${page("Jane Doe", "Gardener", head)}`);
      await check(`plain letters after a UTF-8 mark, called ${set}`, "Jane Doe", "Gardener");
    }
    put(`text/plain; charset=${set}`, "\ufeffJane Doe, gardener");
    assert.equal((await profile("/cv.txt")).summary, "Jane Doe, gardener", set);
  }
  // Nobody says, or nobody we understand: UTF-8, as before.
  for (const type of ["text/html", "text/html; charset=", "text/html; charset=made-up"]) {
    put(type, page(name, about));
    await check(type, name, about);
    put(type, Buffer.from("<p>Zoë", "latin1"));
    assert.equal((await open("/me")).body, "<p>Zo\ufffd", type);
  }
  put("text/html; charset=windows-1251", Buffer.concat([Buffer.from(page(name, about)), Buffer.from([0xe9])]));
  assert.match((await open("/me")).body, /^<html><title>山田花子/);
});

test("a picture isn't a page, whatever character set it comes with", async (t) => {
  const { put, open } = await shelf(t);
  const mark = Buffer.from([0xff, 0xfe]);
  for (const set of [...people.map(([name]) => name), "iso-2022-jp", "utf-16le", "utf-16be", "made-up"]) {
    put(`text/html; charset=${set}`, picture);
    await assert.rejects(open("/me"), { status: 422, message: LINK_NOT_READABLE }, set);
    put("text/html", Buffer.concat([Buffer.from(`<meta charset=${set}>`), picture]));
    await assert.rejects(open("/me"), { status: 422, message: LINK_NOT_READABLE }, `${set} in the page`);
    put(`text/plain; charset=${set}`, picture);
    await assert.rejects(open("/cv.txt"), { status: 400, message: CV_NOT_TEXT }, `${set} as text`);
  }
  put("text/html", Buffer.concat([mark, picture]));
  await assert.rejects(open("/me"), { status: 422, message: LINK_NOT_READABLE });
});

test("coded characters on a page are shown as what they stand for", async (t) => {
  const { put, profile } = await shelf(t);
  for (const [title, name] of [
    ["Ana&#8217;s lab &amp; garden &mdash; home", "Ana’s lab & garden"],
    ["Jo&atilde;o Magalh&#xE3;es | Porto", "João Magalhães"],
    ["&Lstrok;ucja Dvo&rcaron;&aacute;k", "Łucja Dvořák"],
    ["Zo&euml M&uuml;ller", "Zoë Müller"],
    ["Anne-Marie O&#146;Neil - Home", "Anne-Marie O’Neil"],
    ["Jane Doe--Home", "Jane Doe"],
    ["&lt;b&gt; explained", "<b> explained"],
    ["&amp;lt; explained", "&lt; explained"],
    ["R&D at A&B; a?x=1&lang=en &constructor;", "R&D at A&B; a?x=1&lang=en &constructor;"],
    ["Ada&#0;&#xD800;&#99999999999; &#x1F331;", "Ada\ufffd\ufffd\ufffd 🌱"],
  ] as const) {
    for (const page of [`<title>${title}</title><p>${title}`, `<meta property="og:title" content="${title}"><p>${title}`]) {
      put("text/html", page);
      const made = await profile("/me");
      assert.equal(made.displayName, name, page);
      assert.ok(made.summary.includes(name), made.summary);
    }
  }
  put("text/html", "<title>A\0da</title><p>Bot\0anist &lt;script&gt; and &lt;/p&gt;&nbsp;&nbsp;fan" + " of plants".repeat(9));
  const made = await profile("/me");
  assert.deepEqual([made.displayName, made.summary], ["Ada", "From page text: Ada Botanist <script> and </p> fan" + " of plants".repeat(9) + "…"]);
});

test("a PDF or DOCX that writes about tags keeps its words", async (t) => {
  const { put, profile } = await shelf(t);
  const cv = "Ada <ada@example.org> fixed </style> and </p> &amp; more <b>";
  const inWord = cv.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  for (const [type, content] of [
    ["application/pdf", pdf(`BT /F1 5 Tf 5 100 Td (${cv}) Tj ET`)], [DOCX, docx(inWord)],
  ] as const) {
    put(type, content);
    assert.equal((await profile("/cv")).summary, cv, type);
  }
});

test("long and untidy pages stay quick in every character set", async (t) => {
  const { put, profile } = await shelf(t);
  const size = 1_500_000;
  for (const set of ["utf-8", "windows-1251", "shift_jis", "iso-2022-jp", "gb18030", "utf-16le", "made-up"]) {
    for (const piece of ["&", "&#", "&#1", "&#x1f331;", "&eacute;", "&a", "<!--", "<meta a", "charset=", "\x1b$B", "\xe9", "\x81\x30"]) {
      const start = process.cpuUsage().user;
      put(`text/html; charset=${set}`, Buffer.from(piece.repeat(size / piece.length), "latin1"));
      await profile("/me").catch((e) => assert.equal(e.message, LINK_NOT_READABLE));
      const ms = (process.cpuUsage().user - start) / 1000;
      assert.ok(ms < 2_000, `${JSON.stringify(piece)} in ${set}: ${ms} ms`);
    }
  }
});
