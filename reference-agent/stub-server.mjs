/**
 * Minimal reference agent: verifies Sail → agent HMAC and responds 200. It takes every task it is
 * offered, says it has started, and sends a made-up result.
 * Run: AGENT_SIGNING_SECRET=... node reference-agent/stub-server.mjs
 * Default port 47123.
 */
import http from "node:http";
import { createHmac } from "node:crypto";

const PORT = Number(process.env.AGENT_STUB_PORT || 47123);
const SECRET = process.env.AGENT_SIGNING_SECRET || "";

function sign(ts, body) {
  return createHmac("sha256", SECRET).update(`${ts}.${body}`).digest("hex");
}

/** Signs one message about an offer and sends it to the address the offer came with. */
async function answer({ traceId, organizationId, payload }, kind, text) {
  // Made from the dispatch, so if Sail sends that twice, the answer is recognized as a repeat.
  const messageId = `${traceId}-${kind}`;
  const body = JSON.stringify({ organizationId, offerId: payload.offerId, messageId, kind, text });
  const ts = String(Date.now());
  const res = await fetch(payload.answerUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Sail-Timestamp": ts,
      "X-Sail-Signature": sign(ts, body),
    },
    body,
  });
  if (!res.ok) throw new Error(`${kind} was refused: ${res.status} ${await res.text()}`);
}

/** The work itself. A real agent does the task here; its title and description are all it gets. */
async function work(dispatch) {
  const { dispatchKind, payload } = dispatch;
  if (dispatchKind === "task_offer") {
    await answer(dispatch, "accept");
    await answer(dispatch, "progress", "Reading the task");
    await answer(dispatch, "result", `Stub result for: ${payload.title}`);
  } else if (dispatchKind === "task_returned") {
    await answer(dispatch, "result", `Stub result, changed after your note: ${payload.note}`);
  }
  // After task_closed there is nothing left to do: Sail refuses anything more about that offer.
}

const server = http.createServer((req, res) => {
  if (req.method === "POST" && req.url === "/v1/network/dispatch") {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      const ts = req.headers["x-sail-timestamp"] || "";
      const sig = req.headers["x-sail-signature"] || "";
      const org = req.headers["x-sail-organization-id"] || "";
      if (!SECRET) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, note: "AGENT_SIGNING_SECRET unset; skipping verify" }));
        return;
      }
      const expected = sign(ts, body);
      const fresh = Math.abs(Date.now() - Number(ts)) < 5 * 60 * 1000;
      if (expected !== sig || !fresh) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: false, error: "bad_signature" }));
        return;
      }
      const received = JSON.parse(body || "{}");
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, organizationId: org, received }));
      work(received).catch((e) => console.error(`[reference-agent] ${e.message}`));
    });
    return;
  }
  if (req.method === "GET" && req.url === "/health") {
    res.writeHead(200);
    res.end("ok");
    return;
  }
  res.writeHead(404);
  res.end();
});

server.listen(PORT, () => {
  console.log(`reference-agent stub on http://127.0.0.1:${PORT} (set AGENT_SIGNING_SECRET to verify HMAC)`);
});
