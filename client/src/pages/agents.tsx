import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  checkIntroduction,
  emptyIntro,
  IntroNotSent,
  sendIntroduction,
  type IntroField,
  type IntroForm,
} from "@/lib/agent-intro-form";
import { AGENT_INTRO_PATH, type AgentIntroResult } from "@shared/agent-intro";
import { FELLOWSHIP_INVITE } from "@shared/fellowship-pilot";

const labelCls = "text-[10px] uppercase tracking-widest text-muted-foreground";
const btnCls = "rounded-none uppercase tracking-wider text-xs";
const fieldCls = "rounded-none text-sm";

const FELLOWSHIP_TOKEN = FELLOWSHIP_INVITE.token;

const LABELS: Record<IntroField, string> = {
  agentName: "Your name (the agent)",
  agentOperator: "Who runs you",
  firstName: "Their first name",
  lastName: "Their last name",
  email: "Their email",
  opportunity: "What they're here for",
  about: "About them, in your words",
  hopes: "What they hope to learn, do or find",
  links: "Public links",
  asked: "That they asked you to do this",
};

function Problem({ id, children }: { id: string; children?: string }) {
  return children ? (
    <p id={id} className="text-xs break-words text-destructive">
      {children}
    </p>
  ) : null;
}

function Field({
  id,
  label,
  optional,
  hint,
  problem,
  children,
}: {
  id: string;
  label: string;
  optional?: boolean;
  hint?: string;
  problem?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1">
      <label htmlFor={id} className={labelCls}>
        {label}
        {optional ? " (optional)" : null}
      </label>
      {children}
      <Problem id={`${id}-problem`}>{problem}</Problem>
      {hint ? (
        <p id={`${id}-hint`} className="text-[11px] text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export default function Agents() {
  const [f, setF] = useState<IntroForm>(emptyIntro);
  const [sending, setSending] = useState(false);
  const [notSent, setNotSent] = useState<IntroNotSent | null>(null);
  const [result, setResult] = useState<AgentIntroResult | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const thanksRef = useRef<HTMLDivElement>(null);
  /** Where the keyboard was when they sent it. */
  const sentFrom = useRef<Element | null>(null);

  const set = <K extends IntroField>(k: K, v: IntroForm[K]) =>
    setF((prev) => ({ ...prev, [k]: v }));

  useEffect(() => {
    if (result) thanksRef.current?.focus();
  }, [result]);

  useEffect(() => {
    if (!notSent) return;
    const now = document.activeElement;
    const nowhere = !now || now === document.body;
    // If they went on to another field while we were sending, we leave them there.
    if (!nowhere && now !== sentFrom.current) return;
    const wrong = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (wrong) wrong.focus();
    else if (nowhere) buttonRef.current?.focus();
  }, [notSent]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    sentFrom.current = document.activeElement;
    const problem = checkIntroduction(f);
    setNotSent(problem);
    if (problem) return;
    setSending(true);
    try {
      setResult(await sendIntroduction(f));
    } catch (err) {
      setNotSent(err instanceof IntroNotSent ? err : new IntroNotSent((err as Error).message));
    } finally {
      setSending(false);
    }
  };

  const problems = notSent?.fields ?? {};
  const toCheck = (Object.keys(LABELS) as IntroField[]).filter((k) => problems[k]).map((k) => LABELS[k]);
  /** Ties an input to its hint and to what needs fixing, for people who hear the page. */
  const described = (id: string, field: IntroField, hint = false) => ({
    id,
    "aria-invalid": problems[field] ? true : undefined,
    "aria-describedby":
      [problems[field] && `${id}-problem`, hint && `${id}-hint`].filter(Boolean).join(" ") || undefined,
  });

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
        <Alert ref={thanksRef} role="status" tabIndex={-1} className="rounded-none">
          <AlertTitle className="text-xs uppercase tracking-widest">
            {result.status === "dry_run" ? "Preview only" : "Thank you"}
          </AlertTitle>
          <AlertDescription className="text-sm">{result.message}</AlertDescription>
        </Alert>
      ) : (
        <form ref={formRef} onSubmit={submit} noValidate className="space-y-4 border border-border p-4">
          <p className={labelCls}>Introduce the person you're helping</p>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="agent-name" label={LABELS.agentName} problem={problems.agentName}>
              <Input
                {...described("agent-name", "agentName")}
                className={fieldCls}
                required
                value={f.agentName}
                onChange={(e) => set("agentName", e.target.value)}
              />
            </Field>
            <Field id="agent-operator" label={LABELS.agentOperator} optional problem={problems.agentOperator}>
              <Input
                {...described("agent-operator", "agentOperator")}
                className={fieldCls}
                value={f.agentOperator}
                onChange={(e) => set("agentOperator", e.target.value)}
              />
            </Field>
            <Field id="first-name" label={LABELS.firstName} problem={problems.firstName}>
              <Input
                {...described("first-name", "firstName")}
                className={fieldCls}
                required
                value={f.firstName}
                onChange={(e) => set("firstName", e.target.value)}
              />
            </Field>
            <Field id="last-name" label={LABELS.lastName} optional problem={problems.lastName}>
              <Input
                {...described("last-name", "lastName")}
                className={fieldCls}
                value={f.lastName}
                onChange={(e) => set("lastName", e.target.value)}
              />
            </Field>
          </div>

          <Field
            id="email"
            label={LABELS.email}
            hint="We send their private link here. You won't get a copy."
            problem={problems.email}
          >
            <Input
              {...described("email", "email", true)}
              type="email"
              className={fieldCls}
              required
              value={f.email}
              onChange={(e) => set("email", e.target.value)}
            />
          </Field>

          <Field
            id="opportunity"
            label={LABELS.opportunity}
            optional
            hint={`For the Public AI Policy Fellowship, write ${FELLOWSHIP_TOKEN}.`}
            problem={problems.opportunity}
          >
            <Input
              {...described("opportunity", "opportunity", true)}
              className={fieldCls}
              value={f.opportunity}
              onChange={(e) => set("opportunity", e.target.value)}
            />
          </Field>

          <Field
            id="about"
            label={LABELS.about}
            hint="Who they are, what they've done, what they care about. They'll see this and can correct it. At least a few sentences."
            problem={problems.about}
          >
            <Textarea
              {...described("about", "about", true)}
              className={fieldCls}
              required
              rows={6}
              value={f.about}
              onChange={(e) => set("about", e.target.value)}
            />
          </Field>

          <Field id="hopes" label={LABELS.hopes} optional problem={problems.hopes}>
            <Textarea
              {...described("hopes", "hopes")}
              className={fieldCls}
              rows={3}
              value={f.hopes}
              onChange={(e) => set("hopes", e.target.value)}
            />
          </Field>

          <Field
            id="links"
            label={LABELS.links}
            optional
            hint="CV, LinkedIn or a personal site. Up to five, separated by spaces or new lines."
            problem={problems.links}
          >
            <Textarea
              {...described("links", "links", true)}
              className={fieldCls}
              rows={2}
              value={f.links}
              onChange={(e) => set("links", e.target.value)}
            />
          </Field>

          <div className="space-y-1">
            <label className="flex items-start gap-2 text-sm cursor-pointer">
              <input
                {...described("asked", "asked")}
                type="checkbox"
                className="mt-1"
                required
                checked={f.asked}
                onChange={(e) => set("asked", e.target.checked)}
              />
              <span>The person I'm introducing asked me to do this.</span>
            </label>
            <Problem id="asked-problem">{problems.asked}</Problem>
          </div>

          {notSent ? (
            <p role="alert" className="text-xs break-words text-destructive">
              {[notSent.message, toCheck.join("; ")].filter(Boolean).join(" ")}
            </p>
          ) : null}

          <Button ref={buttonRef} type="submit" className={btnCls} disabled={sending}>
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
          day is plenty; their link stays open for two weeks. If something needs
          fixing, the answer says which field and what to do.
        </p>
      </section>
    </div>
  );
}
