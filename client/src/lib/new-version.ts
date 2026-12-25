/**
 * Each page is its own file, and its name changes with every release. A tab that was open during a
 * release asks for a file that is gone. Reloading fixes that, but only that: with no connection, a
 * reload would swap our page for the browser's error page. So ask the site which version is live
 * first, and reload at most once per version, so a tab can never go round in circles.
 */
const RELOADED_KEY = "sourceful:reloaded-from";

/** The main script this tab is running, such as "/assets/index-C8AHvF5K.js". */
export function runningScript(doc: Document = document): string | null {
  return doc.querySelector<HTMLScriptElement>('script[type="module"][src]')?.getAttribute("src") ?? null;
}

export async function shouldReloadForNewVersion(
  running: string | null,
  storage: Pick<Storage, "getItem" | "setItem">,
  fetchHome: () => Promise<Response> = () => fetch("/", { cache: "no-store" }),
): Promise<boolean> {
  if (!running) return false;
  try {
    if (storage.getItem(RELOADED_KEY) === running) return false;
    const res = await fetchHome();
    if (!res.ok) return false;
    const html = await res.text();
    // Anything without our root element is not Sourceful: a proxy or a Wi-Fi sign-in page, say.
    if (!html.includes('id="root"') || html.includes(running)) return false;
    storage.setItem(RELOADED_KEY, running);
    return true;
  } catch {
    // No connection, or storage is blocked and we couldn't remember that we reloaded.
    return false;
  }
}
