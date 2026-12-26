/** Email replies to a task, as the mail services deliver them. Needs a migrated, throwaway Postgres on this machine. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { format } from "node:util";
import { eq, inArray, like, sql } from "drizzle-orm";
import { Webhook } from "svix";

const host = new URL(process.env.POSTGRES_URL ?? "postgres://unset").hostname;
assert.ok(["localhost", "127.0.0.1"].includes(host), "Run this against a local database only.");

const run = randomBytes(4).toString("hex");
const unique = () => randomBytes(6).toString("hex");
const address = (name: string) => `replies-${name}-${run}@example.org`;
const secret = `whsec_${randomBytes(24).toString("base64")}`;

Object.assign(process.env, {
  HUMAN_CHECK: "off",
  VERCEL: "0",
  SESSION_SECRET: randomBytes(32).toString("hex"),
  TASK_EMAIL_ROUTE_SECRET: randomBytes(32).toString("hex"),
  AGENTMAIL_WEBHOOK_SIGNING_SECRET: secret,
  RESEND_WEBHOOK_SIGNING_SECRET: secret,
  // Not a real key. Every request to a mail service is answered below.
  RESEND_API_KEY: "re_test",
});
delete process.env.AGENTMAIL_API_KEY;
delete process.env.ONBOARDING_EMAIL_INBOX;

const { createApp } = await import("./app");
const { getDb } = await import("./db");
const { visibleTaskHistory } = await import("./task-organization");
const { encodeTaskEmailRouteToken } = await import("./task-email-route-token");
const {
  communicationEvents, emailEvents, networkTasks, organizationAgents, organizationMembers, organizations, users,
} = await import("@shared/schema");

const db = getDb()!;
const ids: Record<string, string> = {};
const orgIds: string[] = [];
const servers: Server[] = [];
const dispatched: { organizationId: string; payload: Record<string, unknown> }[] = [];
const received = new Map<string, object>();
const logged: string[] = [];
const realFetch = globalThis.fetch;
const real = { log: console.log, info: console.info, warn: console.warn, error: console.error };
let base: string;
let agentUrl: string;

async function listen(s: Server) {
  servers.push(s);
  s.listen(0, "127.0.0.1");
  await once(s, "listening");
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
}

before(async () => {
  for (const name of ["log", "info", "warn", "error"] as const) {
    console[name] = (...args: unknown[]) => void logged.push(format(...args));
  }
  // Nothing here reaches a mail service: only "fetch this received message" gets an answer.
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "127.0.0.1") return realFetch(input, init);
    const message = received.get(url.pathname.split("/").pop()!);
    assert.ok(url.pathname.startsWith("/emails/receiving/") && message, `unexpected request to ${url.hostname}`);
    return Response.json(message);
  };
  const rows = await db.insert(users).values(["owner", "volunteer"].map((name) => ({
    email: address(name), passwordHash: "unused", firstName: name === "owner" ? "Ola" : "Maya", lastName: run,
  }))).returning({ id: users.id, email: users.email });
  for (const r of rows) ids[r.email === address("owner") ? "owner" : "volunteer"] = r.id;
  agentUrl = await listen(createServer(async (req, res) => {
    let text = "";
    for await (const chunk of req) text += chunk;
    dispatched.push(JSON.parse(text));
    res.end("{}");
  }));
  base = await listen(createServer(await createApp()));
});

after(async () => {
  Object.assign(console, real);
  globalThis.fetch = realFetch;
  for (const s of servers) {
    s.close();
    s.closeAllConnections();
  }
  try {
    await db.delete(emailEvents).where(like(emailEvents.recipient, `%${run}@%`));
    if (orgIds.length) {
      await db.delete(networkTasks).where(inArray(networkTasks.organizationId, orgIds));
      await db.delete(organizations).where(inArray(organizations.id, orgIds));
    }
    await db.delete(users).where(inArray(users.id, Object.values(ids)));
  } finally {
    await (db.$client as unknown as { end(): Promise<void> }).end();
  }
});

/** A task whose handoff went to `to`, in an organization whose agent takes email. */
async function newTask(to: string | null = address("volunteer"), assignee: string | null = ids.volunteer!) {
  const orgId = `replies-${run}-${unique()}`;
  const id = `T-${unique()}`;
  orgIds.push(orgId);
  await db.insert(organizations).values({ id: orgId, name: orgId });
  await db.insert(organizationAgents).values({
    organizationId: orgId, runtimeKind: "test", baseUrl: agentUrl, capabilityManifest: ["email"],
    status: "active", signingSecret: unique(),
  });
  await db.insert(networkTasks).values({
    id, organizationId: orgId, ownerUserId: ids.owner!, assigneeUserId: assignee, title: "Task", description: "Task",
    status: "open", history: to ? [{ kind: "handoff_email_sent", to }] : [],
  });
  const token = encodeTaskEmailRouteToken({ taskId: id, ownerUserId: ids.owner!, exp: Date.now() + 60_000 });
  return { id, orgId, replyTo: `reply-${token}@example.org` };
}

