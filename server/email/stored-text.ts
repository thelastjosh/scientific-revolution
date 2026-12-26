/**
 * Mail programs break a long address over lines when they quote it, with quote marks, bullets or
 * characters nobody sees in between.
 */
const GAP = "[\\s\\p{Cf}>|=*:»<\\\\]";
const spread = (word: string) => Array.from(word).join(`${GAP}*`);

/** `encodeTaskEmailRouteToken` starts every token with `{"taskId"` and ends it with a 43-character signature. */
const REPLY_ADDRESS = new RegExp(
  `(?:${spread("reply-")}${GAP}*)?${spread("eyJ0YXNrSWQi")}(?:${GAP}*[\\w\\-]){20,600}${GAP}*(?:\\.|%(?:25)*2E)` +
  `(?:${GAP}*[\\w\\-]){43}[\\w\\-]*(?:${GAP}*(?:@|%(?:25)*40)${GAP}*[\\w\\-]+(?:\\.[\\w\\-]+)*)?`,
  "gu",
);

/** The key in an offer's link: 64 hex digits, whatever a mail program made of the link around it. */
const KEY = /[0-9a-f]{64,}/gi;
/** Whole words of hex digits, one after the other. */
const PIECES = new RegExp(`(?<![0-9a-z])[0-9a-f]+(?:${GAP}+[0-9a-f]+(?![0-9a-z]))+`, "giu");

/** The same key in pieces. More than a third of its digits are letters, so a list of numbers stays. */
function withoutBrokenKey(pieces: string): string {
  const digits = pieces.replace(/[^0-9a-f]/gi, "");
  return digits.length >= 64 && digits.replace(/\d/g, "").length >= 8 ? "[removed]" : pieces;
}

/** Far more than we keep of any text, and as much as the patterns above can take in one go. */
const LONGEST = 1_000_000;

/** Someone's words without the personal links we sent them, which only need to be in the email itself. */
export function withoutLinks(text: string): string {
  return text.slice(0, LONGEST).replace(REPLY_ADDRESS, "[reply address]").replace(KEY, "[removed]").replace(PIECES, withoutBrokenKey);
}

const HALF_CHARACTER = new RegExp("\\p{Surrogate}", "gu");

/** Postgres refuses null characters, and in JSON also half of a character that takes two. */
export function storable(text: string): string {
  return text.replace(/\0/g, "").replace(HALF_CHARACTER, "\ufffd");
}

export const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", shy: "\u00ad", ensp: "\u2002", emsp: "\u2003",
  thinsp: "\u2009", zwnj: "\u200c", zwj: "\u200d", lrm: "\u200e", rlm: "\u200f", ZeroWidthSpace: "\u200b",
  NoBreak: "\u2060", Tab: "\t", NewLine: "\n", period: ".", sol: "/", bsol: "\\", commat: "@", hyphen: "-", dash: "-",
  lowbar: "_", percnt: "%", equals: "=", colon: ":", ast: "*", vert: "|", raquo: "»", laquo: "«", hellip: "…",
  ndash: "–", mdash: "—", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”",
};

/** `&eacute;` and other names we don't list stay as they were written. */
export function decodeEntities(html: string): string {
  return html.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));?/gi, (written, decimal, hex, name) => {
    if (name) return Object.hasOwn(ENTITIES, name) ? ENTITIES[name]! : written;
    const code = decimal ? Number(decimal) : parseInt(hex, 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : "\ufffd";
  });
}
