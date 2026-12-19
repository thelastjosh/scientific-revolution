import { useEffect, useState } from "react";
import { Link } from "wouter";
import Home from "@/features/onboarding/HomePage";
import { FELLOWSHIP_COHORT, FELLOWSHIP_INVITE } from "@shared/fellowship-pilot";

/**
 * The Public AI Policy Fellowship landing page is the usual Sourceful onboarding,
 * with the fellowship invite attached and one line saying where you are.
 * Josh, Dec 19: "just start onboarding them".
 */
export default function FellowshipPage() {
  const [canReview, setCanReview] = useState(false);

  useEffect(() => {
    fetch("/api/fellowship/pilot", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { canReview?: boolean } | null) => setCanReview(Boolean(d?.canReview)))
      .catch(() => setCanReview(false));
  }, []);

  const banner = (
    <span>
      Applying for the{" "}
      <a href={FELLOWSHIP_COHORT.callUrl} className="underline" target="_blank" rel="noreferrer">
        {FELLOWSHIP_COHORT.name}
      </a>
      ? You're in the right place. Tell us about yourself below.
      {canReview ? (
        <>
          {" "}
          ·{" "}
          <Link href="/publicai/policy-fellowship/review" className="underline">
            Review
          </Link>
        </>
      ) : null}
    </span>
  );

  return <Home inviteToken={FELLOWSHIP_INVITE.token} banner={banner} />;
}
