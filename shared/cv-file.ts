/** Which CV files Sourceful can read. The pickers, the chat and the server all use this list. */

/** For a file input's `accept`. */
export const CV_ACCEPT = ".pdf,.docx,.txt,.md";

/**
 * Uploads travel as base64, a third larger than the file, and Vercel turns
 * away requests over 4.5 MB. So 3 MB is the largest round size that arrives.
 */
export const CV_MAX_BYTES = 3 * 1024 * 1024;

export const CV_WRONG_TYPE = "Unsupported file type. Use PDF, DOCX, TXT, or MD.";
export const CV_OLD_WORD =
  "We can't open older Word files (.doc). Please save it as a PDF or DOCX and try again.";
export const CV_EMPTY = "That file is empty. Please try another one.";
export const CV_TOO_BIG =
  "That file is over 3 MB, which is more than we can take. Please try a smaller copy, or save just the text.";
export const CV_NO_TEXT =
  "We couldn't find any text in that file. If it's a scan or a photo, please try a copy with text you can select.";
export const CV_UNREADABLE_PDF = "We couldn't read that PDF. Please try a DOCX or TXT file.";
export const CV_UNREADABLE_DOCX = "We couldn't read that file. Please try a DOCX, PDF or TXT file.";
export const CV_NOT_TEXT =
  "That file is named like a text file, but there's something else inside. Please open it in the app it came from and save it as a PDF or DOCX.";
/** When many files arrive at once, and when one person sends many. */
export const CV_BUSY = "We're reading a lot of files right now. Please try again in a minute.";
export const CV_TOO_MANY = "That's a lot of files and links in a short time. Please try again in a few minutes.";

/** For a link to something that is neither a page nor a CV. */
export const LINK_NOT_READABLE =
  "That link opens something we can't read. Please upload your CV as a PDF or DOCX, or just tell us about yourself in the chat.";

export type CvKind = "pdf" | "docx" | "text";

/** Goes by the end of the file's name, and by its type when the name doesn't say. */
export function cvKind(filename: string, mimeType: string): CvKind | null {
  const ending = /\.([^.\s]+)$/.exec(filename.trim().toLowerCase())?.[1];
  if (ending === "pdf" || ending === "docx") return ending;
  if (ending === "txt" || ending === "md") return "text";
  const mime = mimeType.toLowerCase();
  if (mime.startsWith("application/pdf")) return "pdf";
  if (mime.includes("wordprocessingml.document")) return "docx";
  if (mime.startsWith("text/plain") || mime.startsWith("text/markdown")) return "text";
  return null;
}

export function cvTypeProblem(filename: string, mimeType: string): string | null {
  if (cvKind(filename, mimeType)) return null;
  const oldWord = /\.doc$/i.test(filename.trim()) || mimeType.toLowerCase() === "application/msword";
  return oldWord ? CV_OLD_WORD : CV_WRONG_TYPE;
}

/** What to tell someone about a file we can't take, or null when it's fine to send. */
export function cvFileProblem(file: { name: string; type: string; size: number }): string | null {
  const wrongType = cvTypeProblem(file.name, file.type);
  if (wrongType) return wrongType;
  if (file.size === 0) return CV_EMPTY;
  return file.size > CV_MAX_BYTES ? CV_TOO_BIG : null;
}
