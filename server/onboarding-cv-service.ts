import mammoth from "mammoth";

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

function summarizeText(text: string): string {
  const compact = text.replace(/\s+/g, " ").trim();
  if (!compact) return "No readable text could be extracted from this CV.";
  return compact.slice(0, 3000);
}

/** A problem with the file itself, in words for the person who sent it. */
function fileProblem(message: string): Error {
  return Object.assign(new Error(message), { status: 400 });
}

export async function extractCvText(input: {
  filename: string;
  mimeType: string;
  contentBase64: string;
}) {
  const fileNameLower = input.filename.toLowerCase();
  const mimeLower = input.mimeType.toLowerCase();
  const buffer = Buffer.from(input.contentBase64, "base64");
  if (!buffer.length) throw fileProblem("That file is empty. Please try another one.");

  let text = "";
  if (
    mimeLower.includes("pdf") ||
    fileNameLower.endsWith(".pdf")
  ) {
    try {
      await ensurePdfCanvasPolyfills();
      const { PDFParse } = await import("pdf-parse");
      const parser = new PDFParse({ data: buffer });
      const parsed = await parser.getText();
      text = parsed.text ?? "";
    } catch (error) {
      console.warn("[onboarding-cv] PDF parsing unavailable in runtime");
      throw fileProblem("We couldn't read that PDF. Please try a DOCX or TXT file.");
    }
  } else if (
    mimeLower.includes("word") ||
    mimeLower.includes("docx") ||
    fileNameLower.endsWith(".docx")
  ) {
    const parsed = await mammoth.extractRawText({ buffer }).catch(() => {
      throw fileProblem("We couldn't read that file. Please try a DOCX, PDF or TXT file.");
    });
    text = parsed.value ?? "";
  } else if (
    mimeLower.includes("text/plain") ||
    fileNameLower.endsWith(".txt") ||
    fileNameLower.endsWith(".md")
  ) {
    text = buffer.toString("utf8");
  } else {
    throw fileProblem("Unsupported file type. Use PDF, DOCX, TXT, or MD.");
  }

  const summary = summarizeText(text);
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

