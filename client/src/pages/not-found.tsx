import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/features/auth/auth-context";

const btnCls = "rounded-none uppercase tracking-wider text-xs";

export default function NotFound() {
  const { user } = useAuth();

  return (
    <main className="min-h-screen flex items-center justify-center p-6 bg-background text-foreground font-mono">
      {/* Every address answers 200 with the same HTML, so ask search engines to skip this one. */}
      <title>Page not found · Sourceful</title>
      <meta name="robots" content="noindex" />

      <div className="w-full max-w-lg border border-border p-6 space-y-4">
        <p className="text-[10px] uppercase tracking-widest text-muted-foreground">Sourceful</p>
        <h1 className="text-lg uppercase tracking-widest">We couldn't find that page</h1>
        <p className="text-sm">
          The address may have a typo, or the page may have moved.
        </p>
        <p className="text-sm">
          If an invitation or a task link brought you here, part of the link may be missing. Try
          opening it from the original message again, or copy the whole link.
        </p>
        <div className="flex flex-wrap gap-2 pt-2">
          <Button asChild className={btnCls}>
            <Link href="/">Go to the home page</Link>
          </Button>
          {user ? (
            <Button asChild variant="outline" className={btnCls}>
              <Link href="/dashboard">Open your dashboard</Link>
            </Button>
          ) : null}
        </div>
      </div>
    </main>
  );
}
