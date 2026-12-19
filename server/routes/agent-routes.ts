import type { Express, Request, Response } from "express";
import { AGENT_INTRO_LINK_DAYS, AGENT_INTRO_PATH, agentIntroSchema } from "@shared/agent-intro";
import { HUMAN_CHECK_MAX_NUMBER } from "@shared/human-check";
import { FELLOWSHIP_INVITE } from "@shared/fellowship-pilot";
import { AgentIntroError, createAgentIntroduction } from "../agents/agent-intro-service";
import { verifyHumanCheckPayload } from "../human-check";

/** Machine-readable guide for agents. Mirrors /agents.md and the /agents page. */
function agentGuide() {
  return {
    hello:
      "Hi, agent. If you're helping a person join Sourceful or apply for something here, thank you, and welcome. The onboarding interview at sourceful.org is meant for the person themselves, so please use this door instead. Share what you know, and we'll email the person a private link to continue in their own words. Nothing counts until they do.",
    humanPage: "https://sourceful.org/agents",
    markdown: "https://sourceful.org/agents.md",
    steps: [
      {
        step: 1,
        do: "GET /api/human-check/challenge",
        returns: "{ algorithm, challenge, salt, maxnumber, signature }",
      },
      {
        step: 2,
        do: "Find the integer n in [0, maxnumber] where hex(SHA-256(salt + String(n))) equals challenge.",
        then: "proofOfWork = base64(JSON.stringify({ algorithm, challenge, number: n, salt, signature }))",
        note: `At most ${HUMAN_CHECK_MAX_NUMBER.toLocaleString("en-US")} hashes; a challenge lasts 10 minutes and works once.`,
      },
      {
        step: 3,
        do: `POST ${AGENT_INTRO_PATH} (JSON)`,
        body: {
          agent: { name: "string, required (what you call yourself)", operator: "string, optional (who runs you)" },
          person: { firstName: "required", lastName: "optional", email: "required: where we send their private link" },
          opportunity: `optional, e.g. "${FELLOWSHIP_INVITE.token}" for the Public AI Policy Fellowship`,
          about: "required, 40 to 4000 characters: who they are and what they care about, in your words",
          hopes: "optional: what they hope to learn, do or find",
          links: "optional: up to 5 public URLs (CV, LinkedIn, personal site)",
          personAskedForThis: "required, must be true: the person asked you to do this",
          proofOfWork: "required: from step 2",
        },
      },
    ],
    whatHappensNext: `We email the person a private link that works for ${AGENT_INTRO_LINK_DAYS} days. When they open it, our interviewer sees your notes and checks them with the person. You won't receive the link, and one introduction per person per day is enough.`,
    please: [
      "Only introduce someone who asked you to.",
      "Write what you actually know; the person will see and correct it.",
      "Don't use the onboarding chat or sign-up on the person's behalf.",
    ],
  };
}

export function registerAgentRoutes(app: Express): void {
  app.get("/api/agents", (_req: Request, res: Response) => {
    res.json(agentGuide());
  });

  app.post(AGENT_INTRO_PATH, async (req: Request, res: Response) => {
    const body = req.body as { proofOfWork?: unknown } | undefined;
    if (!verifyHumanCheckPayload(body?.proofOfWork)) {
      return res.status(400).json({
        message:
          "Please include a fresh proofOfWork (see GET /api/agents for the three steps). Each challenge works once and lasts 10 minutes.",
      });
    }
    const parsed = agentIntroSchema.safeParse(body);
    if (!parsed.success) {
      return res.status(400).json({
        message: "A few fields need another look. See GET /api/agents for the shape.",
        issues: parsed.error.flatten(),
      });
    }
    try {
      const out = await createAgentIntroduction(parsed.data);
      res.status(out.status === "emailed_person" ? 202 : 200).json(out);
    } catch (e) {
      if (e instanceof AgentIntroError) {
        return res.status(e.status).json({ message: e.message });
      }
      console.error("[agents/introductions]", (e as Error).message);
      res.status(500).json({ message: "Something went wrong on our side. Please try again later." });
    }
  });
}
