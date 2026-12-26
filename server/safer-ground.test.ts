/** Invites, offers, links, emails and logs each do what they say. Needs a migrated, throwaway Postgres on this machine. */
import assert from "node:assert/strict";
import type { LookupAddress } from "node:dns";
import http, { type RequestListener, type Server } from "node:http";
import net, { type AddressInfo } from "node:net";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { gzipSync } from "node:zlib";
import { eq, inArray, like } from "drizzle-orm";
import pg from "pg";
import { csvCell } from "../client/src/lib/csv";

const database = new URL(process.env.POSTGRES_URL ?? "postgres://unset");
const local = ["localhost", "127.0.0.1"];
assert.ok(local.includes(database.hostname), "Run this against a local database only.");

const run = randomBytes(4).toString("hex");
const address = (name: string) => `${name}-${run}@example.org`;
const password = randomBytes(12).toString("hex");
const orgs = { mine: `mine-${run}`, theirs: `theirs-${run}` };
const typedName = `<b>Ada & "Co"</b>`;

for (const name of ["AGENTMAIL_API_KEY", "AGENTMAIL_INBOX_ID", "ONBOARDING_EMAIL_INBOX"]) delete process.env[name];
Object.assign(process.env, {
  HUMAN_CHECK: "off",
  SESSION_SECRET: randomBytes(32).toString("hex"),
  FELLOWSHIP_REVIEWER_EMAILS: address("admin"),
  EMAIL_PROVIDER: "resend",
  RESEND_API_KEY: "re_not_a_key",
  TASK_EMAIL_ROUTE_SECRET: randomBytes(32).toString("hex"),
});

// Nothing leaves this machine: emails are kept here, and any other connection is stopped and noted.
const outbound: string[] = [];
const realConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host = (typeof first === "object" ? first.host : args[1]) ?? "localhost";
  // Names given to the page reader are looked up here, never by a real name server.
  if (local.includes(host) || host.endsWith(".test")) return Reflect.apply(realConnect, this, args);
  outbound.push(host);
  process.nextTick(() => this.destroy(new Error("Tests stay on this machine")));
  return this;
} as typeof realConnect;
const emails: { to: string; subject: string; html: string }[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  if (!String(input).startsWith("https://api.resend.com/")) return realFetch(input, init);
  emails.push(JSON.parse(String(init!.body)));
  return Response.json({ id: `email-${emails.length}-${run}` });
};

const { createApp } = await import("./app");
const { getDb } = await import("./db");
const { hashPassword } = await import("./auth");
const { sendAppEmail } = await import("./email/send-app-email");
const { signNetworkBody } = await import("./network-agent/hmac");
const { isPublicAddress, readPublicPage } = await import("./public-page");
const { extractTitle, stripTagsAndCollapse } = await import("./onboarding-link-profile");
const {
  emailEvents, matchmakingProposals, matchmakingRuns, networkTasks, onboardingInvites, organizationAgents,
  organizationMembers,  organizations, users,
} = await import("@shared/schema");

const db = getDb()!;
const pool = db.$client as unknown as {
  query: (sql: string) => Promise<{ rows: { pid: number }[] }>;
  idleCount: number;
  end: () => Promise<void>;
};
const servers: Server[] = [];
const ids: Record<string, string> = {};
const cookies: Record<string, string> = {};
const logged: string[] = [];
const realLog = console.log;
const realError = console.error;
let site: string;

async function serve(listener: RequestListener): Promise<number> {
  const server = http.createServer(listener).listen(0, "127.0.0.1");
  servers.push(server);
  await new Promise((resolve) => server.once("listening", resolve));
  return (server.address() as AddressInfo).port;
}

