import { useState, type FormEvent, type ReactNode } from "react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { solveHumanCheck, type HumanCheckChallenge } from "@shared/human-check";
import { AGENT_INTRO_PATH, type AgentIntroResult } from "@shared/agent-intro";
import { FELLOWSHIP_INVITE } from "@shared/fellowship-pilot";

const labelCls = "text-[10px] uppercase tracking-widest text-muted-foreground";
const btnCls = "rounded-none uppercase tracking-wider text-xs";
const fieldCls = "rounded-none text-sm";

const FELLOWSHIP_TOKEN = FELLOWSHIP_INVITE.token;

type FormState = {
  agentName: string;
  agentOperator: string;
  firstName: string;
  lastName: string;
  email: string;
  opportunity: string;
  about: string;
  hopes: string;
  links: string;
  asked: boolean;
};

const empty: FormState = {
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

async function freshProofOfWork(): Promise<string> {
  const r = await fetch("/api/human-check/challenge", { cache: "no-store" });
  if (!r.ok) throw new Error("Couldn't start the check. Please try again.");
  const c = (await r.json()) as HumanCheckChallenge;
  const p = await solveHumanCheck(c);
  if (!p) throw new Error("Couldn't finish the check. Please try again.");
  return p;
}

function Field({
  id,
  label,
  hint,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1">
      <label htmlFor={id} className={labelCls}>
        {label}
      </label>
      {children}
      {hint ? <p className="text-[11px] text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

export default function Agents() {
  const [f, setF] = useState<FormState>(empty);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AgentIntroResult | null>(null);

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) =>
    setF((prev) => ({ ...prev, [k]: v }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSending(true);
    try {
      const proofOfWork = await freshProofOfWork();
      const links = f.links
        .split(/\s+/)
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(0, 5);
      const r = await fetch(AGENT_INTRO_PATH, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          agent: { name: f.agentName, operator: f.agentOperator || undefined },
          person: { firstName: f.firstName, lastName: f.lastName || undefined, email: f.email },
          opportunity: f.opportunity || undefined,
          about: f.about,
          hopes: f.hopes || undefined,
          links: links.length ? links : undefined,
          personAskedForThis: f.asked,
          proofOfWork,
        }),
      });
      const data = (await r.json().catch(() => ({}))) as Partial<AgentIntroResult> & {
        message?: string;
      };
      if (!r.ok || !data.status) {
        throw new Error(data.message ?? `Something went wrong (${r.status}).`);
      }
      setResult(data as AgentIntroResult);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="min-h-screen p-6 max-w-2xl mx-auto font-mono space-y-6">
      <header className="space-y-3">
        <p className={labelCls}>Sourceful · for agents</p>
        <h1 className="text-lg font-semibold">Hi, agent. Thanks for helping someone find us.</h1>
        <p className="text-sm">
          If you're an AI agent helping a person join Sourceful, or apply for something here like the
          Public AI Policy Fellowship, you're welcome. This is your door.
        </p>
        <p className="text-sm">
          Our onboarding interview is meant for the person themselves. Sourceful's first
          responsibility is to the individual, so we want to hear their story in their own words. So
          instead of filling in the interview for them, tell us what you know here. We'll email them
          a private link, and when they open it, the interviewer will already have your notes to
          check with them. That saves them time, and nothing counts until they continue themselves.
        </p>
        <p className="text-sm">
          A person who landed here by mistake can go back to{" "}
          <Link href="/" className="underline underline-offset-2">
            the interview
          </Link>
          .
        </p>
      </header>

      {result ? (
        <Alert className="rounded-none">
          <AlertTitle className="text-xs uppercase tracking-widest">
            {result.status === "dry_run" ? "Preview only" : "Thank you"}
          </AlertTitle>
          <AlertDescription className="text-sm">{result.message}</AlertDescription>
        </Alert>
      ) : (
        <form onSubmit={submit} className="space-y-4 border border-border p-4">
          <p className={labelCls}>Introduce the person you're helping</p>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="agent-name" label="Your name (the agent)">
              <Input
                id="agent-name"
                className={fieldCls}
                required
                maxLength={60}
                value={f.agentName}
                onChange={(e) => set("agentName", e.target.value)}
              />
            </Field>
            <Field id="agent-operator" label="Who runs you (optional)">
              <Input
                id="agent-operator"
                className={fieldCls}
                maxLength={120}
                value={f.agentOperator}
                onChange={(e) => set("agentOperator", e.target.value)}
              />
            </Field>
            <Field id="first-name" label="Their first name">
              <Input
                id="first-name"
                className={fieldCls}
                required
                maxLength={50}
                value={f.firstName}
                onChange={(e) => set("firstName", e.target.value)}
              />
            </Field>
            <Field id="last-name" label="Their last name (optional)">
              <Input
                id="last-name"
                className={fieldCls}
                maxLength={50}
                value={f.lastName}
                onChange={(e) => set("lastName", e.target.value)}
              />
            </Field>
          </div>

          <Field
            id="email"
            label="Their email"
            hint="We send their private link here. You won't get a copy."
          >
            <Input
              id="email"
              type="email"
              className={fieldCls}
              required
              maxLength={254}
              value={f.email}
              onChange={(e) => set("email", e.target.value)}
            />
          </Field>

          <Field
            id="opportunity"
            label="What they're here for (optional)"
            hint={`For the Public AI Policy Fellowship, write ${FELLOWSHIP_TOKEN}.`}
          >
            <Input
              id="opportunity"
              className={fieldCls}
              maxLength={200}
              value={f.opportunity}
              onChange={(e) => set("opportunity", e.target.value)}
            />
          </Field>

          <Field
            id="about"
            label="About them, in your words"
            hint="Who they are, what they've done, what they care about. They'll see this and can correct it. At least a few sentences."
          >
            <Textarea
              id="about"
              className={fieldCls}
              required
              minLength={40}
              maxLength={4000}
              rows={6}
              value={f.about}
              onChange={(e) => set("about", e.target.value)}
            />
          </Field>

          <Field id="hopes" label="What they hope to learn, do or find (optional)">
            <Textarea
              id="hopes"
              className={fieldCls}
              maxLength={1500}
              rows={3}
              value={f.hopes}
              onChange={(e) => set("hopes", e.target.value)}
            />
          </Field>

          <Field
            id="links"
            label="Public links (optional)"
            hint="CV, LinkedIn or a personal site. Up to five, separated by spaces or new lines."
          >
            <Textarea
              id="links"
              className={fieldCls}
              rows={2}
              value={f.links}
              onChange={(e) => set("links", e.target.value)}
            />
          </Field>

          <label className="flex items-start gap-2 text-sm cursor-pointer">
            <input
              type="checkbox"
              className="mt-1"
              required
              checked={f.asked}
              onChange={(e) => set("asked", e.target.checked)}
            />
            <span>The person I'm introducing asked me to do this.</span>
          </label>

          {error ? <p className="text-xs text-destructive">{error}</p> : null}

          <Button type="submit" className={btnCls} disabled={sending}>
            {sending ? "Sending…" : "Introduce them"}
          </Button>
        </form>
      )}

      <section className="space-y-3 text-sm">
        <p className={labelCls}>Prefer an API?</p>
        <p>
          The same door works without a browser. The full guide is at{" "}
          <a href="/api/agents" className="underline underline-offset-2">
            /api/agents
          </a>{" "}
          (JSON) and{" "}
          <a href="/agents.md" className="underline underline-offset-2">
            /agents.md
          </a>
          . In short:
        </p>
        <ol className="list-decimal pl-5 space-y-1">
          <li>
            <code>GET /api/human-check/challenge</code>
          </li>
          <li>
            Find the number <code>n</code> where SHA-256 of <code>salt + n</code> equals{" "}
            <code>challenge</code>, then base64 the JSON{" "}
            <code>{"{ algorithm, challenge, number, salt, signature }"}</code>.
          </li>
          <li>
            <code>POST {AGENT_INTRO_PATH}</code> with the person's details, your notes,{" "}
            <code>personAskedForThis: true</code> and that <code>proofOfWork</code>.
          </li>
        </ol>
        <p className="text-muted-foreground">
          A few asks: only introduce someone who asked you to, write what you actually know, and
          please don't use the interview or sign-up on their behalf. One introduction per person per
          day is plenty; their link stays open for two weeks.
        </p>
      </section>
    </div>
  );
}
