import {
  CV_BUSY,
  CV_EMPTY,
  CV_NO_TEXT,
  CV_NOT_TEXT,
  CV_UNREADABLE_DOCX,
  CV_UNREADABLE_PDF,
  CV_WRONG_TYPE,
  cvKind,
  cvTypeProblem,
} from "@shared/cv-file";
import { readPacked } from "./cv-reader";
import { ForThePerson } from "./errors";

/** A problem with the file itself, in words for the person who sent it. */
function fileProblem(message: string): Error {
  return Object.assign(new Error(message), { status: 400 });
}

/** Files read at once. Each has its own process, so this also limits their memory together. */
const MAX_AT_ONCE = 2;
const MAX_WAIT_MS = 20_000;
let reading = 0;
const waiting: (() => void)[] = [];

/** Runs `work` when it's this file's turn, in the order they came. */
async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  if (reading < MAX_AT_ONCE) reading += 1;
  else {
    await new Promise<void>((resolve, reject) => {
      const start = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        waiting.splice(waiting.indexOf(start), 1);
        reject(new ForThePerson(CV_BUSY));
      }, MAX_WAIT_MS);
      waiting.push(start);
    });
  }
  try {
    return await work();
  } finally {
    // The next one takes this one's place.
    const next = waiting.shift();
    if (next) next();
    else reading -= 1;
  }
}

function decodeText(buffer: Buffer): string {
  // Windows Notepad's "Unicode" files are UTF-16, and say so in their first two bytes.
  if (buffer[0] === 0xff && buffer[1] === 0xfe) return new TextDecoder("utf-16le").decode(buffer);
  if (buffer[0] === 0xfe && buffer[1] === 0xff) return new TextDecoder("utf-16be").decode(buffer);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    // Older Windows text files, where an accented letter is a single byte.
    return new TextDecoder("windows-1252").decode(buffer);
  }
}

/** Null when the file is something else with a text file's name. */
function readPlainText(buffer: Buffer): string | null {
  const text = decodeText(buffer);
  // PDF, PostScript and RTF can be made of ordinary characters, so go by how they start.
  const otherFormat = /^\s*(%PDF-|%!PS|\{\\rtf)/.test(text);
  // Pasted text can carry a stray control character. Other kinds of file are full of them.
  const controls = text.match(/[\x00-\x08\x0e-\x1f\x7f-\x9f]/g)?.length ?? 0;
  if (otherFormat || text.includes("\0") || controls > text.length * 0.02) return null;
  return text;
}

/** Reads a CV's text, or throws a `fileProblem`. */
export async function extractCvText(input: {
  filename: string;
  mimeType: string;
  contentBase64: string;
}) {
  const kind = cvKind(input.filename, input.mimeType);
  if (!kind) throw fileProblem(cvTypeProblem(input.filename, input.mimeType) ?? CV_WRONG_TYPE);
  const buffer = Buffer.from(input.contentBase64, "base64");
  if (!buffer.length) throw fileProblem(CV_EMPTY);

  let text: string | null;
  if (kind === "text") {
    text = readPlainText(buffer);
    if (text === null) throw fileProblem(CV_NOT_TEXT);
  } else {
    text = await inTurn(() => readPacked(kind, buffer));
    if (text === null) throw fileProblem(kind === "pdf" ? CV_UNREADABLE_PDF : CV_UNREADABLE_DOCX);
  }

  const summary = text.replace(/\s+/g, " ").trim().slice(0, 3000);
  if (!summary) throw fileProblem(CV_NO_TEXT);
  const manifestAppendBlock = [
    "## CV Import",
    `Source file: ${input.filename}`,
    "",
    summary,
  ].join("\n");

  return {
    extractedText: text,
    summary,
    manifestAppendBlock,
  };
}

