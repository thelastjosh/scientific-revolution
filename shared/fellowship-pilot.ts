/**
 * Public AI Policy Fellowship: the way in through Sourceful.
 *
 * The fellowship call links to /publicai/policy-fellowship. That page resets expectations
 * (this isn't just a CV and a cover letter), offers an optional primer on
 * public AI policy, and then starts the usual Sourceful interview through a
 * shared invite link, so applicants tell their own story in whatever form
 * they like: a CV, a LinkedIn link, or a conversation. Organizers see who
 * came in through that link on /publicai/policy-fellowship/review.
 *
 * Primer text is drawn from the public call at
 * https://publicai.network/policy-fellowship/ — keep the two in step.
 * This file holds no applicant data.
 */

export type FellowshipIssueArea = { id: string; label: string };

export type FellowshipPrimerSection = {
  id: string;
  title: string;
  /** Plain text; paragraphs split by blank lines. */
  body: string;
  check: {
    question: string;
    options: string[];
    /** Index into options. */
    answer: number;
    /** Shown after the applicant answers. */
    explain: string;
  };
};

export const FELLOWSHIP_COHORT = {
  key: "policy-fellowship-2027",
  name: "Public AI Policy Fellowship",
  organizer: "Public AI Network",
  callUrl: "https://publicai.network/policy-fellowship/",
  seminarUrl: "https://publicai.network/seminar.html",
  basedIn: "Washington, DC",
  locationNote:
    "This is a DC-based cohort. Fellows meet in person in Washington, DC, and do the rest of the work remotely, so you should live in or near DC for the pilot.",
  dates: "February–August 2027",
  commitment: "3–5 hours/week",
  honorarium: "$1,000",
  deadlineLabel: "January 15, 2027",
  /** End of the deadline day in Washington, DC. */
  deadlineIso: "2027-01-16T04:59:59Z",
} as const;

export const FELLOWSHIP_ISSUE_AREAS: FellowshipIssueArea[] = [
  { id: "ai-governance", label: "AI governance, oversight, and regulation" },
  { id: "public-ai-infrastructure", label: "Public compute, data, and research infrastructure" },
  { id: "ai-democracy", label: "Democratic participation, transparency, and accountability" },
  { id: "ai-workforce-labor", label: "Work, jobs, and economic opportunity" },
  { id: "ai-safety-security", label: "Safety, security, and risk" },
];

export const FELLOWSHIP_PRIMER: FellowshipPrimerSection[] = [
  {
    id: "what-public-ai-needs",
    title: "What public AI needs",
    body:
      "Public AI is AI built and run as public infrastructure. The community building it knows what it needs: compute, data, open models, and public institutions that can build and run them.\n\nMost of that hasn't been written down yet as model policies or concrete recommendations a staffer can pick up. That translation is the fellowship's job.",
    check: {
      question: "What is the main gap the fellowship works on?",
      options: [
        "Building new AI models",
        "Turning what public AI needs into concrete policy recommendations",
        "Placing fellows inside congressional offices",
      ],
      answer: 1,
      explain: "Fellows translate community needs into recommendations, model policies and resources. They don't build models.",
    },
  },
  {
    id: "why-now",
    title: "Why now",
    body:
      "AI doesn't fit Congress's committee map. It touches commerce, labor, energy, defense, education and the judiciary at once.\n\nCommittee staffing is roughly where it was in the 1980s, the Office of Technology Assessment is gone, and more than 100 new Members have just arrived, many of whom will learn AI policy on the job.",
    check: {
      question: "Why is AI hard for Congress to handle?",
      options: [
        "It falls under one small committee",
        "It cuts across many committees, with thin staffing and no technology assessment office",
        "Congress has already passed most of the AI laws it needs",
      ],
      answer: 1,
      explain: "AI cuts across many committees, staffing is thin, and the Office of Technology Assessment no longer exists.",
    },
  },
  {
    id: "what-fellows-do",
    title: "What fellows do",
    body:
      "Each fellow takes one issue area. Over February to August 2027, at 3 to 5 hours a week, a fellow maps where policy is missing (the policy gap map), talks with builders and communities, turns what they need into recommendations and model policies, writes short explainers for staffers, and runs at least one briefing with partner organizations.\n\nA short technical primer at the start covers how AI is built and run. No technical background is needed.",
    check: {
      question: "Which of these is part of a fellow's work?",
      options: [
        "Recording policy gaps in their issue area on a shared map",
        "Writing code for open models",
        "Campaigning for candidates",
      ],
      answer: 0,
      explain: "Fellows record gaps on the policy gap map, then turn them into recommendations and resources.",
    },
  },
  {
    id: "ground-rules",
    title: "Ground rules",
    body:
      "The fellowship runs through Metagov, a 501(c)(3), so US rules on lobbying and political activity apply.\n\nFellows can research and publish recommendations, including model policies. They don't endorse candidates or argue for or against specific bills. Briefings are educational and open to both parties. Fellows work outside government offices; this is not a placement program.",
    check: {
      question: "Which of these can a fellow do?",
      options: [
        "Endorse a candidate who supports public AI",
        "Urge a Member to vote for a specific bill",
        "Publish a model policy for public compute",
      ],
      answer: 2,
      explain: "Model policies are fine. Endorsements and advocacy for or against specific bills are not.",
    },
  },
];

/**
 * Invites from the agent door hold this too, and it's how the reviewers' list finds them. So keep it when you
 * edit the description, or people introduced earlier drop off the list.
 */
export const FELLOWSHIP_DESCRIPTION_START = "Came in through the Public AI Policy Fellowship 2027 call";

/**
 * Shared onboarding invite for the fellowship. The interviewer sees the
 * description, and so does the applicant in their profile preview, so it is
 * written to be read by both.
 */
export const FELLOWSHIP_INVITE = {
  token: "public-ai-policy-fellowship-2027",
  organizationId: "public-ai",
  inviterRelationshipLabel: "Public AI Policy Fellowship",
  description:
    `${FELLOWSHIP_DESCRIPTION_START} (a DC-based cohort of five fellows, February to August 2027). This conversation is how we get to know you: your story, what draws you to public AI and which issue area, whether you're in or near Washington, DC, and what you hope to learn or get out of this, whether or not you're selected. Share a CV or LinkedIn if you like, or just talk.`,
} as const;

/** What `FellowshipPerson` gives the reviewers, in words for the person. Keep the two in step. */
const REVIEWERS_READ = "the fellowship's reviewers can read your name, email address and the start of your profile";
export const FELLOWSHIP_REVIEWERS_READ = `${REVIEWERS_READ}.`;
/**
 * The fellowship's invites do this too, so whoever is about to use one reads it first. Which messages those are
 * follows from `resolveOrganizationIdForTask` (server/task-organization.ts).
 */
export const FELLOWSHIP_MEMBERSHIP =
  "You also become a member of Public AI on Sourceful, so it can read messages about tasks you own, unless they belong to another organization.";
/** For someone an agent introduced. */
export const FELLOWSHIP_REVIEWERS_READ_INTRODUCED = `${REVIEWERS_READ}, and see that an AI agent introduced you.`;

/** One person with an account who joined through the fellowship's invite, or an agent's introduction for it once we told them who reads their profile. */
export type FellowshipPerson = {
  userId: string;
  name: string;
  email: string;
  joinedAt: string;
  bio: string | null;
  profileExcerpt: string | null;
  introducedByAgent: boolean;
};
