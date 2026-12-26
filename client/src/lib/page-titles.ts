import { matchRoute, useLocation, useRouter } from "wouter";

/**
 * What the browser tab, the history and a bookmark call each page, by its address in App.tsx.
 *
 * Titles stay in the browser's history, where the next person at the same computer can read them. So
 * a title says what kind of page it is, and never whose: no names, no tasks, nothing from a link.
 */
export const PAGE_TITLES: Record<string, string> = {
  "/": "Welcome",
  "/login": "Sign in",
  "/register": "Create account",
  "/dashboard": "Dashboard",
  // These two go on to the dashboard.
  "/dossier": "Dashboard",
  "/profile": "Dashboard",
  "/node/:id": "Profile",
  "/match/offer/:token": "Task offer",
  "/publicai/policy-fellowship": "Public AI Policy Fellowship",
  "/publicai/policy-fellowship/review": "Fellowship review",
  "/agents": "For AI agents",
  "/admin": "Admin",
};

/** The title for the address we're at. It matches addresses the way the routes do. */
export function usePageTitle(): string {
  const { parser } = useRouter();
  const [location] = useLocation();
  const path = Object.keys(PAGE_TITLES).find((path) => matchRoute(parser, path, location)[0]);
  return path ? PAGE_TITLES[path] : "Page not found";
}