async function call(method: string, path: string, who = "", body?: unknown) {
  const r = await realFetch(site + path, {
    method,
    headers: { "Content-Type": "application/json", cookie: cookies[who] ?? "" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, json: await r.json(), cookie: (r.headers.get("set-cookie") ?? "").split(";")[0]! };
}

async function until(done: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.ok(done(), "waited long enough");
}

before(async () => {
  console.log = (...args: unknown[]) => void logged.push(args.join(" "));
  console.error = (...args: unknown[]) =>
    void logged.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a, Object.getOwnPropertyNames(a)))).join(" "));
  const passwordHash = await hashPassword(password);
  const people = ["owner", "member", "admin", "first", "second"];
  const rows = await db.insert(users).values(people.map((name) => ({
    email: address(name), passwordHash, firstName: name === "member" ? typedName : name, lastName: run,
    role: name === "admin" ? "admin" : "member",
  }))).returning({ id: users.id, email: users.email });
  for (const name of people) ids[name] = rows.find((r) => r.email === address(name))!.id;
  await db.insert(organizations).values(Object.values(orgs).map((id) => ({ id, name: `${id} & <i>friends</i>` })));
  await db.insert(organizationMembers).values([
    { organizationId: orgs.mine, userId: ids.member! },
    { organizationId: orgs.mine, userId: ids.owner! },
  ]);
  site = `http://127.0.0.1:${await serve(await createApp())}`;
  for (const name of ["owner", "member", "admin"]) {
    const r = await call("POST", "/api/auth/login", "", { email: address(name), password });
    assert.equal(r.status, 200);
    cookies[name] = r.cookie;
  }
});

after(async () => {
  console.log = realLog;
  console.error = realError;
  globalThis.fetch = realFetch;
  for (const server of servers) {
    server.close();
    server.closeAllConnections();
  }
  await db.delete(emailEvents).where(like(emailEvents.recipient, `%-${run}@example.org`));
  await db.delete(onboardingInvites).where(inArray(onboardingInvites.creatorUserId, Object.values(ids)));
  await db.delete(organizations).where(inArray(organizations.id, Object.values(orgs)));
  await db.delete(users).where(inArray(users.id, Object.values(ids)));
  await pool.end();
  net.Socket.prototype.connect = realConnect;
  assert.deepEqual(outbound, [], "nothing left this machine");
});

test("the server carries on when the database closes a resting connection", async () => {
  const { rows } = await pool.query("select pg_backend_pid() as pid");
  await until(() => pool.idleCount > 0);
  const other = new pg.Client({ connectionString: process.env.POSTGRES_URL });
  await other.connect();
  // One at a time, so that no other test file's connections are touched.
  await other.query("select pg_terminate_backend($1)", [rows[0]!.pid]);
  await other.end();
  await until(() => logged.some((l) => l.startsWith("[db/")));
  assert.deepEqual(logged.filter((l) => l.startsWith("[db/")), ["[db/idle-connection] 57P01"]);
  assert.equal((await call("GET", "/api/tasks", "member")).status, 200);
});

test("people invite others into organizations they belong to", async () => {
  const invite = (who: string, organizationId?: string | null) =>
    call("POST", "/api/invites", who, { maxUses: 1, organizationId });
  const count = () => db.$count(onboardingInvites, inArray(onboardingInvites.creatorUserId, Object.values(ids)));

  const refused = await invite("member", orgs.theirs);
  assert.equal(refused.status, 403);
  assert.deepEqual(refused.json, { message: "You can invite people into organizations you belong to." });
  for (const who of ["member", "admin"]) {
    const unknown = await invite(who, `none-${run}`);
    assert.deepEqual([unknown.status, unknown.json], [403, refused.json], who);
  }
  assert.equal(await count(), 0);

  for (const [who, organizationId] of [
    ["member", orgs.mine], ["member", null], ["member", undefined], ["admin", orgs.theirs],
  ] as const) {
    const r = await invite(who, organizationId);
    assert.equal(r.status, 201);
    assert.equal(r.json.invite.organizationId, organizationId ?? null);
  }
  assert.equal(await count(), 4);
});

test("the dashboard says which organizations someone can invite into", async () => {
  for (const [who, expected] of [["member", [true, false]], ["admin", [true, true]]] as const) {
    const { json } = await call("GET", "/api/dashboard", who);
    const can = (id: string) => json.organizations.find((o: { id: string }) => o.id === id).canInvite;
    assert.deepEqual([can(orgs.mine), can(orgs.theirs)], expected, who);
  }
});

