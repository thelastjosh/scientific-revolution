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

const noLinks = (s: string) => !/https?:\/\/|www\./i.test(s);

export const agentIntroSchema = z.object({
  agent: z.object({
    /** What the agent calls itself, e.g. "Claude" or "Maya's assistant". */
    name: z
      .string()
      .trim()
      .min(1)
      .max(60)
      .refine(noLinks, "Please leave links out of the agent's name"),
    /** Who runs or built the agent, if known. */
    operator: z.string().trim().max(120).optional(),
  }),
  person: z.object({
    firstName: z
      .string()
      .trim()
      .min(1)
      .max(50)
      .refine(noLinks, "Please leave links out of the name"),
    lastName: z.string().trim().max(50).optional(),
    /** Where we send the private link. Only the person can continue from it. */
    email: z.string().trim().email().max(254),
  }),
  /** What they're coming for, e.g. "public-ai-policy-fellowship-2027", or a few words. */
  opportunity: z.string().trim().max(200).optional(),
  /** In the agent's words: who this person is and what they care about. */
  about: z.string().trim().min(40).max(4000),
  /** What the person hopes to learn, do or find here. */
  hopes: z.string().trim().max(1500).optional(),
  /** Public pages about them: CV, LinkedIn, personal site. Up to five. */
  links: z.array(z.string().trim().url().max(500)).max(5).optional(),
  /** The agent confirms the person asked it to do this. */
  personAskedForThis: z.literal(true),
  /** A solved check from GET /api/human-check/challenge (see /agents). */
  proofOfWork: z.string().min(1).max(2000),
});

export type AgentIntroInput = z.infer<typeof agentIntroSchema>;

export type AgentIntroResult = {
  status: "emailed_person" | "dry_run";
  message: string;
  /** When the person's link stops working. */
  expiresAt: string;
};

export const AGENT_INTRO_LINK_DAYS = 14;

/** Every agent-made invite's relationship label starts with this. */
export const AGENT_INVITE_LABEL_PREFIX = "AI agent: ";
