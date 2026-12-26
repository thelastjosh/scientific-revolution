/**
 * The agent door: how an AI agent helping a person introduces them to Sourceful.
 *
 * The onboarding interview is for people telling their own story. Agents are
 * welcome too, through this separate path: the agent shares what it knows,
 * we email the person a private link, and nothing counts until the person
 * opens it and confirms in their own words. The agent never gets that link.
 */
import { z } from "zod";

export const AGENT_INTRO_PATH = "/api/agents/introductions";

/** The database can't hold a null character, which sometimes comes along with pasted text. */
const text = () =>
  z
    .string()
    .trim()
    .regex(
      /^[^\0]*$/,
      "There's a hidden character in here that we can't save. Type this again, or paste it as plain text.",
    );

const noLinks = (s: string) => !/https?:\/\/|www\./i.test(s);

/** "linkedin.com/in/ana" is how people write a link, so we put the "https://" in front. Anything else stays as it is. */
function withHttps(link: string): string {
  // "example.org:8080" has a port, not a scheme.
  if (/^[a-z][a-z\d+.-]*:(?!\d)/i.test(link)) return link;
  try {
    const { hostname, username } = new URL(`https://${link}`);
    // A plain word, a number or an email address would pass for a page as well.
    return !username && /^[^,;]+\.[^.,;]*[a-z][^.,;]*\.?$/.test(hostname) ? `https://${link}` : link;
  } catch {
    return link;
  }
}

export const agentIntroSchema = z.object({
  agent: z.object({
    /** What the agent calls itself, e.g. "Claude" or "Maya's assistant". */
    name: text()
      .min(1)
      .max(60)
      .refine(noLinks, "Please leave links out of the agent's name"),
    /** Who runs or built the agent, if known. */
    operator: text().max(120).optional(),
  }),
  person: z.object({
    firstName: text()
      .min(1)
      .max(50)
      .refine(noLinks, "Please leave links out of the name"),
    /** Kept in the notes that the person gets to check, and not in the email. */
    lastName: text()
      .max(50)
      .refine(noLinks, "Please leave links out of the name")
      .optional(),
    /** Where we send the private link. Only the person can continue from it. */
    email: z.string().trim().email().max(254),
  }),
  /** What they're coming for, e.g. "public-ai-policy-fellowship-2027", or a few words. */
  opportunity: text().max(200).optional(),
  /** In the agent's words: who this person is and what they care about. */
  about: text().min(40).max(4000),
  /** What the person hopes to learn, do or find here. */
  hopes: text().max(1500).optional(),
  /** Public pages about them: CV, LinkedIn, personal site. Up to five, with or without "https://". */
  links: z.array(text().max(500).transform(withHttps).pipe(z.string().url())).max(5).optional(),
  /** The agent confirms the person asked it to do this. */
  personAskedForThis: z.literal(true),
  /** A solved check from GET /api/human-check/challenge (see /agents). */
  proofOfWork: z.string().min(1).max(2000),
});

/** One thing to fix. `field` is where it is in what was sent, e.g. "person.email", or "links.0" for the first link. */
export type AgentIntroProblem = { field: string; message: string };

const KINDS: Record<string, string> = { array: "a list", object: "an object" };

function whatToFix(issue: z.ZodIssue): string {
  switch (issue.code) {
    case "invalid_type":
      if (issue.received === "undefined") return "This is missing. Please add it.";
      return `This should be ${KINDS[issue.expected] ?? "text"}. If it's optional, you can also leave it out.`;
    case "invalid_literal":
      return "This has to be true. Please only introduce someone who asked you to.";
    case "too_small":
      return issue.minimum === 1
        ? "This is missing. Please add it."
        : `This is a little short. Use at least ${issue.minimum} characters.`;
    case "too_big":
      return issue.type === "array"
        ? `That's too many. Keep it to ${issue.maximum}.`
        : `This is too long. Keep it to ${issue.maximum.toLocaleString("en-US")} characters or fewer.`;
    case "invalid_string":
      if (issue.validation === "email") return "This needs to be a full email address, like ana@example.org.";
      if (issue.validation === "url") return "This isn't a web address we can read. Write it like https://example.org/ana.";
  }
  return /[.!?]$/.test(issue.message) ? issue.message : `${issue.message}.`;
}

/** What to fix, once per field, in words for the page and for an agent alike. */
export function agentIntroProblems(error: z.ZodError): AgentIntroProblem[] {
  const tooManyLinks = error.issues.some((i) => i.code === "too_big" && i.type === "array");
  const found = new Map<string, string>();
  for (const issue of error.issues) {
    // First they choose which links to keep.
    if (tooManyLinks && issue.path[0] === "links" && issue.path.length > 1) continue;
    const field = issue.path.join(".");
    if (!found.has(field)) found.set(field, whatToFix(issue));
  }
  return Array.from(found, ([field, message]) => ({ field, message }));
}

export type AgentIntroInput = z.infer<typeof agentIntroSchema>;

export type AgentIntroResult = {
  status: "accepted" | "dry_run";
  message: string;
};

export const AGENT_INTRO_LINK_DAYS = 14;

/** Every agent-made invite's relationship label starts with this. */
export const AGENT_INVITE_LABEL_PREFIX = "AI agent: ";

/** And its token with this. Nobody else can choose a token. */
export const AGENT_INVITE_TOKEN_PREFIX = "agent-";
