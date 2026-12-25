/** Text people typed, made ready for an email. */
export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Escaped, with its line breaks kept. */
export function escapeLines(s: string): string {
  return escapeHtml(s).replace(/\r\n?|\n/g, "<br/>");
}

/** A subject is a single line. */
export function oneLine(s: string): string {
  return s.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").trim();
}
