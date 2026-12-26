import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";

type ProfileSummaryDrawerProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  profile: {
    name: string;
    email: string;
    inviteDescription: string | null;
    inviteResearchSummary: string | null;
    headline?: string | null;
    sourcePageUrl?: string | null;
  };
  /** The text from the interview, once it's on their profile. */
  aboutYou?: string | null;
};

export function ProfileSummaryDrawer({
  open,
  onOpenChange,
  profile,
  aboutYou,
}: ProfileSummaryDrawerProps) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-[360px] overflow-y-auto border-l border-border px-4 font-mono">
        <SheetHeader>
          <SheetTitle className="text-left text-sm uppercase tracking-widest">
            Profile so far
          </SheetTitle>
        </SheetHeader>
        <div className="mt-6 space-y-3 text-sm">
          <p>
            <span className="text-muted-foreground">Name:</span> {profile.name}
          </p>
          {profile.headline ? (
            <p>
              <span className="text-muted-foreground">Headline:</span> {profile.headline}
            </p>
          ) : null}
          {profile.sourcePageUrl ? (
            <p className="text-xs break-all">
              <span className="text-muted-foreground">Source:</span>{" "}
              <a
                href={profile.sourcePageUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary underline"
              >
                {profile.sourcePageUrl}
              </a>
            </p>
          ) : null}
          <p>
            <span className="text-muted-foreground">Email:</span> {profile.email}
          </p>
          {aboutYou ? (
            <div className="space-y-1">
              <p className="text-muted-foreground">About you:</p>
              <p className="text-xs whitespace-pre-line break-words">{aboutYou}</p>
            </div>
          ) : null}
          {profile.inviteDescription ? (
            <p>
              <span className="text-muted-foreground">About your invitation:</span>{" "}
              {profile.inviteDescription}
            </p>
          ) : null}
          {profile.inviteResearchSummary ? (
            <div className="space-y-1">
              <p className="text-muted-foreground">Notes about you:</p>
              <p className="text-xs text-muted-foreground whitespace-pre-line">
                {profile.inviteResearchSummary}
              </p>
            </div>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
