import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useLocation } from "wouter";
import { useAuth } from "@/features/auth/auth-context";
import { useAnnouncer } from "@/features/onboarding/use-announcer";
import { PageLoader } from "@/lib/lazy-page";
import { usePageTitle } from "@/lib/page-titles";

/**
 * Goes around the routes. A browser says nothing when we swap one page for another, so we do what it
 * does for a new page: open it at the top, say its name, and let the keyboard go on from its start.
 */
export function PageChange({ children }: { children: ReactNode }) {
  const [name, setName] = useState<{ title: string; visit: number } | null>(null);
  const nameRef = useRef<HTMLParagraphElement>(null);
  const visitsRef = useRef(0);
  const wentBackRef = useWentBack();
  const { announce, region } = useAnnouncer();

  const onOpen = (title: string) => {
    const visit = (visitsRef.current += 1);
    // Once a browser is done loading, it says the name of the page it has by then.
    if (visit === 1 || document.readyState !== "complete") return;
    const focused = document.activeElement;
    const nowhere = !focused || focused === document.body || focused === nameRef.current;
    if (nowhere) setName({ title, visit });
    // Something on the page, or a message above it, has the focus already and keeps it.
    else announce(title);
  };

  // A screen reader reads out what gets the focus.
  useLayoutEffect(() => {
    nameRef.current?.focus({ preventScroll: true });
  }, [name]);

  return (
    <>
      {region}
      {name ? (
        // A new element each time: focus that stays where it is reads nothing out.
        <p key={name.visit} ref={nameRef} tabIndex={-1} className="sr-only">
          {name.title}
        </p>
      ) : null}
      <PageLoader>
        {children}
        {/* After the pages, so a page that sends people on has done so before this looks. */}
        <PageOpened onOpen={onOpen} onLeave={() => setName(null)} wentBackRef={wentBackRef} />
      </PageLoader>
    </>
  );
}

/** Sits beside the pages inside the loader, so for a page that is still on its way, this waits too. */
function PageOpened({
  onOpen,
  onLeave,
  wentBackRef,
}: {
  onOpen: (title: string) => void;
  onLeave: () => void;
  wentBackRef: RefObject<boolean | null>;
}) {
  const [path] = useLocation();
  const title = usePageTitle();
  const { askToSignIn } = useAuth();

  useLayoutEffect(() => {
    // The browser finds the place again when they go back, and when they reload.
    if (wentBackRef.current === false) window.scrollTo(0, 0);
  }, [path, wentBackRef]);

  useEffect(() => {
    // SignInAgain covers the page and takes the focus. The page is said once they're back.
    if (askToSignIn) return;
    // On our way to another page already.
    if (window.location.pathname !== path) return;
    onOpen(title);
    return onLeave;
    // Only for another page: not each time `onOpen` is new.
  }, [path, askToSignIn]);

  return null;
}

/** Whether the back or forward button brought them to this page. Null until they go anywhere. */
function useWentBack() {
  const ref = useRef<boolean | null>(null);
  useEffect(() => {
    const note = (e: Event) => {
      ref.current = e.type === "popstate";
    };
    // The last two come from wouter, for every link and redirect.
    const events = ["popstate", "pushState", "replaceState"];
    // Before the router hears of it and shows the page.
    events.forEach((name) => window.addEventListener(name, note, true));
    return () => events.forEach((name) => window.removeEventListener(name, note, true));
  }, []);
  return ref;
}
