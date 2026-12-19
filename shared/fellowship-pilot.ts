/**
 * "Contribute to apply" pilot for the Public AI Policy Fellowship.
 *
 * Applicants apply by doing one small, real piece of fellowship work instead of
 * sending a cover letter. This file holds the cohort details and the starter
 * tasks; it holds no applicant data.
 *
 * The public call lives at https://publicai.network/policy-fellowship/ — keep
 * the facts below in step with it.
 */
import { z } from "zod";

export type FellowshipIssueArea = {
  id: string;
  label: string;
};

export type FellowshipStarterTask = {
  id: string;
  title: string;
  /** One line shown in the task picker. */
  summary: string;
  /** Full brief, shown once the applicant picks the task. Plain text, paragraphs split by blank lines. */
  brief: string;
  /** What a strong contribution includes, shown as a checklist. */
  lookFor: string[];
  minWords: number;
  maxWords: number;
  /** Rough time an applicant should spend. */
  timeHint: string;
};

export const FELLOWSHIP_COHORT = {
  key: "policy-fellowship-2027",
  name: "Public AI Policy Fellowship",
  organizer: "Public AI Network",
  callUrl: "https://publicai.network/policy-fellowship/",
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

/**
 * Starter tasks. Each one is a small piece of the work fellows do in the pilot,
 * and each finished contribution can go into the shared library or the policy
 * gap map, whether or not the applicant is selected.
 */
export const FELLOWSHIP_STARTER_TASKS: FellowshipStarterTask[] = [
  {
    id: "gap-map-entry",
    title: "Add an entry to the policy gap map",
    summary: "Find one place where AI policy is missing or thin in your issue area, and write it up.",
    brief:
      "Fellows keep a map of where AI policy is missing or thin. Add one entry for your issue area. It can be federal, state, or local.\n\nWrite the gap in one sentence. Say who it affects. Name what already exists nearby (a law, an agency program, a report) and link to it. Then say what public AI builders, researchers, or communities need that it doesn't cover.",
    lookFor: [
      "The gap stated in one plain sentence",
      "Who it affects, concretely",
      "At least one linked source for what already exists",
      "What public AI needs that current policy misses",
    ],
    minWords: 200,
    maxWords: 500,
    timeHint: "about an hour",
  },
  {
    id: "staffer-explainer",
    title: "Explain one public AI idea to a congressional staffer",
    summary: "Write a short explainer a staffer with no technical background could use tomorrow.",
    brief:
      "Pick one idea: public compute, open-weight models, a public data commons, or public AI services run by government. Explain it to a congressional staffer who has never worked on technology.\n\nSay what it is, why it matters to their boss's constituents, and one question it raises for policy. No jargon. End with two or three sources a staffer could read next.",
    lookFor: [
      "Readable by someone with no technical background",
      "Tied to something a constituent would notice",
      "One open policy question, stated fairly",
      "Two or three sources to read next",
    ],
    minWords: 250,
    maxWords: 500,
    timeHint: "about an hour",
  },
  {
    id: "recommendation-sketch",
    title: "Turn a public AI need into a policy recommendation",
    summary: "Take one thing public AI builders need and sketch a model policy that would provide it.",
    brief:
      "Pick one need in your issue area. For example: researchers at public universities can't get time on GPUs, or a city can't judge whether an AI tool it is buying is any good.\n\nSketch a model policy that meets it. Say what the mechanism is, who would carry it out (which agency or level of government), roughly how big it would need to be, and one risk or trade-off. Fellows don't advocate for or against specific bills, so describe the policy on its own terms.",
    lookFor: [
      "A specific need, not a general theme",
      "A mechanism someone could actually run",
      "Who carries it out, and at what scale",
      "One honest risk or trade-off",
    ],
    minWords: 300,
    maxWords: 600,
    timeHint: "one to two hours",
  },
  {
    id: "source-pack",
    title: "Build a source pack for the shared library",
    summary: "Gather and annotate five primary sources on one question in your issue area.",
    brief:
      "Fellows build a shared library that outlasts the pilot. Pick one question in your issue area, for example \"What compute does the federal government already make available to researchers?\"\n\nFind five primary sources: CRS or GAO reports, agency documents, state laws, court decisions, or peer-reviewed research. For each, give the link and two or three sentences on what a staffer can use it for.",
    lookFor: [
      "One clear question at the top",
      "Five primary sources, each linked",
      "Annotations that say what each source is good for",
      "Sources a staffer can trust",
    ],
    minWords: 200,
    maxWords: 600,
    timeHint: "about an hour",
  },
];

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

export function findStarterTask(id: string): FellowshipStarterTask | undefined {
  return FELLOWSHIP_STARTER_TASKS.find((t) => t.id === id);
}

export const fellowshipSubmissionSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().toLowerCase().email().max(200),
  issueAreaId: z.enum(
    FELLOWSHIP_ISSUE_AREAS.map((a) => a.id) as [string, ...string[]],
  ),
  taskId: z.enum(FELLOWSHIP_STARTER_TASKS.map((t) => t.id) as [string, ...string[]]),
  presence: z.enum(
    FELLOWSHIP_PRESENCE_OPTIONS.map((o) => o.id) as [FellowshipPresence, ...FellowshipPresence[]],
  ),
  contribution: z.string().trim().min(1).max(12000),
  /** Optional link to a doc or page with the work (or a profile). */
  link: z
    .string()
    .trim()
    .max(500)
    .url()
    .refine((u) => /^https?:\/\//i.test(u), "Link must start with http:// or https://")
    .optional()
    .or(z.literal("")),
  /** How they made it, including any AI tools. Optional, shown to reviewers. */
  process: z.string().trim().max(1000).optional().or(z.literal("")),
  /** Honeypot: real people leave this empty. */
  website: z.string().max(200).optional(),
  /** Milliseconds between opening the task and submitting. */
  elapsedMs: z.number().int().min(0).max(1000 * 60 * 60 * 24 * 30).optional(),
});

export type FellowshipSubmission = z.infer<typeof fellowshipSubmissionSchema>;

/** What organizers see for one contribution. */
export type FellowshipContribution = {
  id: string;
  createdAt: string;
  name: string;
  email: string;
  issueAreaId: string;
  taskId: string;
  presence: FellowshipPresence;
  contribution: string;
  link: string | null;
  process: string | null;
  wordCount: number;
  elapsedMs: number | null;
  status: FellowshipReviewStatus;
  reviewerNote: string | null;
  /** Reviewer hints. They sort, they never reject. */
  flags: string[];
  /** True for the made-up examples seeded into the preview store. */
  demo: boolean;
};

export type FellowshipPilotMode = "memory" | "postgres" | "closed";
