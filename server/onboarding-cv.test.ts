import assert from "node:assert/strict";
import { test } from "node:test";
import { deflateRawSync } from "node:zlib";
import {
  CV_EMPTY,
  CV_MAX_BYTES,
  CV_NO_TEXT,
  CV_NOT_TEXT,
  CV_OLD_WORD,
  CV_TOO_BIG,
  CV_UNREADABLE_DOCX,
  CV_UNREADABLE_PDF,
  CV_WRONG_TYPE,
  cvFileProblem,
} from "@shared/cv-file";
import { extractCvText } from "./onboarding-cv-service";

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