type Task = Awaited<ReturnType<typeof newTask>>;
type Mail = {
  from: string; text?: string; html?: string; subject?: string; id?: string; type?: string;
  authentication?: object | null;
  /** Resend only: the message's own headers, when they say something else than `from`. */
  headers?: object | null;
};

async function post(service: string, event: object) {
  const payload = JSON.stringify(event);
  const id = `msg_${unique()}`;
  const at = new Date();
  const r = await fetch(`${base}/api/webhooks/${service}/inbound`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json", "svix-id": id, "svix-timestamp": String(Math.floor(at.getTime() / 1000)),
      "svix-signature": new Webhook(secret).sign(id, at, payload),
    },
    body: payload,
  });
  const body = await r.text();
  assert.equal(r.status, 200, body);
}

const send = {
  async agentmail(task: Task, mail: Mail) {
    const now = new Date().toISOString();
    const id = mail.id ?? `<${unique()}@mail.example.org>`;
    const common = { inbox_id: "inbox", thread_id: "thread", labels: ["received"], timestamp: now, size: 1, updated_at: now, created_at: now };
    await post("agentmail", {
      type: "event", event_type: mail.type ?? "message.received", event_id: unique(),
      message: {
        ...common, message_id: id, from: mail.from, to: [task.replyTo], subject: mail.subject ?? "Re: Task",
        ...(mail.html ? { html: mail.html } : { text: mail.text ?? "On my way" }),
        ...(mail.authentication === null ? {} : {
          authentication_results: mail.authentication ?? { spf: "pass", spf_domain: "example.org" },
        }),
      },
      thread: { ...common, senders: [mail.from], recipients: [task.replyTo], last_message_id: id, message_count: 1 },
    });
  },
  async resend(task: Task, mail: Mail) {
    const id = mail.id ?? unique();
    received.set(id, {
      object: "email", id, to: [task.replyTo], from: mail.from, created_at: new Date().toISOString(),
      subject: mail.subject ?? "Re: Task", html: mail.html ?? null, text: mail.html ? null : mail.text ?? "On my way",
      headers: mail.headers === undefined ? { from: mail.from } : mail.headers, message_id: `<${id}@mail.example.org>`, attachments: [],
      authentication: mail.authentication === undefined ? { spf: "pass", dkim: "pass", dmarc: "pass" } : mail.authentication,
    });
    await post("resend", { type: "email.received", data: { email_id: id } });
  },
};

const settle = () => new Promise((r) => setTimeout(r, 150));

/** Everything a reply leaves behind. */
async function kept(task: Task) {
  await settle();
  const [row] = await db.select().from(networkTasks).where(eq(networkTasks.id, task.id));
  return {
    history: row!.history.filter((h) => h.kind !== "handoff_email_sent"),
    refs: row!.externalRefs,
    log: await db.select().from(communicationEvents).where(eq(communicationEvents.taskId, task.id)),
    agent: dispatched.filter((d) => d.organizationId === task.orgId),
    aside: await db.select().from(emailEvents).where(sql`${emailEvents.payload}->>'taskId' = ${task.id}`),
  };
}

