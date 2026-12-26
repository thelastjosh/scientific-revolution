/** For words that people, agents or pages wrote, so that a model reads them as information. */

// Built from text, because our TypeScript target doesn't know the "u" flag.
/** Letters from the "tag" block, which people can't see but a model can read. */
export const INVISIBLE = new RegExp("[\\u{E0000}-\\u{E007F}]+", "gu");

/** As JSON on one line, so a text can't end its own quotes. Without "<", it can't end the list it's in either. */
export const quoted = (value: unknown) =>
  JSON.stringify(value).replace(/[<\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
