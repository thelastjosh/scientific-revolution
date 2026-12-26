const btnClass =
  "border border-border px-3 py-1.5 text-xs font-medium uppercase tracking-wider hover:bg-foreground hover:text-background transition-colors";

type ProfilePreviewFollowUpProps = {
  /** Then there's no account left to create. */
  signedIn: boolean;
  onCreateAccount: () => void;
  onWriteAboutYou: () => void;
};

export function ProfilePreviewFollowUp({
  signedIn,
  onCreateAccount,
  onWriteAboutYou,
}: ProfilePreviewFollowUpProps) {
  return (
    <div className="space-y-3 text-left" role="group" aria-label="Next step">
      <p className="text-sm font-normal text-foreground leading-relaxed">
        {signedIn
          ? "Would you like to add something in your own words?"
          : "Would you like to create an account with this, or add something in your own words first?"}
      </p>
      <div className="flex flex-wrap gap-2">
        {signedIn ? null : (
          <button type="button" onClick={onCreateAccount} className={btnClass}>
            Create account
          </button>
        )}
        <button type="button" onClick={onWriteAboutYou} className={btnClass}>
          Write about yourself
        </button>
      </div>
    </div>
  );
}
