import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useRoute } from "wouter";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/features/auth/auth-context";
import { returnHere } from "@/features/auth/return-to";
import { fetchMe } from "@/lib/auth-api";
import { fetchDashboard } from "@/lib/dashboard-api";
import { joinedDay, profileTexts } from "@/lib/fellowship-list";
import type { FellowshipPerson } from "@shared/fellowship-pilot";

const btnCls = "rounded-none uppercase tracking-wider text-xs";

type Section = { title: string; text: string };

type Person = {
  name: string;
  isYou: boolean;
  /** Missing when the viewer may only see the name. */
  email?: string;
  joinedAt?: string;
  sections: Section[];
};

/** Leaves out empty sections, and ones that only repeat the start of another (a bio is often copied from the profile). */
function toSections(entries: [title: string, text: string | null | undefined][]): Section[] {
  const filled = entries
    .map(([title, text]) => ({ title, text: text?.trim() ?? "" }))
    .filter((s) => s.text);
  return filled.filter((s, i) => {
    const start = s.text.replace(/…$/, "");
    return !filled.some(
      (other, j) =>
        j !== i && other.text.startsWith(start) && (other.text.length > s.text.length || j < i),
    );
  });
}

/** Everyone from the fellowship call, or nobody when the viewer isn't a reviewer. */
async function fetchFellowshipPeople(): Promise<FellowshipPerson[]> {
  const r = await fetch("/api/fellowship/people", { credentials: "include", cache: "no-store" });
  if (r.status === 401 || r.status === 403) return [];
  if (!r.ok) throw new Error(`Fellowship list failed (${r.status})`);
  return ((await r.json()) as { people: FellowshipPerson[] }).people;
}

/**
 * Built only from what the server already sends this viewer, so this page can't
 * show anyone more than the dashboard and the fellowship review page do.
 */
async function loadPerson(id: string, viewerId: string): Promise<Person | null> {
  if (id === viewerId) {
    // Ask again, in case they edited their profile since signing in.
    const me = await fetchMe();
    if (!me) throw new Error("Signed out");
    return {
      name: `${me.firstName} ${me.lastName}`,
      isYou: true,
      email: me.email,
      sections: toSections([
        ["About", me.bio],
        ["Profile", me.profileMarkdown],
        ["Relationships", me.relationshipMarkdown],
        ["Skills", me.skillMarkdown],
      ]),
    };
  }
  const [{ people }, fellowship] = await Promise.all([fetchDashboard(), fetchFellowshipPeople()]);
  const member = people.find((p) => p.id === id);
  if (!member) return null;
  const applicant = fellowship.find((p) => p.userId === id);
  return {
    name: `${member.firstName} ${member.lastName}`,
    isYou: false,
    email: member.email ?? applicant?.email,
    joinedAt: applicant?.joinedAt,
    sections: profileTexts(member.bio ?? applicant?.bio, applicant?.profileExcerpt).map((text, i) => ({
      title: i === 0 ? "About" : "From their profile",
      text,
    })),
  };
}

function Page({ children }: { children: ReactNode }) {
  return (
    <main className="min-h-screen p-6 bg-background text-foreground font-mono">
      <meta name="robots" content="noindex" />
      <div className="max-w-3xl mx-auto space-y-6">{children}</div>
    </main>
  );
}

function Notice({ title, text, children }: { title: string; text: string; children: ReactNode }) {
  return (
    <Page>
      <div className="border border-border p-6 space-y-4">
        <h1 className="text-lg uppercase tracking-widest">{title}</h1>
        <p className="text-sm">{text}</p>
        {children}
      </div>
    </Page>
  );
}

export default function PublicProfile() {
  const [, params] = useRoute("/node/:id");
  const id = params?.id ?? "";
  const { user, loading, known, refresh } = useAuth();
  const { data: person, isError, isFetching, refetch } = useQuery({
    queryKey: ["person", user?.id, id],
    queryFn: () => loadPerson(id, user!.id),
    enabled: Boolean(user),
    // Don't keep someone's details around after leaving the page.
    gcTime: 0,
  });

  if (loading || (user && isFetching)) {
    return (
      <Page>
        <p className="text-sm text-muted-foreground">Loading…</p>
      </Page>
    );
  }
  if (isError || (!user && !known)) {
    return (
      <Notice title="We couldn't load this profile" text="Something went wrong on our side. Please try again in a moment.">
        <Button className={btnCls} onClick={() => void (user ? refetch() : refresh())}>
          Try again
        </Button>
      </Notice>
    );
  }
  if (!user) {
    return (
      <Notice
        title="Sign in to see this profile"
        text="Profiles are only for people with an account. Once you're signed in, we'll bring you back here."
      >
        <Button asChild className={btnCls}>
          <Link href="/login" state={returnHere()}>Sign in</Link>
        </Button>
      </Notice>
    );
  }
  if (!person) {
    return (
      <Notice
        title="We couldn't find that person"
        text="The link may be incomplete, or they may no longer have an account."
      >
        <Button asChild className={btnCls}>
          <Link href="/dashboard">Open your dashboard</Link>
        </Button>
      </Notice>
    );
  }

  return (
    <Page>
      <Link href="/dashboard" className="text-xs text-muted-foreground underline hover:text-foreground">
        Back to your dashboard
      </Link>
      <header className="space-y-1 border-b border-border pb-4">
        <h1 className="text-xl font-semibold break-words">{person.name}</h1>
        {person.email ? (
          <p className="text-xs text-muted-foreground break-words">
            {person.email}
            {person.joinedAt ? ` · joined the fellowship list ${joinedDay(person.joinedAt)}` : null}
          </p>
        ) : null}
        {person.isYou ? (
          <p className="text-xs text-muted-foreground">
            This is you. You can change it under Profile on your dashboard.
          </p>
        ) : null}
      </header>
      {person.sections.map((s) => (
        <section key={s.title} className="space-y-2">
          <h2 className="text-xs uppercase tracking-widest text-muted-foreground">{s.title}</h2>
          <p className="text-sm whitespace-pre-wrap break-words">{s.text}</p>
        </section>
      ))}
      {person.sections.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {person.isYou
            ? "You haven't written anything here yet."
            : person.email
              ? "There's nothing more to show here yet."
              : "You can see this person's name. The rest of their profile isn't shared with you."}
        </p>
      ) : null}
    </Page>
  );
}