/** The words are kept for us, and the task only says that a reply came. */
async function assertSetAside(task: Task, from: string, text: string) {
  const { history, refs, log, agent, aside } = await kept(task);
  assert.deepEqual(history.map(({ at: _at, provider: _provider, ...h }) => h), [{ kind: "email_reply_unconfirmed" }], from);
  assert.deepEqual([refs, log, agent], [[], [], []], from);
  assert.deepEqual(aside.map((e) => [e.emailType, e.recipient, e.payload!.body]), [["task_reply_unconfirmed", from, text]]);
}

for (const service of ["agentmail", "resend"] as const) {
  test(`${service}: a reply from the person we wrote to is filed under the name we hold`, async () => {
    const task = await newTask();
    const from = `Someone Else <${address("volunteer").toUpperCase()}>`;
    const id = service === "resend" ? unique() : `<${unique()}@mail.example.org>`;
    await send[service](task, { from, id });
    await send[service](task, { from, id });
    const { history, log, agent, aside } = await kept(task);
    assert.deepEqual(history.map((h) => [h.kind, h.name]), [["email_reply_received", `Maya ${run}`]]);
    assert.deepEqual(log.map((e) => [e.actorExternalHandle, e.body]), [[`Maya ${run}`, "On my way"]]);
    assert.deepEqual(agent.map((d) => [d.payload.from, d.payload.bodySnippet]), [[`Maya ${run}`, "On my way"]]);
    assert.deepEqual(aside, []);
    const all = JSON.stringify([history, log, agent]).toLowerCase();
    for (const hidden of [address("volunteer"), "someone else"]) assert.ok(!all.includes(hidden));
  });

  test(`${service}: a reply from another address is set aside, once`, async () => {
    const task = await newTask();
    const from = `Maya ${run} <${address("elsewhere")}>`;
    const id = service === "resend" ? unique() : `<${unique()}@mail.example.org>`;
    await Promise.all([1, 2].map(() => send[service](task, { from, id, text: "From my other address" })));
    await assertSetAside(task, from, "From my other address");
    const [row] = await db.select().from(networkTasks).where(eq(networkTasks.id, task.id));
    const shown = JSON.stringify(visibleTaskHistory(row!.history));
    for (const hidden of ["elsewhere", "Maya", "other address"]) assert.ok(!shown.includes(hidden));
  });
}

test("a reply to a task without an organization is kept with our emails, and the owner hears that it came", async () => {
  const task = await newTask();
  await db.insert(organizationMembers).values({ organizationId: task.orgId, userId: ids.owner! });
  await db.update(networkTasks).set({ organizationId: null }).where(eq(networkTasks.id, task.id));
  try {
    await send.resend(task, { from: address("volunteer") });
    const { history, log, agent, aside } = await kept(task);
    assert.deepEqual([log, agent], [[], []]);
    // The owner still hears that it came, and the words are kept.
    assert.deepEqual(history.map((h) => [h.kind, h.name]), [["email_reply_received", `Maya ${run}`]]);
    assert.deepEqual(aside.map((e) => [e.emailType, e.payload!.body]), [["task_reply", "On my way"]]);
  } finally {
    await db.delete(networkTasks).where(eq(networkTasks.id, task.id));
  }
});

test("a reply with a long message ID keeps its words", async () => {
  const task = await newTask();
  await send.agentmail(task, { from: address("volunteer"), id: `<${"a".repeat(80)}${unique()}@mail.example.org>` });
  assert.deepEqual((await kept(task)).log.map((e) => e.body), ["On my way"]);
});

test("a From line that names more than one address is set aside", async () => {
  const [volunteer, other] = [address("volunteer"), address("elsewhere")];
  for (const from of [
    `"${volunteer}" <${other}>`, `"Maya <${volunteer}>" <${other}>`, `${volunteer}, ${other}`,
    `Maya <${volunteer}> <${other}>`, `${volunteer} "x y"@${run}@example.net`, `Maya ${run}@`,
  ]) {
    const task = await newTask();
    await send.agentmail(task, { from });
    await assertSetAside(task, from, "On my way");
  }
});

