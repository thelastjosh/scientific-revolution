/**
 * Fellowship application pilot for the Public AI Policy Fellowship.
 *
 * The fellowship call is the way in, but the page is meant as an invitation
 * into the movement and a chance to understand the person, not a CV drop.
 * Applicants go through a short primer on public AI policy (with optional
 * self-checks), answer two short questions about themselves, and can opt in
 * to hear about Public AI events in DC. Our responsibility is to the person
 * in front of us, whatever happens with their application.
 *
 * Primer text is drawn from the public call at
 * https://publicai.network/policy-fellowship/ — keep the two in step.
 * This file holds no applicant data.
 */
import { z } from "zod";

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
 * Two short questions. They are there to understand the person, not to test
 * writing: what draws them, and what they hope to get out of this.
 */
export const FELLOWSHIP_REFLECTION = {
  prompt: "What draws you to public AI, and to this issue area in particular?",
  minWords: 50,
  maxWords: 200,
} as const;

export const FELLOWSHIP_HOPES = {
  prompt:
    "What would you most like to learn or get out of this, whether or not you're selected as a fellow?",
  minWords: 20,
  maxWords: 150,
} as const;

export const FELLOWSHIP_PRESENCE_OPTIONS = [
  { id: "dc_area", label: "I live in or near Washington, DC" },
  { id: "relocating", label: "I'll be in the DC area by February 2027" },
  { id: "elsewhere", label: "I'm based somewhere else" },
] as const;

export type FellowshipPresence = (typeof FELLOWSHIP_PRESENCE_OPTIONS)[number]["id"];

export const FELLOWSHIP_REVIEW_STATUSES = ["new", "shortlisted", "maybe", "declined"] as const;
export type FellowshipReviewStatus = (typeof FELLOWSHIP_REVIEW_STATUSES)[number];

export function countWords(text: string): number {
  const t = text.trim();
  return t ? t.split(/\s+/).length : 0;
}

/** Number of self-check answers that match the primer's answers. */
export function scorePrimer(answers: Record<string, number>): number {
  return FELLOWSHIP_PRIMER.filter((s) => answers[s.id] === s.check.answer).length;
}

export const fellowshipSubmissionSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().toLowerCase().email().max(200),
  issueAreaId: z.enum(FELLOWSHIP_ISSUE_AREAS.map((a) => a.id) as [string, ...string[]]),
  presence: z.enum(
    FELLOWSHIP_PRESENCE_OPTIONS.map((o) => o.id) as [FellowshipPresence, ...FellowshipPresence[]],
  ),
  /** Section id → chosen option index. */
  primerAnswers: z.record(z.string().max(64), z.number().int().min(0).max(10)),
  reflection: z.string().trim().min(1).max(3000),
  hopes: z.string().trim().min(1).max(2000),
  /** Optional link to a resume, LinkedIn or personal site. */
  link: z
    .string()
    .trim()
    .max(500)
    .url()
    .refine((u) => /^https?:\/\//i.test(u), "Link must start with http:// or https://")
    .optional()
    .or(z.literal("")),
  /** Opt-in to hear about Public AI events in DC. */
  eventsOptIn: z.boolean().optional(),
  /** Honeypot: real people leave this empty. */
  website: z.string().max(200).optional(),
  /** Milliseconds between opening the page and submitting. */
  elapsedMs: z.number().int().min(0).max(1000 * 60 * 60 * 24 * 30).optional(),
});

export type FellowshipSubmission = z.infer<typeof fellowshipSubmissionSchema>;

/** What organizers see for one application. */
export type FellowshipApplication = {
  id: string;
  createdAt: string;
  name: string;
  email: string;
  issueAreaId: string;
  presence: FellowshipPresence;
  reflection: string;
  hopes: string;
  link: string | null;
  wordCount: number;
  primerScore: number;
  primerTotal: number;
  eventsOptIn: boolean;
  elapsedMs: number | null;
  status: FellowshipReviewStatus;
  reviewerNote: string | null;
  /** Reviewer hints. They sort, they never reject. */
  flags: string[];
  /** True for the made-up examples seeded into the preview store. */
  demo: boolean;
};

export type FellowshipPilotMode = "memory" | "postgres" | "closed";
