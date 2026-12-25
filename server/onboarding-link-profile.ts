import { askModel, logModelFailure } from "./model-reply";
import { getAnthropicModel } from "./onboarding-chat";
import { readPublicPage } from "./public-page";

const MAX_TEXT_FOR_LLM = 12_000;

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
  return noTags.replace(/\s+/g, " ").trim();
}

export function extractTitle(html: string): string | null {
  const m = html.match(
    /<title[^<>]*>([^<]+)<\/title>/i,
  )?.[1];
  if (m) return m.replace(/\s+/g, " ").trim() || null;
  for (const tag of html.match(/<meta\s[^<>]{1,2000}>/gi) ?? []) {
    const og = /property=["']og:title["']/i.test(tag) && /\scontent=(["'])([^\n]*?)\1/i.exec(tag)?.[2];
    if (og) return og.trim() || null;
  }
  return null;
}

/**
 * Best-effort public context (DuckDuckGo instant answer; no API key).
 * Many queries return nothing; that is OK.
 */
async function ddgContextBlurb(
  siteLabel: string,
  pathQuery: string,
): Promise<string> {
  const q = `${siteLabel} ${pathQuery}`.replace(/\s+/g, " ").trim().slice(0, 200);
  if (!q) return "";
  const u = new URL("https://api.duckduckgo.com/");
  u.searchParams.set("q", q);
  u.searchParams.set("format", "json");
  u.searchParams.set("no_html", "1");
  u.searchParams.set("skip_disambig", "1");
  try {
    const r = await fetch(u.toString(), {
      headers: {
        "User-Agent": "SR-Onboarding/1.0 (onboarding; contact: dev)",
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(8_000),
    });
    if (!r.ok) return "";
    const j = (await r.json()) as {
      AbstractText?: string;
      Answer?: string;
      RelatedTopics?: { Text?: string }[];
    };
    const parts: string[] = [];
    if (j.AbstractText) parts.push(String(j.AbstractText));
    if (j.Answer) parts.push(String(j.Answer));
    for (const rt of j.RelatedTopics?.slice(0, 3) ?? []) {
      if (rt?.Text) parts.push(String(rt.Text));
    }
    return parts.join("\n\n").replace(/\s+/g, " ").trim().slice(0, 2_000);
  } catch {
    return "";
  }
}

async function extractProfileWithAnthropic(
  sourceUrl: string,
  pageText: string,
  titleHint: string | null,
  searchBlurb: string,
): Promise<{ displayName: string; title: string | null; summary: string }> {
  if (!process.env.ANTHROPIC_API_KEY?.trim()) {
    return fallbackProfile(sourceUrl, pageText, titleHint, searchBlurb);
  }
  const system = `You help build a short professional profile for onboarding from a fetched web page and optional public search blurb.
Return ONLY valid JSON, no markdown, with keys: "displayName" (string), "title" (string or null), "summary" (2-5 sentences, third person, factual).
If the page is mostly a login wall or empty, use the URL, title, and search blurb only; say what is uncertain.`;

  const user = `sourceUrl: ${sourceUrl}
pageTitle: ${titleHint ?? ""}
searchBlurb: ${searchBlurb || "(none)"}
pageText:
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
    return fallbackProfile(sourceUrl, pageText, titleHint, searchBlurb);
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
    return fallbackProfile(sourceUrl, pageText, titleHint, searchBlurb);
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
  titleHint: string | null,
  searchBlurb: string,
): { displayName: string; title: string | null; summary: string } {
  const u = new URL(sourceUrl);
  const host = u.hostname.replace(/^www\./, "");
  const title = titleHint;
  const snippet = pageText.slice(0, 500).trim();
  const search = searchBlurb.trim();
  const summary = [
    search ? `Public context: ${search}` : null,
    snippet ? `From page text: ${snippet}…` : "Little readable text was returned (the site may require login or block automated access).",
  ]
    .filter(Boolean)
    .join("\n\n");
  return {
    displayName: title?.split(/[|–-]/)[0]?.trim() || host,
    title: title ?? null,
    summary: summary || `Source: ${sourceUrl}. Add details manually in chat if needed.`,
  };
}

export type LinkProfileBuildResult = {
  displayName: string;
  title: string | null;
  summary: string;
  sourceUrl: string;
  fromSearch: boolean;
};

export async function buildProfileFromPublicUrl(
  inputUrl: string,
  readPage = readPublicPage,
): Promise<LinkProfileBuildResult> {
  const { body, finalUrl } = await readPage(inputUrl);
  const u = new URL(inputUrl);
  const isHtml =
    /html|xml/i.test(body.slice(0, 500)) || (/<[a-z]/i.test(body) && body.includes(">"));
  const pageTitle = isHtml ? extractTitle(body) : null;
  const plain = isHtml ? stripTagsAndCollapse(body) : body;

  const searchBlurb = await ddgContextBlurb(
    u.hostname.replace(/^www\./, ""),
    u.pathname + " " + u.search,
  );
  const fromSearch = searchBlurb.length > 0;

  const { displayName, title, summary } = await extractProfileWithAnthropic(
    finalUrl,
    plain,
    pageTitle,
    searchBlurb,
  );

  return {
    displayName,
    title,
    summary,
    sourceUrl: finalUrl,
    fromSearch,
  };
}