test("mail the service flags is left alone", async () => {
  for (const type of ["spam", "blocked", "unauthenticated"]) {
    for (const from of [address("volunteer"), address("elsewhere")]) {
      const task = await newTask();
      await send.agentmail(task, { from, type: `message.received.${type}` });
      assert.deepEqual(await kept(task), { history: [], refs: [], log: [], agent: [], aside: [] }, type);
    }
  }
});

test("a reply counts as theirs only when the mail service confirms their domain sent it", async () => {
  const from = address("volunteer");
  const cases: ["agentmail" | "resend", object | null, boolean][] = [
    ["agentmail", null, false],
    ["agentmail", {}, false],
    ["agentmail", { spf: "fail", dkim: "none", dmarc: "softfail" }, false],
    ["agentmail", { dkim: "pass", dkim_domain: "example.net" }, false],
    ["agentmail", { dkim: "pass", dkim_domain: "notexample.org" }, false],
    ["agentmail", { dkim: "pass" }, false],
    ["agentmail", { dkim: "pass", dkim_domain: "Mail.Example.org" }, true],
    ["agentmail", { dmarc: "pass", dmarc_domain: "example.org" }, true],
    ["resend", null, false],
    ["resend", { spf: "pass", dkim: "gray", dmarc: "gray" }, false],
    ["resend", { spf: "fail", dkim: "pass", dmarc: "gray" }, true],
    ["resend", { spf: "pass", dkim: "gray", dmarc: "pass" }, true],
  ];
  for (const [service, authentication, confirmed] of cases) {
    const task = await newTask();
    await send[service](task, { from, authentication });
    if (!confirmed) await assertSetAside(task, from, "On my way");
    else assert.deepEqual((await kept(task)).history.map((h) => h.kind), ["email_reply_received"]);
  }
});

test("without an account we know is theirs, a reply is filed without a name", async () => {
  const task = await newTask(address("contact"), null);
  await send.agentmail(task, { from: `Chosen Name <${address("contact")}>` });
  const { history, log, agent } = await kept(task);
  assert.deepEqual(history.map((h) => [h.kind, h.name]), [["email_reply_received", undefined]]);
  assert.deepEqual([log[0]!.actorExternalHandle, agent[0]!.payload.from], [null, null]);
  assert.ok(!JSON.stringify([history, log, agent]).includes("Chosen Name"));
});

test("a task that was never handed over by email sets every reply aside", async () => {
  const task = await newTask(null);
  await send.agentmail(task, { from: address("volunteer") });
  await assertSetAside(task, address("volunteer"), "On my way");
});

test("resend: the From line in the message names the same one address", async () => {
  const [from, other] = [address("volunteer"), address("elsewhere")];
  const cases: [object | null, boolean][] = [
    [{ from: `Maya <${from}>` }, true],
    [{ From: `"${from}" <${from.toUpperCase()}>` }, true],
    [{ from: `Maya <${other}>` }, false],
    [{ from: `Maya <${from}>, Ola <${other}>` }, false],
    [{ from: `Maya <${from}>`, From: `Ola <${other}>` }, false],
    [{ from: [`Maya <${from}>`, `Ola <${other}>`] }, false],
    [{ from: "Maya" }, false],
    [{ from: `Maya <${from}>`.padStart(2001) }, false],
    [{}, false],
    [null, false],
  ];
  for (const [headers, same] of cases) {
    const task = await newTask();
    await send.resend(task, { from, headers });
    if (!same) await assertSetAside(task, from, "On my way");
    else assert.deepEqual((await kept(task)).history.map((h) => h.kind), ["email_reply_received"]);
  }
});

test("a very long From line is set aside without delay", async () => {
  const from = address("elsewhere");
  for (const line of ["a".repeat(1_000_000), "a@".repeat(500_000)]) {
    const task = await newTask();
    const start = Date.now();
    await send.resend(task, { from, headers: { from: line } });
    assert.ok(Date.now() - start < 2000);
    await assertSetAside(task, from, "On my way");
  }
});

