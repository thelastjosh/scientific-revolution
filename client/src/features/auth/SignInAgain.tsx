import { useLayoutEffect, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/**
 * Takes the place of the page while its person is signed out. The page stays as it was underneath
 * (index.css hides it, open dialogs included), ready for when they're back.
 */
export function SignInAgain({
  onSignIn,
  onLeave,
}: {
  onSignIn: (email: string, password: string) => Promise<void>;
  onLeave: () => void;
}) {
  const [host] = useState(() => document.createElement("div"));
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useLayoutEffect(() => {
    const focused = document.activeElement;
    // An open dialog would take a click or focus here as a reason to close, and keep this from scrolling.
    const keepToOurselves = (e: Event) => e.stopPropagation();
    const events = ["pointerdown", "focusin", "wheel", "touchstart", "touchmove"];
    events.forEach((name) => host.addEventListener(name, keepToOurselves));
    host.setAttribute("data-sign-in-again", "");
    document.body.append(host);
    document.body.setAttribute("data-signed-out", "");
    host.querySelector("input")?.focus();
    return () => {
      events.forEach((name) => host.removeEventListener(name, keepToOurselves));
      document.body.removeAttribute("data-signed-out");
      host.remove();
      if (focused instanceof HTMLElement) focused.focus();
    };
  }, [host]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setPending(true);
    try {
      await onSignIn(email, password);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign in failed");
    } finally {
      setPending(false);
    }
  }

  return createPortal(
    <main className="min-h-screen flex items-center justify-center p-4 bg-background">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Sign in again</CardTitle>
          <CardDescription>
            You've been signed out. Sign in to pick up where you left off, with anything you were
            typing still here. With another account, you start on a fresh page.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={onSubmit} className="space-y-4">
            {error ? (
              <p
                role="alert"
                className="text-sm font-medium text-destructive rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2"
              >
                {error}
              </p>
            ) : null}
            <div className="space-y-2">
              <Label htmlFor="again-email">Email</Label>
              <Input
                id="again-email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="again-password">Password</Label>
              <Input
                id="again-password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>
            <Button type="submit" className="w-full" disabled={pending}>
              {pending ? "Signing in…" : "Sign in"}
            </Button>
            <p className="text-sm text-muted-foreground text-center">
              Or{" "}
              <button type="button" onClick={onLeave} className="text-primary underline">
                leave this page
              </button>
              , without what you were typing on it.
            </p>
          </form>
        </CardContent>
      </Card>
    </main>,
    host,
  );
}