test("only addresses on the public internet count as public", () => {
  for (const address of [
    "0.0.0.0", "10.1.2.3", "100.64.0.1", "100.127.255.255", "127.0.0.1", "127.9.9.9", "169.254.1.1",
    "172.16.0.1", "172.31.255.255", "192.0.0.8", "192.0.2.1", "192.88.99.1", "192.168.1.1", "198.18.0.1",
    "198.19.255.255", "198.51.100.1", "203.0.113.1", "224.0.0.1", "240.0.0.1", "255.255.255.255",
    "::", "::1", "::ffff:127.0.0.1", "::ffff:8.8.8.8", "64:ff9b::a00:1", "100::1", "2001::1", "2001:db8::1",
    "2002:a00:1::", "3fff::1", "fc00::1", "fd00::1", "fe80::1", "fe80::1%eth0", "fec0::1", "ff02::1",
    "", "localhost", "example.org",
  ]) assert.equal(isPublicAddress(address), false, address);
  for (const address of [
    "1.1.1.1", "8.8.8.8", "100.63.255.255", "100.128.0.1", "172.15.0.1", "172.32.0.1", "192.0.1.1",
    "198.17.0.1", "198.20.0.1", "223.255.255.255", "2001:4860:4860::8888", "2606:4700::1111", "2a00:1450::1",
  ]) assert.equal(isPublicAddress(address), true, address);
});

test("a link that isn't valid gets a plain answer", async () => {
  let visits = 0;
  const port = await serve((_req, res) => { visits++; res.end("Not for everyone"); });
  for (const url of [
    `http://127.0.0.1:${port}/`, `http://localhost:${port}/`, `http://2130706433:${port}/`,
    `http://[::1]:${port}/`, `http://[::ffff:127.0.0.1]:${port}/`, `http://me:secret@127.0.0.1:${port}/`,
    "ftp://127.0.0.1/", "file:///etc/hostname",
  ]) {
    const r = await call("POST", "/api/onboarding/profile-from-link", "", { url });
    assert.deepEqual([r.status, r.json], [422, {
      message: "We couldn't open that link. Please check it, or just tell us about yourself in the chat.",
    }], url);
  }
  assert.equal(visits, 0);
});

