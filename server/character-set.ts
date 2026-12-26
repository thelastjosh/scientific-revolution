/** Which character set the bytes of a page or text file are in, and whether they are words at all. */

/** Where a page may name its character set. Browsers look in the first part only, and so do we. */
const FIRST_PART = 4096;

/** The name that decoders use for `label`, such as "windows-1252" for "latin1". Null for one we don't know. */
function known(label: string | undefined): string | null {
  if (!label) return null;
  try {
    return new TextDecoder(label).encoding;
  } catch {
    return null;
  }
}

/** The set in `text/html; charset=koi8-r`. Some servers send two, or leave out the semicolon. */
function setInType(type: string): string | null {
  for (const [, label] of Array.from(type.matchAll(/[;,\s]charset\s*=\s*["']?([^\s"';,]+)/gi))) {
    const set = known(label);
    if (set) return set;
  }
  return null;
}

/** `name="value"` inside a tag. */
const VALUE = /([^\s"'<>/=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+))/g;

/** The set a page names in its own first lines: `<meta charset>`, the older `http-equiv` one, or an XML line. */
function setInPage(content: Buffer): string | null {
  const start = content.toString("latin1", 0, FIRST_PART);
  for (const [tag] of Array.from(start.matchAll(/<!--[\s\S]*?(?:-->|$)|<\?xml\s[^<>]*>|<meta[\s/][^<>]*>/gi))) {
    if (tag.startsWith("<!--")) continue;
    const values = new Map<string, string>();
    for (const [, name, double, single, bare] of Array.from(tag.matchAll(VALUE))) {
      values.set(name!.toLowerCase(), (double ?? single ?? bare)!);
    }
    const label = tag.startsWith("<?") ? values.get("encoding") : values.get("charset");
    const older = /^\s*content-type\s*$/i.test(values.get("http-equiv") ?? "") ? values.get("content") : undefined;
    const set = known(label) ?? setInType(` ${older ?? ""}`);
    // We could read its name, so it can't be in a set where every character takes two bytes.
    if (set) return set.startsWith("utf-16") ? "utf-8" : set;
  }
  return null;
}

/**
 * True when nearly all characters beyond plain English ones are good UTF-8. That doesn't happen by accident, except
 * in a word or two, and many servers name an older set for every page they have.
 */
function isUtf8(content: Buffer): boolean {
  let good = 0;
  let bad = 0;
  const text = new TextDecoder().decode(content);
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 0xfffd) bad += 1;
    else if (code > 0x7f) good += 1;
  }
  return good > 0 && good >= bad * 9;
}

/**
 * The set to read `content` in: what its first bytes say, then what the server says, then what a page says itself.
 * UTF-8 when nobody names one we know, or when it plainly is UTF-8 after all.
 */
export function characterSet(content: Buffer, contentType: string, isPage: boolean): string {
  if (content[0] === 0xff && content[1] === 0xfe) return "utf-16le";
  if (content[0] === 0xfe && content[1] === 0xff) return "utf-16be";
  if (content[0] === 0xef && content[1] === 0xbb && content[2] === 0xbf) return "utf-8";
  const set = setInType(contentType) ?? (isPage ? setInPage(content) : null) ?? "utf-8";
  // In UTF-16 every tag, space and digit has a zero byte.
  if (set.startsWith("utf-16")) return content.subarray(0, FIRST_PART).includes(0) ? set : "utf-8";
  return set === "utf-8" || isUtf8(content) ? "utf-8" : set;
}

/** In UTF-16 any two bytes make a character, so a picture has plenty that mean nothing. */
const ODD_UTF_16 = new RegExp("[\\0-\\x08\\x0e-\\x1f\\x7f-\\x9f\\ufffd\\p{Cn}\\p{Co}\\p{Cs}]", "gu");

function count(text: string, characters: RegExp): number {
  return text.match(characters)?.length ?? 0;
}

/** `content` as text, or null for the inside of a picture, a zip or another file that isn't words. */
export function readWords(content: Buffer, set: string): string | null {
  const text = new TextDecoder(set).decode(content);
  let odd: number;
  if (set === "utf-8") odd = count(text, /[\x00-\x08\x0e-\x1f\x7f-\x9f]/g);
  else if (set.startsWith("utf-16")) odd = count(text, ODD_UTF_16);
  else {
    // Older sets can make letters of almost any bytes, so count before they do. One of them switches alphabets with \x1b.
    const bytes = content.toString("latin1");
    odd = count(set === "iso-2022-jp" ? bytes.replace(/\x1b[$(][@-J]/g, "") : bytes, /[\x00-\x08\x0e-\x1f\x7f]/g);
  }
  return odd > text.length * 0.02 || /^\s*(%!PS|\{\\rtf)/.test(text) ? null : text;
}
