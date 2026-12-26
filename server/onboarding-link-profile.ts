import { decodeCharacters } from "./html-characters";
import { askModel, logModelFailure } from "./model-reply";
import { getAnthropicModel } from "./onboarding-chat";
import { readPublicPage, type PublicPage } from "./public-page";

const MAX_TEXT_FOR_LLM = 12_000;
/** As much as an uploaded CV adds. */
const MAX_CV_SUMMARY = 3_000;

/** Leaves out everything from each opening tag to its closing one, in a single pass. */
function withoutBlocks(html: string, tag: "script" | "style"): string {
  const open = new RegExp(`<${tag}`, "gi");
  const close = new RegExp(`</${tag}>`, "gi");
  let kept = "";
  let at = 0;
  for (let start = open.exec(html); start; start = open.exec(html)) {
    close.lastIndex = start.index;
    if (!close.exec(html)) break;
    kept += `${html.slice(at, start.index)} `;
    at = open.lastIndex = close.lastIndex;
  }
  return kept + html.slice(at);
}

/** The words on a page. Pages can be long and untidy, so every step here reads the text once. */
export function stripTagsAndCollapse(html: string): string {
  const noTags = withoutBlocks(withoutBlocks(html, "script"), "style").replace(/<[^<>]+>/g, " ");
  // After the tags, so that a page that writes about "<b>" keeps it.
  return decodeCharacters(noTags).replace(/\s+/g, " ").trim();
}

/** True for a text file that is written in HTML, or has some in it. A lone "<" or "<name>" isn't enough. */
function hasTags(text: string): boolean {
  const tag = "(?:a|article|b|body|br|div|em|footer|h[1-6]|header|i|li|main|nav|ol|p|section|span|strong|table|td|tr|ul)";
  return new RegExp(`^\\s*<${tag}[\\s/>]|</${tag}>`, "i").test(text);
}

export function extractTitle(html: string): string | null {
  const m = html.match(
    /<title[^<>]*>([^<]+)<\/title>/i,
  )?.[1];
  if (m) return decodeCharacters(m).replace(/\s+/g, " ").trim() || null;
  for (const tag of html.match(/<meta\s[^<>]{1,2000}>/gi) ?? []) {
    const og = /property=["']og:title["']/i.test(tag) && /\scontent=(["'])([^\n]*?)\1/i.exec(tag)?.[2];
    if (og) return decodeCharacters(og).replace(/\s+/g, " ").trim() || null;
  }
  return null;
}

async function extractProfileWithAnthropic(
  { finalUrl, cv }: PublicPage,
  pageText: string,
  titleHint: string | null,
): Promise<{ displayName: string; title: string | null; summary: string }> {
  const simple = () => fallbackProfile(finalUrl, pageText, titleHint, cv);
  if (!process.env.ANTHROPIC_API_KEY?.trim()) {
    return simple();
  }
  const system = `You help build a short professional profile for onboarding from a fetched web page or CV.
Return ONLY valid JSON, no markdown, with keys: "displayName" (string), "title" (string or null), "summary" (2-5 sentences, third person, factual).
If the page is mostly a login wall or empty, use the site and title only; say what is uncertain.`;

  // The words and the title say who this is. The rest of the address doesn't need to go along.
  const user = `site: ${new URL(finalUrl).hostname}
pageTitle: ${titleHint ?? ""}
${cv ? "cvText" : "pageText"}:
${pageText.slice(0, MAX_TEXT_FOR_LLM)}`;

  let raw: string;
  try {
    raw = await askModel(
      {
        model: getAnthropicModel(),
        max_tokens: 512,
        system,
        messages: [{ role: "user", content: user }],
      },
      // Reading the page comes first, so one try is what fits in the time a request may take.
      { tries: 1, msPerTry: 25_000 },
    );
  } catch (e) {
    logModelFailure("link profile", e);
    return simple();
  }
  let parsed: { displayName?: string; title?: string | null; summary?: string };
  try {
    const jsonStart = raw.indexOf("{");
    const jsonEnd = raw.lastIndexOf("}") + 1;
    parsed = JSON.parse(
      jsonStart >= 0 ? raw.slice(jsonStart, jsonEnd) : raw,
    ) as {
      displayName?: string;
      title?: string | null;
      summary?: string;
    };
  } catch {
    return simple();
  }
  return {
    displayName: (parsed.displayName ?? "Unknown").trim() || "Unknown",
    title: typeof parsed.title === "string" ? parsed.title : null,
    summary:
      (parsed.summary ?? "No summary could be derived.").trim() ||
      "No summary could be derived.",
  };
}

function fallbackProfile(
  sourceUrl: string,
  pageText: string,
  title: string | null,
  cv?: PublicPage["cv"],
): { displayName: string; title: string | null; summary: string } {
  const host = new URL(sourceUrl).hostname.replace(/^www\./, "");
  const snippet = pageText.slice(0, 500).trim();
  let summary = "Little readable text was returned (the site may require login or block automated access).";
  if (cv) summary = pageText.slice(0, MAX_CV_SUMMARY).trim();
  else if (snippet) summary = `From page text: ${snippet}…`;
  return { displayName: title?.split(/[|–—]|--|\s-|-\s/)[0]?.trim() || host, title, summary };
}

export type LinkProfileBuildResult = {
  displayName: string;
  title: string | null;
  summary: string;
  sourceUrl: string;
  /** Always false now. Interviews saved in a browser still have it. */
  fromSearch: boolean;
};

export async function buildProfileFromPublicUrl(
  inputUrl: string,
  readPage: (url: string) => Promise<PublicPage> = readPublicPage,
): Promise<LinkProfileBuildResult> {
  const page = await readPage(inputUrl);
  const { body, finalUrl, cv } = page;
  const isHtml =
    !cv && (/html|xml/i.test(body.slice(0, 500)) || (/<[a-z]/i.test(body) && body.includes(">")));
  const pageTitle = isHtml ? extractTitle(body) : null;
  let plain = body;
  // A PDF or DOCX has no tags, only words that may look like them.
  if (isHtml || (cv === "text" && hasTags(body))) plain = stripTagsAndCollapse(body);
  else if (cv) plain = body.replace(/\s+/g, " ").trim();

  return {
    ...(await extractProfileWithAnthropic(page, plain, pageTitle)),
    // Downloads often come from an address that stops working within hours, so a file keeps the one it was given.
    sourceUrl: cv ? new URL(inputUrl).href : finalUrl,
    fromSearch: false,
  };
}
