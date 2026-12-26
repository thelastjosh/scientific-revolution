import type { ReactNode } from "react";
import { CircleHelp } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

export type ManifestFieldId = "profile" | "relationship" | "skill";

type Help = {
  name: string;
  purpose: string;
  example: string;
  readers: ReactNode;
  matching: string;
  additions: ReactNode;
};

/**
 * People decide what to write from this, so it has to stay true. When one of these changes, change it here too:
 * - who reads: `userToPerson` (server/dashboard-service.ts), /api/admin/summary (server/routes.ts) and
 *   `listFellowshipPeople` (server/fellowship-pilot/invite.ts), and what puts someone on that list;
 * - matching: `loadCandidates` (server/matchmaking/runner.ts) and server/matchmaking/profile-text.ts;
 * - what we add: client/src/features/onboarding/profile-additions.ts, and the two services that read links and CVs.
 * The box in the interview says who can read it too: client/src/features/onboarding/AboutYouCard.tsx.
 */
const HELP: Record<ManifestFieldId, Help> = {
  profile: {
    name: "profile.md",
    purpose: "Who you are: what you do, what you've done and what you care about.",
    example: "I run a seed library, and I used to teach maths.",
    readers: (
      <>
        <p>Sourceful's admins can read all of it.</p>
        <p>
          If you're on the Public AI Policy Fellowship's list, its reviewers can read up to the first 6,000 characters.
          You're on it if you created an account or logged in on the fellowship's page or through its link, said yes to
          joining there, or came in through the link we emailed you after an AI agent introduced you for it. If the
          page didn't tell you who reads your profile before you joined that way, you're not on the list unless you say
          yes on the fellowship's page.
        </p>
        <p>
          Other members see your name, but not this text. That includes the people whose tasks you're offered. We don't
          show it to organizations or their agents either.
        </p>
      </>
    ),
    matching:
      "We compare all of it with the words in a task, to find someone who fits. No AI service is involved in that.",
    additions: (
      <>
        <p>
          If you share a link or a CV in the interview, we add it at the end. For a link, that's a short summary, which
          an AI service may write, or the start of the page. For a CV file, it's the first 3,000 characters, word for
          word.
        </p>
        <p>
          A CV you share as a link can be copied word for word too. So check what we added for things like your address
          or phone number.
        </p>
        <p>
          In the interview you can also say yes to a text about you. It starts from what you said there, sometimes put
          together by an AI service, and you can change it first. We add it the way you left it. If the
          fellowship's reviewers can read your profile, they can read that text wherever it ends up. We don't copy the
          rest of the interview.
        </p>
        <p>
          What we add counts for matching right away. If you'd rather it didn't, take it out here and press "Save
          Profile".
        </p>
      </>
    ),
  },
  relationship: {
    name: "relationship.md",
    purpose: "Who you work with, and the groups you belong to.",
    example: "Ana and I look after the seed library together.",
    readers: (
      <>
        <p>Sourceful's admins can read all of it.</p>
        <p>Other members see your name, but not this text. We don't show it to organizations or their agents either.</p>
      </>
    ),
    matching: "We don't use this text to match you with tasks.",
    additions: <p>Nothing. Only you write here.</p>,
  },
  skill: {
    name: "skill.md",
    purpose: "What you can do, and how and when you like to work.",
    example: "I translate from Portuguese, mostly in the evenings.",
    readers: (
      <>
        <p>Sourceful's admins can read all of it.</p>
        <p>
          Other members see your name, but not this text. That includes the people whose tasks you're offered. We don't
          show it to organizations or their agents either.
        </p>
      </>
    ),
    matching:
      "We compare all of it with the words in a task, to find someone who fits. No AI service is involved in that.",
    additions: <p>Nothing. Only you write here.</p>,
  },
};

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-1.5">
      <h3 className="font-bold">{title}</h3>
      {children}
    </section>
  );
}

/** Opens on a click or a tap. A tooltip doesn't open on a touchscreen, and can't be scrolled. */
export function ManifestFieldHelpTooltip({ field }: { field: ManifestFieldId }) {
  const { name, purpose, example, readers, matching, additions } = HELP[field];
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button
          type="button"
          // The area around it counts as well, so it's easy to tap.
          className="relative before:absolute before:-inset-y-3.5 before:-left-1.5 before:-right-6 inline-flex items-center justify-center text-muted-foreground hover:text-foreground focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-foreground rounded-sm"
          aria-label={`About ${name}`}
        >
          <CircleHelp className="w-3.5 h-3.5" aria-hidden />
        </button>
      </DialogTrigger>
      <DialogContent className="max-w-md border-border font-mono text-xs leading-relaxed break-words">
        <div className="space-y-1.5 pr-6">
          <DialogTitle className="text-sm">About {name}</DialogTitle>
          <DialogDescription className="text-xs leading-relaxed text-foreground">{purpose}</DialogDescription>
          <p className="text-muted-foreground">For example: "{example}"</p>
        </div>
        <Part title="Who can read it">{readers}</Part>
        <Part title="Matching">
          <p>{matching}</p>
        </Part>
        <Part title="What we add">{additions}</Part>
      </DialogContent>
    </Dialog>
  );
}
