/**
 * Reads the words in a PDF or DOCX, in a process of its own, so that reading can
 * be stopped at any moment and the server carries on.
 */
import { spawn } from "node:child_process";
import { logFailure } from "./errors";

export type Packed = "pdf" | "docx";

// Real CVs stay well under these: 200 full pages take about 180 MB and one second.
const MAX_MEMORY_BYTES = 400_000_000;
const MAX_MS = 8_000;
/** From longer PDFs, we read the first pages. */
const MAX_PDF_PAGES = 200;
const MAX_CHARACTERS = 2_000_000;

/** Reading keeps its thread busy, so a second one keeps an eye on it. */
const WATCH = `
setInterval(() => {
  if (process.memoryUsage.rss() > ${MAX_MEMORY_BYTES} || process.uptime() * 1000 > ${MAX_MS}) {
    process.kill(process.pid, "SIGKILL");
  }
}, 20);`;

/** What the other process runs. It's text, so there's no extra file that could go missing when the site is built. */
const READER = `
import { Worker } from "node:worker_threads";
new Worker(${JSON.stringify(WATCH)}, { eval: true });
process.once("disconnect", () => process.exit());

async function pdfReader() {
  const { DOMMatrix, ImageData, Path2D } = await import("@napi-rs/canvas");
  Object.assign(globalThis, { DOMMatrix, ImageData, Path2D });
  const { PDFParse } = await import("pdf-parse");
  return async (data) => (await new PDFParse({ data }).getText({ pageJoiner: "", first: ${MAX_PDF_PAGES} })).text;
}

async function docxReader() {
  const { default: mammoth } = await import("mammoth");
  return async (buffer) => (await mammoth.extractRawText({ buffer })).value;
}

const textOf = await (process.argv.at(-1) === "pdf" ? pdfReader() : docxReader());
process.once("message", async (file) => {
  let answer;
  try {
    answer = { text: (await textOf(Buffer.from(file))).slice(0, ${MAX_CHARACTERS}) };
  } catch (error) {
    // Only its name: the message can quote the file.
    answer = { failed: String(error?.name) };
  }
  process.send(answer);
});
process.send("ready");`;

const NOT_STARTED = Symbol("not started");

/** The words in the file, or null when it can't be read or asks too much. */
export async function readPacked(kind: Packed, file: Buffer): Promise<string | null> {
  const text = await readApart(kind, file);
  if (text !== NOT_STARTED) return text;
  console.error("[onboarding-cv] reader didn't start, so reading here");
  try {
    return (await readHere(kind, file)).slice(0, MAX_CHARACTERS);
  } catch (error) {
    logFailure("onboarding-cv", error);
    return null;
  }
}

async function readApart(kind: Packed, file: Buffer): Promise<string | null | typeof NOT_STARTED> {
  const reader = spawn(process.execPath, ["--input-type=module", "--eval", READER, kind], {
    // Packages are looked up from here. Built for the live site, it's the server's own folder.
    cwd: typeof __dirname === "string" ? __dirname : process.cwd(),
    // It has no use for our keys.
    env: { LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH } as NodeJS.ProcessEnv,
    serialization: "advanced",
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  try {
    return await new Promise((resolve) => {
      let ready = false;
      reader.on("message", (said: "ready" | { text: string } | { failed: string }) => {
        if (said === "ready") {
          ready = true;
          reader.send(file, () => {}); // If it has stopped, "exit" says so.
        } else if ("text" in said) resolve(said.text);
        else {
          console.error(`[onboarding-cv] ${kind} ${/^\w{1,40}$/.test(said.failed) ? said.failed : "unknown error"}`);
          resolve(null);
        }
      });
      reader.on("error", () => {
        if (!ready) resolve(NOT_STARTED);
      });
      reader.once("exit", (_code, signal) => {
        // One that was stopped, even before it began, isn't tried again here: the machine may be too busy.
        if (!ready && !signal) return resolve(NOT_STARTED);
        console.error(`[onboarding-cv] ${kind} stopped`);
        resolve(null);
      });
    });
  } finally {
    reader.removeAllListeners("exit");
    reader.kill("SIGKILL");
  }
}

/** Only for a machine that can't start another process. It can't be stopped halfway, so it reads less. */
async function readHere(kind: Packed, buffer: Buffer): Promise<string> {
  if (kind === "docx") {
    const { default: mammoth } = await import("mammoth");
    return (await mammoth.extractRawText({ buffer })).value;
  }
  // The PDF library expects these from a browser.
  const { DOMMatrix, ImageData, Path2D } = await import("@napi-rs/canvas");
  Object.assign(globalThis, { DOMMatrix, ImageData, Path2D });
  const { PDFParse } = await import("pdf-parse");
  const parser = new PDFParse({ data: buffer });
  try {
    // By default the parser adds "-- 1 of 2 --" after each page, which would hide an empty scan.
    return (await parser.getText({ pageJoiner: "", first: 20 })).text;
  } finally {
    await parser.destroy();
  }
}
