/** Reads a public web page or CV someone linked to. Only addresses on the public internet are ever connected to. */
import { lookup as dnsLookup, type LookupAddress, type LookupAllOptions, type LookupOptions } from "node:dns";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP } from "node:net";
import type { Readable } from "node:stream";
import { createGunzip } from "node:zlib";
import { CV_MAX_BYTES, CV_OLD_WORD, CV_TOO_BIG, LINK_NOT_READABLE, cvKind, type CvKind } from "@shared/cv-file";
import { characterSet, readWords } from "./character-set";
import { extractCvText } from "./onboarding-cv-service";

const TIMEOUT_MS = 15_000;
const MAX_PAGE_BYTES = 1_500_000;
const MAX_REDIRECTS = 5;

const special = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16],
  ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3],
] as const) special.addSubnet(net, prefix, "ipv4");
// Special-purpose ranges inside the public IPv6 block.
for (const [net, prefix] of [
  ["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20],
] as const) special.addSubnet(net, prefix, "ipv6");
const publicIpv6 = new BlockList();
publicIpv6.addSubnet("2000::", 3, "ipv6");

/** True for an address on the public internet, false for private, local and reserved ones. */
export function isPublicAddress(address: string): boolean {
  address = address.replace(/%.*/, ""); // Without the name of a network card.
  const family = isIP(address);
  if (family === 4) return !special.check(address, "ipv4");
  return family === 6 && publicIpv6.check(address, "ipv6") && !special.check(address, "ipv6");
}

type Lookup = (
  hostname: string,
  options: LookupAllOptions,
  callback: (err: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void,
) => void;

/** Tests pass their own, so that nothing leaves the machine. */
type Settings = {
  lookup: Lookup;
  isAllowed: (address: string) => boolean;
  timeoutMs: number;
};

function sayWhy(message: string, cause?: unknown): Error {
  return Object.assign(new Error(message, { cause }), { status: 422 });
}

function cannotOpen(cause?: unknown): Error {
  return sayWhy("We couldn't open that link. Please check it, or just tell us about yourself in the chat.", cause);
}

function checkedUrl(address: string, base: URL | undefined, isAllowed: Settings["isAllowed"]): URL {
  let url: URL;
  try {
    url = new URL(address, base);
  } catch (e) {
    throw cannotOpen(e);
  }
  // A numeric address is connected to without a lookup, so it's checked here.
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || (isIP(host) && !isAllowed(host))) {
    throw cannotOpen();
  }
  return url;
}

/** One request, without following redirects. The connection uses the very addresses that were checked. */
function request(url: URL, signal: AbortSignal, { lookup, isAllowed }: Settings): Promise<http.IncomingMessage> {
  const checkedLookup = (
    hostname: string,
    options: LookupOptions,
    callback: (err: Error | null, address: string | LookupAddress[], family?: number) => void,
  ) =>
    lookup(hostname, { ...options, all: true }, (err, addresses) => {
      if (err) return callback(err, []);
      const first = addresses[0];
      if (!first || !addresses.every((a) => isAllowed(a.address))) return callback(cannotOpen(), []);
      if (options.all) callback(null, addresses);
      else callback(null, first.address, first.family);
    });
  return new Promise((resolve, reject) => {
    const { get } = url.protocol === "https:" ? https : http;
    get(url, {
      agent: false, // Never a connection that something else opened.
      lookup: checkedLookup,
      signal,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (compatible; SR-Onboarding/1.0; +https://scientific-revolution.org)",
        Accept:
          "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Encoding": "gzip",
        "Accept-Language": "en-US,en;q=0.9",
      },
    }, (res) => {
      // Hanging up on an answer we don't need isn't a failure.
      res.on("error", () => {});
      resolve(res);
    })
      .on("error", reject)
      // Some answers end the connection without a page and without an error.
      .on("close", () => reject(cannotOpen()));
  });
}

/** Some files say no more than "here are some bytes". Then the address may say which kind. */
const UNNAMED = /^(application\/(octet-stream|binary|x-download|force-download)|binary\/octet-stream)?$/;
/** Also when a server says "text/html" twice, or adds something that doesn't belong. */
const MARKUP = /^(text\/html\b.*|application\/xhtml\+xml|text\/xml|application\/xml|application\/(rss|atom)\+xml)$/;

/** How a page starts. Comments and an XML line may come first. */
function startsLikePage(start: string): boolean {
  const first = start.replace(/<!--[\s\S]*?-->|<\?xml[^<>]*>/g, "").trimStart();
  return /^<(!doctype html|html|head|title|meta|body)\b/i.test(first);
}

/**
 * What an answer is: a page, or a CV and its kind. How it starts counts first, then what the server
 * calls it, and the ending of the address only when the server doesn't say. Throws for anything else.
 */
function kindOf(content: Buffer, type: string, url: URL): "page" | CvKind {
  const start = content.subarray(0, 1024).toString("latin1").replace(/^\xef\xbb\xbf/, "").trimStart();
  const named = cvKind(url.pathname, "");
  if (start.startsWith("%PDF-")) return "pdf";
  // Word files are zip files, and so are many others.
  if (start.startsWith("PK\x03\x04")) return "docx";
  if (start.startsWith("\xd0\xcf\x11\xe0") && (type === "application/msword" || /\.doc$/i.test(url.pathname))) {
    throw sayWhy(CV_OLD_WORD);
  }
  const isPage = startsLikePage(start);
  if (MARKUP.test(type) || (isPage && type === "text/plain")) return "page";
  const kind = cvKind("", type) ?? (/^text\/(x-)?(web-)?markdown$/.test(type) ? "text" : null);
  if (kind) return kind;
  // Whatever else the server calls it, this is a page.
  if (isPage) return "page";
  if (UNNAMED.test(type) && named) return named;
  if (!type) return "page";
  throw sayWhy(LINK_NOT_READABLE);
}

/** `type` is all the server says about it, character set included. */
type Answer = { kind: "page" | CvKind; content: Buffer; type: string };

async function readAnswer(res: http.IncomingMessage, url: URL): Promise<Answer> {
  const fullType = res.headers["content-type"] ?? "";
  const type = fullType.split(";")[0]!.trim().toLowerCase();
  let page: Readable = res;
  if (/^(x-)?gzip$/i.test(res.headers["content-encoding"] ?? "")) {
    const unzip = createGunzip();
    page = res.on("error", (e) => unzip.destroy(e)).pipe(unzip);
  }
  else if (!/^(identity)?$/i.test(res.headers["content-encoding"] ?? "")) throw cannotOpen();
  const chunks: Buffer[] = [];
  let size = 0;
  let kind: Answer["kind"] | undefined;
  for await (const chunk of page) {
    size += chunk.length;
    chunks.push(chunk);
    // A file may be larger than a page, so past a page's limit it matters which one this is.
    if (size <= MAX_PAGE_BYTES) continue;
    kind ??= kindOf(Buffer.concat(chunks), type, url);
    if (kind === "page") throw sayWhy("That page is too long for us to read. Please try a shorter one.");
    if (size > CV_MAX_BYTES) throw sayWhy(CV_TOO_BIG);
  }
  const content = Buffer.concat(chunks);
  return { kind: kind ?? kindOf(content, type, url), content, type: fullType };
}

async function wordsIn({ kind, content, type }: Answer): Promise<string> {
  if (kind === "page") {
    const body = readWords(content, characterSet(content, type, true));
    if (body === null) throw sayWhy(LINK_NOT_READABLE);
    return body;
  }
  // A zip file with no Word document inside.
  if (kind === "docx" && content.toString("latin1", 0, 2) === "PK" && !content.includes("word/")) {
    throw sayWhy(LINK_NOT_READABLE);
  }
  if (kind === "text") {
    // An upload can't say which character set it's in, but a server can. The reader below knows UTF-8.
    const set = characterSet(content, type, false);
    const words = set === "utf-8" ? null : readWords(content, set);
    if (words) content = Buffer.from(words);
  }
  // The same reader as for an uploaded CV, with the same messages.
  const cv = await extractCvText({
    filename: kind === "text" ? "cv.txt" : `cv.${kind}`,
    mimeType: "",
    contentBase64: content.toString("base64"),
  });
  return cv.extractedText;
}

/** What a link opens. `cv` is only there for a file: its kind, and then `body` is its words. */
export type PublicPage = { body: string; finalUrl: string; cv?: CvKind };

export async function readPublicPage(
  address: string,
  overrides: Partial<Settings> = {},
): Promise<PublicPage> {
  const { answer, finalUrl } = await fetchAnswer(address, overrides);
  const body = await wordsIn(answer);
  return answer.kind === "page" ? { body, finalUrl } : { body, finalUrl, cv: answer.kind };
}

async function fetchAnswer(
  address: string,
  overrides: Partial<Settings>,
): Promise<{ answer: Answer; finalUrl: string }> {
  const settings: Settings = { lookup: dnsLookup, isAllowed: isPublicAddress, timeoutMs: TIMEOUT_MS, ...overrides };
  // One limit for the whole visit, redirects included.
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), settings.timeoutMs);
  try {
    let url = checkedUrl(address, undefined, settings.isAllowed);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const res = await request(url, stop.signal, settings);
      const status = res.statusCode ?? 0;
      if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
        res.destroy();
        // Node reads headers as Latin-1, and pages write them as UTF-8.
        const next = Buffer.from(res.headers.location, "latin1").toString();
        url = checkedUrl(next, url, settings.isAllowed);
        continue;
      }
      if (status < 200 || status > 299) throw cannotOpen();
      return { answer: await readAnswer(res, url), finalUrl: url.href };
    }
    throw cannotOpen();
  } catch (e) {
    throw (e as { status?: number }).status === 422 ? e : cannotOpen(e);
  } finally {
    clearTimeout(timer);
    stop.abort(); // Hangs up, if there's anything left to read.
  }
}
