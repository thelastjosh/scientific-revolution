import type { Express, Request, Response } from "express";
import { AGENT_INTRO_LINK_DAYS, AGENT_INTRO_PATH, agentIntroProblems, agentIntroSchema } from "@shared/agent-intro";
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
          links: "optional: up to 5 public URLs (CV, LinkedIn, personal site), with or without https://",
          personAskedForThis: "required, must be true: the person asked you to do this",
          proofOfWork: "required: from step 2",
        },
      },
    ],
    whatHappensNext: `We email the person a private link that works for ${AGENT_INTRO_LINK_DAYS} days. When they open it, our interviewer sees your notes and checks them with the person. You won't receive the link. One introduction per person per day is enough: if an agent already introduced them in the last day, we don't send another email, and the notes that came first are the ones we keep.`,
    ifItWorked:
      "A 202 means we have your introduction. The answer is the same whether we're emailing them now or an agent already introduced them in the last day. It takes a few seconds. Please ask them to look for an email from Sourceful. If they can't find one, you can introduce them again in a day.",
    ifSomethingNeedsFixing:
      "A 400 means nothing was sent. message says what to fix, and fields lists it as [{ field, message }], where field is the place in your JSON, e.g. person.email, or links.0 for the first link. Then send it again with a fresh proofOfWork, because each challenge works once. If the body isn't valid JSON, you get only message.",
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
      const message =
        "Please include a fresh proofOfWork (see GET /api/agents for the three steps). Each challenge works once and lasts 10 minutes.";
      return res.status(400).json({ message, fields: [{ field: "proofOfWork", message }] });
    }
    const parsed = agentIntroSchema.safeParse(body);
    if (!parsed.success) {
      const fields = agentIntroProblems(parsed.error);
      return res.status(400).json({
        message: [
          "This introduction wasn't sent, because a few things need another look.",
          ...fields.map((f) => `${f.field}: ${f.message}`),
          "Then send it again with a fresh proofOfWork. See GET /api/agents for the shape.",
        ].join(" "),
        fields,
        issues: parsed.error.flatten(),
      });
    }
    try {
      const out = await createAgentIntroduction(parsed.data);
      res.status(out.status === "accepted" ? 202 : 200).json(out);
    } catch (e) {
      if (e instanceof AgentIntroError) {
        return res.status(e.status).json({ message: e.message });
      }
      throw e;
    }
  });
}