/** A page reader with its own address book. This machine stands in for the public internet. */
function reader(port: number, timeoutMs = 5000) {
  const book: Record<string, string[]> = {
    "page.test": ["127.0.0.1"], "inside.test": ["10.0.0.1"], "both.test": ["127.0.0.1", "10.0.0.1"], "empty.test": [],
  };
  const lookups: string[] = [];
  const read = (path: string) => readPublicPage(path.replace(".test", `.test:${port}`), {
    timeoutMs,
    isAllowed: (a) => a === "127.0.0.1" || isPublicAddress(a),
    lookup: (name, _options, done) => {
      lookups.push(name);
      const found: LookupAddress[] | undefined = book[name]?.map((address) => ({ address, family: 4 }));
      if (found) done(null, found);
      else done(Object.assign(new Error(`Can't find ${name}`), { code: "ENOTFOUND" }), []);
    },
  });
  return { read, lookups };
}
const cannotOpen = { status: 422, message: /^We couldn't open that link/ };

test("a public page is read, through a few redirects and when it's compressed", async () => {
  const seen: string[] = [];
  const port = await serve((req, res) => {
    seen.push(`${req.headers.host} ${req.url}`);
    const hop = Number(/^\/hop\/(\d+)/.exec(req.url!)?.[1]);
    if (req.url === "/moved") res.writeHead(301, { Location: Buffer.from("/café").toString("latin1") }).end();
    else if (hop > 0) res.writeHead(302, { Location: `/hop/${hop - 1}` }).end();
    else if (req.url === "/zipped") res.writeHead(200, { "Content-Encoding": "gzip" }).end(gzipSync("Zipped, café"));
    else res.end("Hello, café");
  });
  const { read, lookups } = reader(port);
  assert.deepEqual(await read("http://page.test/cv?a=1"), {
    body: "Hello, café", finalUrl: `http://page.test:${port}/cv?a=1`,
  });
  assert.equal((await read("http://page.test/zipped")).body, "Zipped, café");
  assert.equal((await read("http://page.test/hop/5")).finalUrl, `http://page.test:${port}/hop/0`);
  assert.equal((await read("http://page.test/moved")).finalUrl, `http://page.test:${port}/caf%C3%A9`);
  assert.equal(seen[0], `page.test:${port} /cv?a=1`);
  assert.deepEqual([...new Set(lookups)], ["page.test"]);
  // Each request looks its name up once, so the address that's checked is the one that's used.
  assert.equal(lookups.length, seen.length);
  await assert.rejects(read("http://page.test/hop/6"), cannotOpen);
});

test("a name or redirect is followed only to public addresses", async () => {
  let to = "";
  const seen: string[] = [];
  const port = await serve((req, res) => {
    seen.push(req.url!);
    if (req.url === "/go") res.writeHead(307, { Location: to }).end();
    else res.end("Not for everyone");
  });
  const { read } = reader(port);
  for (const name of ["inside", "both", "empty", "unknown"]) {
    await assert.rejects(read(`http://${name}.test/`), cannotOpen, name);
  }
  assert.deepEqual(seen, []);
  for (to of [
    `http://inside.test:${port}/`, `http://both.test:${port}/`, `http://[::1]:${port}/`, `//10.0.0.1:${port}/`,
    "http://169.254.1.1/", "file:///etc/hostname", "http://", `http://me:secret@page.test:${port}/`,
  ]) await assert.rejects(read("http://page.test/go"), cannotOpen, to);
  assert.deepEqual([...new Set(seen)], ["/go"]);
  to = "/fine";
  assert.equal((await read("http://page.test/go")).body, "Not for everyone");
});

test("a site that hangs up or answers in a way we can't read gets a plain answer", async () => {
  const port = await serve((req, res) => {
    if (req.url === "/unreadable") res.writeHead(200, { "Content-Encoding": "br" }).end("not text");
    else res.end("Hello");
  });
  const raw = net.createServer((socket) => {
    socket.on("error", () => {});
    socket.once("data", () => socket.end("HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: x\r\n\r\n"));
  });
  await new Promise<void>((resolve) => raw.listen(0, "127.0.0.1", resolve));
  try {
    await assert.rejects(reader(port).read("http://page.test/unreadable"), cannotOpen);
    const other = (raw.address() as AddressInfo).port;
    await assert.rejects(reader(other).read("http://page.test/"), cannotOpen);
  } finally {
    raw.close();
  }
});

test("a page's words and title come out, however untidy the page is", () => {
  assert.equal(
    stripTagsAndCollapse("<p>Ada <b>L</b></p><SCRIPT>no</script><script>no</script>\n<style>no</style>makes 2 < 3"),
    "Ada L makes 2 < 3",
  );
  assert.equal(stripTagsAndCollapse("<script>a</script>one<script>b</script>two"), "one two");
  assert.equal(extractTitle("<title lang='en'> Ada\n L </title>"), "Ada L");
  assert.equal(extractTitle(`<meta charset="utf-8"><meta property="og:title" content="Ada's page">`), "Ada's page");
  assert.equal(extractTitle(`<meta property="og:title" content="Ada">`), "Ada");
  // Long pages stay quick, whatever is on them.
  for (const piece of ["<", "<script", "<title", "<meta ", `property="og:title" `, "<a ", "</script"]) {
    const page = `<meta ${piece.repeat(1_500_000 / piece.length)}`;
    const start = process.cpuUsage().user;
    stripTagsAndCollapse(page);
    extractTitle(page);
    assert.ok(process.cpuUsage().user - start < 2_000_000, piece);
  }
});

test("a page that's too long, slow, missing or cut short gets a plain answer", async () => {
  let sent = 0;
  let hungUp = 0;
  const port = await serve((req, res) => {
    res.on("close", () => { if (!res.writableFinished) hungUp++; });
    if (req.url === "/endless") {
      const more = () => { do sent += 65536; while (res.write("x".repeat(65536))); };
      res.on("drain", more);
      more();
    } else if (req.url!.startsWith("/bytes/")) {
      res.end("x".repeat(Number(req.url!.slice(7))));
    } else if (req.url === "/unzips-long") {
      res.writeHead(200, { "Content-Encoding": "gzip" }).end(gzipSync("x".repeat(5_000_000)));
    } else if (req.url === "/missing") {
      res.writeHead(404).end("x".repeat(500_000));
    } else if (req.url === "/cut") {
      res.writeHead(200, { "Content-Length": 100 }).write("half", () => res.destroy());
    } else if (req.url === "/stalls") {
      res.write("half");
    }
  });
  const { read } = reader(port);
  const tooLong = { status: 422, message: /^That page is too long/ };
  await assert.rejects(read("http://page.test/endless"), tooLong);
  await until(() => hungUp === 1);
  assert.ok(sent < 20_000_000, "reading stops at the limit");
  await assert.rejects(read("http://page.test/unzips-long"), tooLong);
  await assert.rejects(read("http://page.test/bytes/1500001"), tooLong);
  assert.equal((await read("http://page.test/bytes/1500000")).body.length, 1_500_000);
  await assert.rejects(read("http://page.test/missing"), cannotOpen);
  await assert.rejects(read("http://page.test/cut"), cannotOpen);
  const { read: readBriefly } = reader(port, 200);
  for (const path of ["silent", "stalls"]) await assert.rejects(readBriefly(`http://page.test/${path}`), cannotOpen, path);
});

let made = 0;
/** A draft task that is out with several people. */
async function offered(candidates: string[], values: Partial<typeof networkTasks.$inferInsert> = {}) {
  const taskId = `T${++made}-${run}`;
  await db.insert(networkTasks).values({
    id: taskId, ownerUserId: ids.owner!, title: "Count the boats", description: "All of them", ...values,
  });
  const [matching] = await db.insert(matchmakingRuns).values({
    taskId, moduleId: "test", moduleVersion: "1", decision: "propose", confidence: 1, trigger: "submit",
  }).returning();
  const tokens = candidates.map((name, i) => `${name}-${i}-${taskId}`);
  await db.insert(matchmakingProposals).values(candidates.map((name, i) => ({
    taskId, runId: matching!.id, candidateUserId: ids[name]!, token: tokens[i]!,
    expiresAt: new Date(Date.now() + 60_000),
  })));
  return { taskId, tokens };
}
const answer = (token: string, yes: boolean) =>
  call("POST", `/api/matchmaking/offer/${token}/${yes ? "accept" : "decline"}`);
async function saved(taskId: string) {
  const [task] = await db.select().from(networkTasks).where(eq(networkTasks.id, taskId));
  const offers = await db.select().from(matchmakingProposals).where(eq(matchmakingProposals.taskId, taskId));
  const answers = task!.history.map((h) => h.kind).filter((kind) => kind.startsWith("match_"));
  return { task: task!, answers, offers };
}

test("when two people say yes at once, one gets the task and the other a kind answer", async () => {
  for (let round = 0; round < 5; round++) {
    const { taskId, tokens } = await offered(["first", "second"]);
    const replies = await Promise.all(tokens.map((t) => answer(t, true)));
    assert.deepEqual(replies.map((r) => r.status).sort(), [200, 409]);
    const won = replies.findIndex((r) => r.status === 200);
    assert.deepEqual(replies[1 - won]!.json, {
      message: "This task has already found someone or moved on. Thank you for being willing to help.",
    });
    const { task, answers, offers } = await saved(taskId);
    assert.equal(task.assigneeUserId, ids[["first", "second"][won]!]);
    assert.deepEqual(answers, ["match_accepted"]);
    assert.deepEqual(offers.map((o) => [o.token === tokens[won], o.status]).sort(), [[false, "pending"], [true, "accepted"]]);
  }
});

test("a yes and a no to the same offer at once leave one answer", async () => {
  for (let round = 0; round < 5; round++) {
    const { taskId, tokens: [token] } = await offered(["first"]);
    const replies = await Promise.all([true, false, true, false].map((yes) => answer(token!, yes)));
    assert.deepEqual(replies.map((r) => r.status).sort(), [200, 400, 400, 400]);
    const accepted = replies.findIndex((r) => r.status === 200) % 2 === 0;
    const { task, answers, offers } = await saved(taskId);
    assert.deepEqual(answers, [accepted ? "match_accepted" : "match_declined"]);
    assert.equal(offers.find((o) => o.token === token)!.status, accepted ? "accepted" : "declined");
    assert.equal(task.assigneeUserId, accepted ? ids.first : null);
  }
});

test("a task that has moved on stays as it is", async () => {
  for (const values of [
    { status: "open" }, { status: "completed" }, { status: "archived" }, { assigneeUserId: ids.second },
  ] as const) {
    const { taskId, tokens } = await offered(["first"], values);
    const before = await saved(taskId);
    assert.equal((await answer(tokens[0]!, true)).status, 409);
    assert.deepEqual(await saved(taskId), before);
  }
});

test("saying no tells you only that it worked", async () => {
  const { taskId, tokens } = await offered(["first"]);
  const r = await answer(tokens[0]!, false);
  assert.deepEqual([r.status, r.json], [200, { ok: true, taskId }]);
});

test("a spreadsheet shows what people wrote, as they wrote it", () => {
  for (const [value, cell] of [
    ["Ada", "Ada"], [null, ""], [undefined, ""], [7, "7"], ["a@example.org", "a@example.org"], ["1-2", "1-2"],
    ["=1+1", "'=1+1"], ["+1 555 0100", "'+1 555 0100"], ["-", "'-"], ["@ada", "'@ada"], ["\tAda", "'\tAda"],
    ["\rAda", `"'\rAda"`], ["two\rlines", `"two\rlines"`], ["two\nlines", `"two\nlines"`],
    [`=A1,"b"`, `"'=A1,""b"""`], [`Ada "A", B`, `"Ada ""A"", B"`],
  ] as const) assert.equal(csvCell(value), cell);
});

test("request logs leave out personal details however the address is written", async () => {
  for (const path of ["/api/fellowship/people", "/api/Fellowship/people", "/api/FELLOWSHIP/pilot", "/api/agents", "/api/Agents"]) {
    assert.equal((await call("GET", path, "admin")).status, 200, path);
    await until(() => logged.some((l) => l.includes(`GET ${path} 200`)));
    assert.ok(!logged.find((l) => l.includes(`GET ${path} 200`))!.includes("::"), path);
  }
  // Links sent to one person stay out too.
  const link = randomBytes(12).toString("hex");
  for (const path of ["/api/invites/LINK/validate", "/api/matchmaking/offer/LINK"]) {
    await call("GET", path.replace("LINK", link), "admin");
    await until(() => logged.some((l) => l.includes(`GET ${path.replace("LINK", "…")} `)));
  }
  assert.ok(!logged.join("\n").includes(link));
});

test("emails show what people typed as text, line breaks included", async () => {
  const to = address("friend");
  const r = await call("POST", "/api/invites", "member", {
    email: to, organizationId: orgs.mine, inviterContextSummary: "Hi <img src=x>\nSee you\r\nsoon",
  });
  assert.equal(r.status, 201);
  const invite = emails.find((e) => e.to === to)!;
  assert.equal(invite.subject, `${typedName} ${run} invited you to Sourceful`);
  assert.ok(invite.html.includes(`<p>&lt;b&gt;Ada &amp; &quot;Co&quot;&lt;/b&gt; ${run} invited you`));
  assert.ok(invite.html.includes(`<b>${orgs.mine} &amp; &lt;i&gt;friends&lt;/i&gt;</b>`));
  assert.ok(invite.html.includes("<p>Hi &lt;img src=x&gt;<br/>See you<br/>soon</p>"));

  assert.equal((await call("POST", "/api/onboarding/graduate", "member", {})).status, 200);
  const welcome = emails.find((e) => e.to === address("member"))!;
  assert.equal(welcome.html, "<p>Hi &lt;b&gt;Ada &amp; &quot;Co&quot;&lt;/b&gt;, your workspace is ready.</p>");
});

test("a subject is always one line", async () => {
  const { tokens } = await offered(["first"], {
    ownerUserId: ids.member!, title: "Boats\r\nTo: everyone\u2028and\tmore\n", description: "One <b>\nTwo", organizationId: orgs.mine,
  });
  assert.equal((await answer(tokens[0]!, true)).status, 200);
  const handoff = emails.find((e) => e.subject === "[Task] Boats To: everyone and more")!;
  assert.ok(handoff.html.includes("<p>One &lt;b&gt;<br/>Two</p>"));
  await sendAppEmail({ to: address("anyone"), subject: "One\nTwo", html: "" });
  assert.equal(emails.at(-1)!.subject, "One Two");
});

test("an invite sent to one address is for the account with that address", async () => {
  const invite = async (email: string | null) =>
    (await call("POST", "/api/invites", "admin", { organizationId: orgs.theirs, email, maxUses: 5 })).json.invite.token as string;
  const signIn = (name: string, inviteToken: string) =>
    call("POST", "/api/auth/login", "", { email: address(name), password, inviteToken });
  const joined = async (name: string) =>
    (await db.select().from(organizationMembers).where(eq(organizationMembers.userId, ids[name]!)))
      .some((m) => m.organizationId === orgs.theirs);
  const uses = async (token: string) =>
    (await db.select().from(onboardingInvites).where(eq(onboardingInvites.token, token)))[0]!.useCount;

  const personal = await invite(` ${address("first").toUpperCase()}`.trim());
  const other = await signIn("second", personal);
  assert.equal(other.status, 200, "you still get into your own account");
  assert.match(other.json.inviteNotice, /sent to another email address/);
  assert.ok(!JSON.stringify(other.json).toLowerCase().includes(address("first")), "it doesn't say which address");
  cookies.second = other.cookie;
  const applied = await call("POST", "/api/onboarding/invite/apply", "second", { inviteToken: personal });
  assert.deepEqual([applied.status, applied.json.applied, applied.json.validity], [200, false, "other_address"]);
  assert.deepEqual([await joined("second"), await uses(personal)], [false, 0]);
  const signUp = async (name: string) => {
    const r = await call("POST", "/api/auth/register", "", {
      email: address(name), password, firstName: name, lastName: "Person", inviteToken: personal,
    });
    ids[name] = r.json.user.id;
    return [r.status, r.json.inviteNotice];
  };
  assert.deepEqual(await signUp("third"), [201, other.json.inviteNotice], "the same when you sign up");

  const right = await signIn("first", personal);
  assert.deepEqual([right.status, right.json.inviteNotice], [200, undefined]);
  assert.deepEqual([await joined("first"), await uses(personal)], [true, 1]);

  await db.update(users).set({ email: address("moved") }).where(eq(users.id, ids.first!));
  assert.equal((await call("POST", "/api/auth/login", "", { email: address("moved"), password, inviteToken: personal })).json.inviteNotice, undefined,
    "nothing to say to someone who already came in through it");
  await db.update(users).set({ email: address("first") }).where(eq(users.id, ids.first!));

  const shared = await invite(null);
  assert.equal((await signIn("second", shared)).json.inviteNotice, undefined);
  assert.equal(await joined("second"), true, "an invite without an address is for whoever has the link");
});

test("an agent is on or off as an admin left it", async () => {
  let answer = (_status: number) => {};
  let asked = false;
  const port = await serve((_req, res) => {
    asked = true;
    answer = (status) => void res.writeHead(status, { "Content-Type": "application/json" }).end("{}");
  });
  const made = await call("POST", "/api/admin/network/agents", "admin", {
    organizationId: orgs.mine, runtimeKind: "test", baseUrl: `http://127.0.0.1:${port}`,
  });
  assert.equal(made.status, 201);
  const { id, signingSecret } = made.json.agent;
  const status = async () =>
    (await db.select().from(organizationAgents).where(eq(organizationAgents.id, id)))[0]!.status;
  const set = async (to: string) =>
    assert.equal((await call("PATCH", `/api/admin/network/agents/${id}/status`, "admin", { status: to })).status, 200);
  const heartbeat = async () => {
    const body = JSON.stringify({ organizationId: orgs.mine });
    const at = String(Date.now());
    const r = await realFetch(`${site}/internal/network/heartbeat`, {
      method: "POST", body,
      headers: {
        "Content-Type": "application/json", "X-Sail-Timestamp": at, "X-Sail-Signature": signNetworkBody(signingSecret, at, body),
      },
    });
    return r.status;
  };
  const ping = async (meanwhile: () => Promise<void>, answered: number) => {
    asked = false;
    const sent = call("POST", `/api/admin/network/agents/${orgs.mine}/ping`, "admin");
    await until(() => asked);
    await meanwhile();
    answer(answered);
    return (await sent).json.ok;
  };

  assert.deepEqual([await heartbeat(), await status()], [200, "pending"]);
  await set("active");
  assert.deepEqual([await heartbeat(), await status()], [200, "active"]);
  assert.deepEqual([await ping(async () => {}, 500), await status()], [false, "degraded"]);
  assert.deepEqual([await heartbeat(), await status()], [200, "active"], "a sign of life after trouble");
  await set("degraded");
  assert.deepEqual([await ping(async () => {}, 200), await status()], [true, "active"]);

  for (const answered of [200, 500]) {
    for (const left of ["disabled", "pending"]) {
      await set("active");
      assert.equal(await ping(() => set(left), answered), answered === 200);
      assert.equal(await status(), left, `${left}, then answered ${answered}`);
    }
  }
  await set("disabled");
  assert.deepEqual([await heartbeat(), await status()], [401, "disabled"]);
});

test("the hosted site answers at its public addresses", async () => {
  process.env.VERCEL = "1";
  try {
    const at = async (forwarded: string) =>
      (await realFetch(`${site}/api/index`, { headers: { "x-vercel-forwarded-url": forwarded } })).status;
    assert.equal(await at("https://example.org/api/auth/me"), 401);
    assert.equal(await at(`https://example.org/internal/network/templates?organizationId=${orgs.mine}`), 404);
  } finally {
    delete process.env.VERCEL;
  }
});
