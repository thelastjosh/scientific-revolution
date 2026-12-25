/** One cell of a CSV file. */
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? "" : String(v);
  // A leading apostrophe tells a spreadsheet to show the text as it is.
  if (/^[=+\-@\t\r\n]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
