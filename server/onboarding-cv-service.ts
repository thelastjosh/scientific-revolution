import mammoth from "mammoth";
import {
  CV_EMPTY,
  CV_NO_TEXT,
  CV_NOT_TEXT,
  CV_PDF_UNAVAILABLE,
  CV_UNREADABLE,
  CV_WRONG_TYPE,
  cvKind,
  cvTypeProblem,
  type CvKind,
} from "@shared/cv-file";

type PdfReader = typeof import("pdf-parse").PDFParse;

let canvasPolyfillReady = false;

async function ensurePdfCanvasPolyfills(): Promise<void> {
  if (canvasPolyfillReady) return;
  const canvasMod = await import("@napi-rs/canvas");
  const g = globalThis as {
    DOMMatrix?: unknown;
    ImageData?: unknown;
    Path2D?: unknown;
  };
  if (!g.DOMMatrix && "DOMMatrix" in canvasMod) g.DOMMatrix = canvasMod.DOMMatrix;
  if (!g.ImageData && "ImageData" in canvasMod) g.ImageData = canvasMod.ImageData;
  if (!g.Path2D && "Path2D" in canvasMod) g.Path2D = canvasMod.Path2D;
  canvasPolyfillReady = true;
}

async function loadPdfReader() {
  try {
    await ensurePdfCanvasPolyfills();
    return (await import("pdf-parse")).PDFParse;
  } catch (error) {
    console.error("[onboarding-cv] the PDF reader did not load:", error);
    return null;
  }
}

async function readPdf(PDFParse: PdfReader, buffer: Buffer): Promise<string> {
  const parser = new PDFParse({ data: buffer });
  try {
    // By default the parser adds "-- 1 of 2 --" after each page, which would hide an empty scan.
    const parsed = await parser.getText({ pageJoiner: "" });
    return parsed.text ?? "";
  } finally {
    await parser.destroy();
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

/** Reads a CV's text. Throws an error whose message can be shown to the person who sent it. */
export async function extractCvText(input: {
  filename: string;
  mimeType: string;
  contentBase64: string;
}) {
  const kind = cvKind(input.filename, input.mimeType);
  if (!kind) throw new Error(cvTypeProblem(input.filename, input.mimeType) ?? CV_WRONG_TYPE);
  const buffer = Buffer.from(input.contentBase64, "base64");
  if (!buffer.length) throw new Error(CV_EMPTY);

  const PDFParse = kind === "pdf" ? await loadPdfReader() : null;
  if (kind === "pdf" && !PDFParse) throw new Error(CV_PDF_UNAVAILABLE);

  let text: string | null;
  try {
    if (PDFParse) text = await readPdf(PDFParse, buffer);
    else if (kind === "docx") text = (await mammoth.extractRawText({ buffer })).value ?? "";
    else text = readPlainText(buffer);
  } catch (error) {
    // The kind of error only: parser messages can quote the file.
    console.warn(`[onboarding-cv] could not read a ${kind} file:`, (error as Error)?.name);
    throw new Error(CV_UNREADABLE);
  }

  if (text === null) throw new Error(CV_NOT_TEXT);
  const summary = text.replace(/\s+/g, " ").trim().slice(0, 3000);
  if (!summary) throw new Error(CV_NO_TEXT);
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

