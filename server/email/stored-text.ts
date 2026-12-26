/**
 * Mail programs break a long address over lines when they quote it, with quote marks or
 * characters nobody sees in between.
 */
const GAP = "[\\s>|=\\u00ad\\u200b-\\u200d\\u2060]*";
const spread = (word: string) => Array.from(word).join(GAP);

/** `encodeTaskEmailRouteToken` starts every token with `{"taskId"` and ends it with a 43-character signature. */
const REPLY_ADDRESS = new RegExp(
  `(?:${spread("reply-")}${GAP})?${spread("eyJ0YXNrSWQi")}(?:${GAP}[\\w-]){20,600}${GAP}\\.(?:${GAP}[\\w-]){43}` +
  `(?:${GAP}(?:@|%40)${GAP}[\\w-]+(?:\\.[\\w-]+)*)?`,
  "g",
);
const OFFER_LINK = new RegExp(`(offer(?:/|%2F))(?:${GAP}[0-9a-f]){64}`, "gi");

/** Someone's words without the personal links we sent them, which only need to be in the email itself. */
export function withoutLinks(text: string): string {
  return text.replace(REPLY_ADDRESS, "[reply address]").replace(OFFER_LINK, "$1[removed]");
}

const HALF_CHARACTER = new RegExp("\\p{Surrogate}", "gu");

/** Postgres refuses null characters, and in JSON also half of a character that takes two. */
export function storable(text: string): string {
  return text.replace(/\0/g, "").replace(HALF_CHARACTER, "\ufffd");
}
