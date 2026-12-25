import mammoth from "mammoth";
import {
  CV_EMPTY,
  CV_NO_TEXT,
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

  let text: string;
  try {
    if (PDFParse) text = await readPdf(PDFParse, buffer);
    else if (kind === "docx") text = (await mammoth.extractRawText({ buffer })).value ?? "";
    else text = buffer.toString("utf8");
  } catch (error) {
    // The kind of error only: parser messages can quote the file.
    console.warn(`[onboarding-cv] could not read a ${kind} file:`, (error as Error)?.name);
    throw new Error(CV_UNREADABLE);
  }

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

