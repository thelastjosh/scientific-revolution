/**
 * Which page to open once someone has signed in.
 *
 * The page they came from is kept in the browser's history entry for the sign-in page, not in its
 * address. So it isn't sent anywhere, and a link from someone else can't set it.
 */
type ReturnState = { returnTo: string };

const DASHBOARD = "/dashboard";

/** Give this to the sign-in page when sending someone there, so they come back to where they are now. */
export function returnHere({ pathname, search, hash }: Location = window.location): ReturnState {
  return { returnTo: pathname + search + hash };
}

/** The page to open after signing in: only ever one on this site, and otherwise the dashboard. */
export function returnPath(state: unknown, origin: string = window.location.origin): string {
  const returnTo = (state as Partial<ReturnState> | null | undefined)?.returnTo;
  if (typeof returnTo !== "string" || !returnTo.startsWith("/")) return DASHBOARD;
  try {
    // Read it the way a browser will: "/\elsewhere.example" is another site.
    const url = new URL(returnTo, origin);
    // "/.//elsewhere.example" is on this site, but what comes out would not be.
    if (url.origin !== origin || url.pathname.startsWith("//")) return DASHBOARD;
    // The router ignores capitals, encoding and a slash at the end, so do the same here.
    if (/^\/(login|register)\/?$/i.test(decodeURI(url.pathname))) return DASHBOARD;
    return url.pathname + url.search + url.hash;
  } catch {
    return DASHBOARD;
  }
}
