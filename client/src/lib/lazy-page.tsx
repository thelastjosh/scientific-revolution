import { Component, lazy, Suspense, useEffect, useState, type ComponentType, type ReactNode } from "react";
import { useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { runningScript, shouldReloadForNewVersion } from "@/lib/new-version";

/** The page's file didn't arrive. Kept apart from errors inside a page, which are not ours to explain. */
class PageLoadError extends Error {}

type PageModule = { default: ComponentType };

/** A page that is downloaded when someone opens it. Call `preload` to start before it is shown. */
export function lazyPage(load: () => Promise<PageModule>) {
  let loading: Promise<PageModule> | null = null;

  const start = () => {
    loading ??= load().catch((cause): never => {
      throw new PageLoadError("This page could not be loaded", { cause });
    });
    return loading;
  };

  return Object.assign(lazy(start), {
    preload: () => {
      // If it fails, showing the page reports it.
      start().catch(() => {});
    },
  });
}

/** Goes around the routes: says when a page is on its way, and when it couldn't be fetched. */
export function PageLoader({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return (
    <LoadErrorBoundary location={location}>
      <Suspense fallback={<PageLoading />}>{children}</Suspense>
    </LoadErrorBoundary>
  );
}

function PageLoading() {
  return (
    <div
      role="status"
      className="min-h-screen flex items-center justify-center bg-background text-muted-foreground"
    >
      Loading…
    </div>
  );
}

class LoadErrorBoundary extends Component<
  { location: string; children: ReactNode },
  { error: unknown }
> {
  state: { error: unknown } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  componentDidUpdate(previous: { location: string }) {
    // Going back, or anywhere else, leaves the message behind.
    if (this.state.error && previous.location !== this.props.location) {
      this.setState({ error: null });
    }
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (!(error instanceof PageLoadError)) throw error;
    return <PageDidNotLoad />;
  }
}

/** Checking here, and not when the fetch fails, means we never reload a page someone has moved on to. */
function PageDidNotLoad() {
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    const leaving = new AbortController();
    void reloadIfNewVersion(leaving.signal).then((reloading) => {
      // While reloading, keep "Loading…" up until the new version takes over.
      if (!reloading && !leaving.signal.aborted) setChecking(false);
    });
    return () => leaving.abort();
  }, []);

  if (checking) return <PageLoading />;

  return (
    <main className="min-h-screen flex items-center justify-center p-6 bg-background text-foreground font-mono">
      <div role="alert" className="w-full max-w-lg border border-border p-6 space-y-4">
        <p className="text-[10px] uppercase tracking-widest text-muted-foreground">Sourceful</p>
        <h1 className="text-lg uppercase tracking-widest">This page didn't load</h1>
        <p className="text-sm">
          Your connection may have dropped for a moment. Check that you're online, then try again.
        </p>
        <Button
          className="rounded-none uppercase tracking-wider text-xs"
          onClick={() => window.location.reload()}
        >
          Try again
        </Button>
      </div>
    </main>
  );
}

async function reloadIfNewVersion(signal: AbortSignal): Promise<boolean> {
  let storage: Storage;
  try {
    storage = window.sessionStorage;
  } catch {
    // Storage is blocked, so we couldn't remember that we reloaded.
    return false;
  }
  if (!(await shouldReloadForNewVersion(runningScript(), storage, signal))) return false;
  window.location.reload();
  return true;
}