for (const service of ["agentmail", "resend"] as const) {
  test(`${service}: a reply is saved in characters the database can hold`, async () => {
    const mail = { text: "On\0 my way \ud83d", subject: "Re:\0 Task \ud83d" };
    const theirs = await newTask();
    await send[service](theirs, { ...mail, from: address("volunteer") });
    const { history, log, agent } = await kept(theirs);
    assert.deepEqual(history.map((h) => [h.kind, h.subject]), [["email_reply_received", "Re: Task \ufffd"]]);
    assert.deepEqual(log.map((e) => [e.body, e.payload.subject]), [["On my way \ufffd", "Re: Task \ufffd"]]);
    assert.deepEqual(agent.map((d) => d.payload.bodySnippet), ["On my way \ufffd"]);

    const other = await newTask();
    await send[service](other, { ...mail, from: `May\0a <${address("elsewhere")}>` });
    await assertSetAside(other, `Maya <${address("elsewhere")}>`, "On my way \ufffd");
    assert.equal((await kept(other)).aside[0]!.subject, "Re: Task \ufffd");

    // An address with one in it isn't the address we wrote to.
    const near = await newTask();
    await send[service](near, { from: address("volunteer").replace("@", "\0@") });
    await assertSetAside(near, address("volunteer"), "On my way");
  });

  test(`${service}: a quoted reply address or offer link is left out of what we keep`, async () => {
    const offer = randomBytes(32).toString("hex");
    const other = (await newTask()).replyTo;
    for (const from of [address("volunteer"), address("elsewhere")]) {
      const quotes = (to: string): Partial<Mail>[] => {
        const wrap = (by: string) => to.replace(/.{30}/g, `$&${by}`);
        return [
          ...[to, wrap("\n"), wrap("\r\n> > "), wrap("\u200b"), wrap("\u00ad"), wrap("\0"), wrap("=\r\n")]
            .map((t) => ({ text: `Yes!\nOn Friday <${t}> wrote:\n> Hello` })),
          { text: "x".repeat(100_000 - 150) + to },
          { html: `<p>Yes!</p>On Friday &lt;<a href="mailto:${to}">${wrap("<wbr>")}</a>&gt; wrote:<br>Hello` },
          { subject: `Re: ${to}` },
          { html: `<p>Yes!</p>On Friday &lt;${wrap("<br>&gt; ")}&gt; wrote:<br>Hello` },
        ];
      };
      const mails = [
        ...quotes(other),
        { text: `Yes! https://example.org/match/offer/${offer}?action=accept Hello` },
        { text: `Yes! https://example.org/match/offer/${offer.slice(0, 40)}\n> ${offer.slice(40)} Hello` },
      ];
      const task = await newTask();
      for (const mail of [...mails, ...quotes(task.replyTo)]) await send[service](task, { ...mail, from });
      const { history, log, agent, aside } = await kept(task);
      assert.equal(history.length, mails.length + 11);
      const saved = [...log.map((e) => e.body), ...aside.map((e) => String(e.payload!.body))];
      assert.equal(saved.length, history.length);
      for (const text of saved.filter((t) => t.startsWith("Yes!"))) assert.match(text, /^Yes![^]*Hello$/);
      const all = JSON.stringify([history, log, agent, aside]).replace(/\\u....|\\[rn]|[^\w-]/g, "");
      for (const reply of [task.replyTo, other]) {
        // The last part is the signature, and an address doesn't work without all of it.
        const signature = reply.split("@")[0]!.split(".")[1]!;
        assert.ok(!all.includes(signature.slice(0, 20)) && !all.includes(signature.slice(-20)));
      }
      assert.ok(!all.includes(offer.slice(0, 20)) && !all.includes(offer.slice(-20)));
    }

    const named = await newTask();
    await send[service](named, { from: `"${named.replyTo}" <${address("elsewhere")}>` });
    await assertSetAside(named, `"[reply address]" <${address("elsewhere")}>`, "On my way");
  });
}

test("nobody's address or words reach the server log", () => {
  const all = logged.join("\n");
  for (const hidden of [run + "@", "On my way", "other address"]) assert.ok(!all.includes(hidden), hidden);
});
