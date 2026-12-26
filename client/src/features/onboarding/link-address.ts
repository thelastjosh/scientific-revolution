/** Finds a link's address in what was said, also when it's written a little differently. */

function pageAt(address: string): URL | null {
  try {
    return new URL(/^https?:\/\//i.test(address) ? address : `https://${address}`);
  } catch {
    return null;
  }
}

/** What someone typed as a link, with "https://" in front if they left it off. Null when it can't be one. */
export function usableLink(typed: string): string | null {
  const page = pageAt(typed.trim());
  // Every public site has a dot in its name. With a name before an "@", it's an email address.
  if (!page || !/[^.]\.[^.]/.test(page.hostname) || page.username || page.password) return null;
  return /^https?:\/\//i.test(typed.trim()) ? typed.trim() : `https://${typed.trim()}`;
}

const withoutWww = (host: string) => host.toLowerCase().replace(/^www\./, "");

function pathOf(url: URL): string {
  const path = url.pathname.replace(/\/+$/, "");
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/** "example.org" for "https://www.example.org/a/page?and=more". */
export function siteName(address: string): string {
  const page = pageAt(address);
  return page ? withoutWww(page.hostname) : "you added";
}

/** The same page, also with a part after the "?" left off or added on. */
function samePage(found: URL, page: URL): boolean {
  if (withoutWww(found.host) !== withoutWww(page.host) || pathOf(found) !== pathOf(page)) return false;
  if (found.hash && page.hash && found.hash !== page.hash) return false;
  const a = Array.from(found.searchParams, String);
  const b = Array.from(page.searchParams, String);
  // "watch" says nothing about "watch?v=1", which can be another page.
  return a.every((p) => b.includes(p)) || (b.length > 0 && b.every((p) => a.includes(p)));
}

/** The very same address, give or take "www." and the order of what comes after the "?". */
function sameAddress(a: URL, b: URL): boolean {
  const query = (url: URL) => Array.from(url.searchParams, String).sort().join("\n");
  return samePage(a, b) && query(a) === query(b) && a.hash === b.hash;
}

/** Whether an address can stop here: at the end, a space or bracket, a full stop, or another script. */
const CAN_STOP_BEFORE = new RegExp(
  "^(?:$|[\\s<>\",;()[\\]{}'*|`\\\\]|[.:!?_~/=+-]+(?![\\p{L}\\p{N}/?#&=%_-])|(?!\\p{Script=Latin})[^\\x00-\\x7f])",
  "u",
);
const NOT_A_LETTER = new RegExp("[^\\p{L}\\p{N}]", "gu");
const INSIDE_A_NAME = new RegExp("[\\p{L}\\p{N}.@-]$", "u");

/**
 * Puts the site's name where the address was. Every other word stays as it is, and so do the
 * addresses in `kept`, which can be the same page without the part after the "?".
 */
export function withoutAddress(text: string, address: string, kept: string[] = []): string {
  const page = pageAt(address);
  if (!page) return text;
  // An address with other letters in it, such as "bücher.example", has a second spelling.
  const asWritten = address.replace(/^https?:\/\//i, "").split(/[/?#:]/)[0]!;
  const afterHost = address.replace(/^https?:\/\//i, "").slice(asWritten.length);
  const staying = kept
    .map(pageAt)
    .filter((other): other is URL => other !== null && !sameAddress(other, page));
  const hosts = [page.hostname, asWritten]
    .map((host) => withoutWww(host).replace(NOT_A_LETTER, "\\$&"))
    .join("|");
  const start = new RegExp(`(https?://)?(?:www\\.)?(?:${hosts})`, "gi");

  let result = "";
  let copied = 0;
  for (let m = start.exec(text); m; m = start.exec(text)) {
    // Part of a longer name, or of an email address.
    if (!m[1] && INSIDE_A_NAME.test(text.slice(0, m.index))) continue;
    const after = text.slice(start.lastIndex);
    const replaceUpTo = (end: number) => {
      result += text.slice(copied, m!.index) + siteName(address);
      copied = start.lastIndex + end;
      start.lastIndex = copied;
    };
    // Just as they typed it, which can have a space in it.
    if (after.startsWith(afterHost) && CAN_STOP_BEFORE.test(after.slice(afterHost.length))) {
      replaceUpTo(afterHost.length);
      continue;
    }
    const rest = /^[^\s<>"]*/.exec(after)![0];
    for (let end = rest.length; end >= 0; end -= 1) {
      if (!CAN_STOP_BEFORE.test(rest.slice(end))) continue;
      const found = pageAt(m[0] + rest.slice(0, end));
      if (!found || !samePage(found, page)) continue;
      if (!staying.some((other) => sameAddress(found, other))) replaceUpTo(end);
      break;
    }
  }
  return result + text.slice(copied);
}
