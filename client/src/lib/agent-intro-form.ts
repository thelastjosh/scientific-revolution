/** The form on /agents: what it sends, and which of its fields need another look. No React in here, so plain node tests can go through it. */
import {
  AGENT_INTRO_PATH,
  agentIntroProblems,
  agentIntroSchema,
  type AgentIntroProblem,
  type AgentIntroResult,
} from "@shared/agent-intro";
import { solveHumanCheck, type HumanCheckChallenge } from "@shared/human-check";
import { isObject, reached, whatWentWrong } from "./form-errors";

export const emptyIntro = {
  agentName: "",
  agentOperator: "",
  firstName: "",
  lastName: "",
  email: "",
  opportunity: "",
  about: "",
  hopes: "",
  links: "",
  asked: false,
};

export type IntroForm = typeof emptyIntro;
export type IntroField = keyof IntroForm;

/** Where each field goes in what we send. */
const FIELD_AT: Record<string, IntroField> = {
  "agent.name": "agentName",
  "agent.operator": "agentOperator",
  "person.firstName": "firstName",
  "person.lastName": "lastName",
  "person.email": "email",
  opportunity: "opportunity",
  about: "about",
  hopes: "hopes",
  links: "links",
  personAskedForThis: "asked",
};

const ANOTHER_LOOK = "This wasn't sent yet. Please check:";
const CHECK_RAN_OUT = "The check behind this form ran out, so this wasn't sent. Please send it again.";
const NOT_SENT = "We couldn't send this introduction. Please try again in a moment.";

/** Why an introduction wasn't sent, with a sentence for each field that needs another look. */
export class IntroNotSent extends Error {
  constructor(
    message: string,
    readonly fields: Partial<Record<IntroField, string>> = {},
  ) {
    super(message);
  }
}

/** Separated by spaces or new lines, and often by a comma as well, or written as a list: "1. example.org". */
const linksIn = (typed: string) =>
  typed
    .split(/\s+/)
    .map((link) => link.replace(/[,;]+$/, ""))
    .filter((link) => link && !/^(?:\d{1,2}[.)]|[-*•])$/.test(link));

function introduction(f: IntroForm) {
  const links = linksIn(f.links);
  return {
    agent: { name: f.agentName, operator: f.agentOperator || undefined },
    person: { firstName: f.firstName, lastName: f.lastName || undefined, email: f.email },
    opportunity: f.opportunity || undefined,
    about: f.about,
    hopes: f.hopes || undefined,
    links: links.length ? links : undefined,
    personAskedForThis: f.asked,
  };
}

/** Null when none of it is about a field on the page. */
function needsAnotherLook(f: IntroForm, problems: AgentIntroProblem[]): IntroNotSent | null {
  const fields: Partial<Record<IntroField, string>> = {};
  for (const { field, message } of problems) {
    const [, which] = /^links\.(\d+)$/.exec(field) ?? [];
    if (which !== undefined) {
      const link = linksIn(f.links)[Number(which)] ?? "";
      const shown = link.length > 60 ? `${link.slice(0, 60)}…` : link;
      fields.links = [fields.links, `${shown}: ${message}`].filter(Boolean).join(" ");
    } else if (Object.hasOwn(FIELD_AT, field)) {
      const name = FIELD_AT[field]!;
      fields[name] = name === "asked" ? "Please only introduce someone who asked you to. If they did, tick this box." : message;
    }
  }
  return Object.keys(fields).length ? new IntroNotSent(ANOTHER_LOOK, fields) : null;
}

/** The same check the server makes, before anything is sent. */
export function checkIntroduction(f: IntroForm): IntroNotSent | null {
  const parsed = agentIntroSchema.omit({ proofOfWork: true }).safeParse(introduction(f));
  return parsed.success ? null : needsAnotherLook(f, agentIntroProblems(parsed.error));
}

async function freshProofOfWork(): Promise<string> {
  const r = await reached(fetch("/api/human-check/challenge", { cache: "no-store" }));
  const challenge = r.ok ? ((await r.json().catch(() => null)) as HumanCheckChallenge | null) : null;
  if (!challenge) throw new IntroNotSent("Couldn't start the check. Please try again.");
  const proof = await solveHumanCheck(challenge);
  if (!proof) throw new IntroNotSent("Couldn't finish the check. Please try again.");
  return proof;
}

function problemsIn(data: unknown): AgentIntroProblem[] {
  const fields = isObject(data) && Array.isArray(data.fields) ? data.fields : [];
  return fields.filter(
    (p): p is AgentIntroProblem => isObject(p) && typeof p.field === "string" && typeof p.message === "string",
  );
}

export async function sendIntroduction(f: IntroForm): Promise<AgentIntroResult> {
  const proofOfWork = await freshProofOfWork();
  const r = await reached(
    fetch(AGENT_INTRO_PATH, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...introduction(f), proofOfWork }),
    }),
  );
  const data: unknown = await r.json().catch(() => null);
  if (r.ok && isObject(data) && typeof data.status === "string") return data as AgentIntroResult;
  const problems = problemsIn(data);
  if (problems.some((p) => p.field === "proofOfWork")) throw new IntroNotSent(CHECK_RAN_OUT);
  throw needsAnotherLook(f, problems) ?? new IntroNotSent(whatWentWrong(r.status, data, NOT_SENT));
}
