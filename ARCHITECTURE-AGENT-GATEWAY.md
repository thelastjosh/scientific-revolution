# Sail federated agent gateway

This document describes the **Sail-hub, per-organization agent** model implemented in the codebase. **OpenClaw is one possible `runtimeKind`**; the network contract is **runtime-agnostic**.

## Goals

- **Sail** remains the system of record for users, organizations, tasks, and in-app chat.
- Each organization may **register** a multi-tenant agent gateway (BYO or Sail-managed) that receives **dispatches** from Sail and posts **canonical communication events** back.
- **Sail-mediated** outbound email/messaging (when productized through this path) requires a **registered** agent or a managed instance—see product copy in [SPECIFICATION.md](SPECIFICATION.md).

## Architecture

```mermaid
flowchart TB
  subgraph hub [Sail hub]
    Reg[organization_agents registry]
    Rout[dispatch router]
    CE[communication_events timeline]
    Appr[network_sensitive_approvals]
  end
  subgraph orgA [Org A BYO agent]
    A1[Any runtime implementing contract]
  end
  subgraph orgB [Org B agent]
    B1[Same contract]
  end
  Reg --> Rout
  Rout -->|"POST /v1/network/dispatch signed"| A1
  Rout -->|"POST /v1/network/dispatch signed"| B1
  A1 -->|"POST /internal/network/append-event"| CE
  B1 -->|"POST /internal/network/append-event"| CE
  A1 --> Appr
```

## Data model

| Table | Purpose |
|-------|---------|
| `organization_agents` | One row per org: `runtime_kind`, `base_url`, `signing_secret`, `capability_manifest`, `status`, `managed_by`, heartbeat. |
| `communication_events` | Append-only canonical timeline (`dedupe_key` unique, `trace_id`, `thread_key`, `channel`, `direction`). |
| `network_sensitive_approvals` | Human approval queue for high-risk agent actions, and one row (`request_kind = task_offer`) for each task offered to an agent. |

Drizzle definitions: [shared/schema.ts](shared/schema.ts). Migration: [migrations/0009_federated_agent_gateway.sql](migrations/0009_federated_agent_gateway.sql).

## Authentication (HMAC)

**Agent → Sail** (JSON body):

- Headers: `X-Sail-Timestamp` (ms since epoch), `X-Sail-Signature` (hex HMAC-SHA256).
- Payload signed: `${timestamp}.${rawRequestBodyUtf8}` using the org’s `signing_secret`.
- Clock skew window: ±5 minutes.

**GET templates** (`/internal/network/templates?organizationId=`):

- Same headers; signed string is `${timestamp}.${organizationId}`.

**Sail → Agent** (`POST {baseUrl}/v1/network/dispatch`):

- Same HMAC scheme over the JSON dispatch envelope.

Implementations must use the **exact raw bytes** the signer used (Express preserves `req.rawBody` for JSON routes in [server/app.ts](server/app.ts)).

## Internal routes (agent callbacks)

| Method | Path | Purpose |
|--------|------|---------|
| POST | `/internal/network/append-event` | Ingest normalized message / delivery event. |
| POST | `/internal/network/task-sync` | Merge `external_refs` on a task (org-scoped). |
| POST | `/internal/network/heartbeat` | Liveness + set `last_heartbeat_at`. |
| GET | `/internal/network/templates` | Org-branded comms snippets (Sail-owned copy). |
| POST | `/internal/network/approval-requests` | Queue sensitive action for human review. |
| POST | `/api/network/task-answer` (also `/internal/network/task-answer`) | Answer a task offer: see [Hiring an agent for one task](#hiring-an-agent-for-one-task). |

Two things to know when you write these requests:

- `append-event` keeps `taskId` only for a task of your organization. With any other ID the event is saved without a task.
- `task-sync` leaves out references whose `system` is one of Sail's own channels (`resend`, `agentmail` or a connector such as `telegram`) and whose `id` starts with `handoff:` or `inbound:`. Sail writes those itself. Your other references in the same request are kept.

Zod contracts: [server/network-agent/contract.ts](server/network-agent/contract.ts). HMAC helpers: [server/network-agent/hmac.ts](server/network-agent/hmac.ts).

## Hub API (authenticated)

### Platform admin

- `GET /api/admin/network/agents` — list registrations (secrets masked).
- `POST /api/admin/network/agents` — create row; returns **plaintext `signingSecret` once** when `activate: true` or always on create (see handler).
- `POST /api/admin/network/agents/:organizationId/rotate-secret` — new secret.
- `POST /api/admin/network/agents/:organizationId/ping` — `POST` dispatch `ping` to `baseUrl`.
- `PATCH /api/admin/network/agents/:id/status` — `pending` \| `active` \| `degraded` \| `disabled`.
- `GET /api/admin/network/approvals` — pending approvals; optional `?organizationId=`.
- `POST /api/admin/network/approvals/:id/resolve` — approve/reject.

### Organization coordinators

These need an organization role we gave by hand (such as `coordinator`), or an admin who is a member. The `member` role that comes with an invite is not enough.

- `GET /api/org/:organizationId/network-agent` — registration summary (masked secret).
- `PUT /api/org/:organizationId/network-agent` — upsert `runtimeKind`, `baseUrl`, capabilities; returns **new `signingSecret` only on first create**.
- `GET /api/org/:organizationId/network-events` — recent `communication_events` for that org.

## BYO vs Sail-managed

| Mode | Who runs the agent process | Who holds channel secrets | Upgrade burden |
|------|-----------------------------|---------------------------|----------------|
| **BYO** | Organization | Typically the org’s agent | Org |
| **Sail-managed** | Your infra (`managed_by = sail_managed`) | Your vault / process | You |

Document runbooks for TLS, firewall allowlists, and **minimum network API level** per `runtime_kind` as you certify runtimes (OpenClaw can be the first appendix).

## Dispatch envelope

```json
{
  "traceId": "string",
  "networkApiLevel": "1",
  "dispatchKind": "ping | task_update | template_push | task_offer | task_returned | task_closed",
  "organizationId": "string",
  "payload": {}
}
```

Agents should echo `networkApiLevel` they support and reject incompatible levels.

## Hiring an agent for one task

A task's owner can offer it to the agent of the organization the task belongs to. The agent works on that one task, and a person decides whether it is done. Code: [server/agent-offer-service.ts](server/agent-offer-service.ts) and [server/agent-offer-routes.ts](server/agent-offer-routes.ts).

```mermaid
stateDiagram-v2
  [*] --> offered: owner offers
  offered --> working: agent accepts
  offered --> declined: agent declines
  working --> working: agent sends progress
  working --> declined: agent gives it back
  working --> review: agent sends a result
  review --> working: owner sends it back
  review --> done: owner accepts, task completed
  offered --> withdrawn: owner withdraws
  working --> withdrawn: owner withdraws
  review --> withdrawn: owner withdraws
```

### What Sail sends

All three are normal signed dispatches, and these payloads are complete. The agent never gets the task's id, anyone's name, id or address, the source document or the history. The dashboard tells the owner that the title and description are shared.

| `dispatchKind` | `payload` | When |
|----------------|-----------|------|
| `task_offer` | `offerId`, `title`, `description`, `answerBy`, `answerUrl` | The owner offers the task. Accept or decline before `answerBy`, 48 hours later. |
| `task_returned` | `offerId`, `note`, `answerUrl` | The owner wants something changed. Send a new result. |
| `task_closed` | `offerId`, `outcome`: `accepted` or `withdrawn` | The offer is over. This is a courtesy: it is closed even if the message doesn't arrive. |

If an offer can't be delivered it closes as `undelivered`. If a returned result can't be delivered it stays with the owner. Either way the owner is told.

### What the agent answers

`POST` to `answerUrl`, signed like every other agent request:

```json
{
  "organizationId": "string",
  "offerId": "uuid from the offer",
  "messageId": "the agent's own id for this message",
  "kind": "accept | decline | progress | result",
  "text": "plain text"
}
```

- `text` is required for `progress` (up to 2,000 characters) and `result` (up to 20,000), and optional for the others. An offer keeps up to 50 progress notes.
- The reply is `{ "ok": true, "status": "...", "duplicate": false }`. Sending the same `messageId` again changes nothing and returns `duplicate: true`.
- `404`: that organization's agent has no such offer. `409`: not now, because of the order above, or because the offer ran out, was closed or withdrawn, or its task was finished or moved to another organization.
- Whatever the agent writes is kept for the owner to read as plain text. It is never run, rendered as HTML or treated as an instruction. Only the owner's acceptance completes the task.

`answerUrl` is built from `APP_BASE_URL`. It is under `/api/` because that is what [vercel.json](vercel.json) sends to the server; the `/internal/` paths only work where Express answers every path itself.

### What the owner calls

- `GET /api/tasks/:id/agent-offer`: whether there is an agent, whether the task can be offered, and the latest offer with its messages.
- `POST /api/tasks/:id/agent-offer`: offer the task. The owner must belong to the task's organization, and its agent must be `active` or `degraded` (sending to it is how Sail finds out it is back). One open offer per task.
- `POST /api/tasks/:id/agent-offer/decision`: `{ "decision": "accept" | "return" | "withdraw", "offerId", "resultId", "note" }`. `resultId` is the `messageId` of the result the owner read, so a newer one can't be accepted unseen. `note` goes with `return`.

### Where it is kept

Each offer is a row in `network_sensitive_approvals`, with its messages in `payload`. Agents can write to a task's `external_refs` and to `communication_events` themselves, so those can't be the record of what was agreed. An approval request made by an agent always starts as `pending`, a status offers never have. Each change locks the task's row first. Finishing, archiving or moving the task closes its open offer as `stopped` in the same transaction, so it stays closed if the task is reopened or moved back. The task's `history` notes each step, without the agent's words. Those stay with the owner and out of the timeline that coordinators read.

Not here yet: choosing between several agents, files, payment, a deadline for the work itself, and reminders.

## External-user UX

Sail-owned templates favor **recognizability**, **thread continuity**, **cold-inbound** handling, and **trust/opt-out** language—see [server/network-templates-service.ts](server/network-templates-service.ts) and the TS-native gateway plan’s UX section. Agents should **fetch** templates rather than hard-code org names.

## Failure modes

- **Agent down:** dispatch returns `no_active_agent` / `upstream_*`; registry row may be marked `degraded`. Sail must **never** route one org’s traffic to another org’s `base_url`.
- **Signature failure:** `401` on all internal routes.
- **Dedupe collision:** `append-event` returns `200` with `duplicate: true` when an organization's agent repeats a `dedupeKey`. Keys belong to one organization, so another one's agent can use the same.

## Reference agent stub

[reference-agent/](reference-agent/) contains a minimal HTTP server implementing `POST /v1/network/dispatch` for local ping tests. It also takes any task it is offered and answers with a made-up result.

## Relation to OpenClaw-only planning

If you standardize on **OpenClaw** as the first BYO runtime, set `runtime_kind = openclaw` and follow OpenClaw’s channel docs—but the **Sail contract stays the integration surface**.

## Appendix: Task email (Resend hub)

- **Outbound:** When a dashboard task’s `status` transitions to `open`, Sail sends a handoff email via Resend to the first `delivery_channels` entry with `kind: email`, if not already sent (see `history.kind = handoff_email_sent` or `external_refs` `resend` id prefix `handoff:`). `Reply-To` uses a signed local-part token (`reply-…`) so inbound can resolve `task_id` without guessing.
- **Inbound:** On Vercel, send Resend events to `POST /api/webhooks/resend/inbound`. The handler verifies the Svix signature (`RESEND_WEBHOOK_SIGNING_SECRET`), handles `email.received`, loads the full MIME via `GET /emails/receiving/{id}`, maps the recipient local-part to a token, appends `communication_events` and task `history` (`email_reply_received`). Unknown or invalid tokens are logged and acknowledged without mutation.
- **Env:** See [README.md](README.md) (`RESEND_API_KEY`, outbound From in `server/email/from-address.ts`, `TASK_EMAIL_DOMAIN`, `TASK_EMAIL_ROUTE_SECRET`, `RESEND_WEBHOOK_SIGNING_SECRET`).

## Appendix: Outbound connectors (Telegram)

User-managed connectors reuse `channel_credentials` (`provider` = connector id, `credential_ref` = adapter-validated JSON). The registry and adapters live in [`server/connectors/`](server/connectors/).

- **Task handoff:** On `status` → `open`, [`sendConnectorHandoffsIfNeeded`](server/connectors/task-handoff-service.ts) sends via each send-capable adapter (today: **telegram** only) using the **task owner’s** active credential—not per-task addresses. Idempotency: `history.kind = handoff_telegram_sent`, `externalRefs.system = "telegram"`, prefix `handoff:` on external id.
- **Timeline:** Successful sends append `communication_events` (`channel: telegram`, `threadKey: telegram:{chatId}:{messageId}`).
- **Self-service:** `GET/PUT/PATCH/DELETE /api/connectors/mine/:provider`, `POST .../test`; dashboard **Connectors** pane.
- **Admin:** `POST /api/admin/members/:id/notify-test` with `channel: telegram` delegates to connector-service.
- **Env:** `TELEGRAM_BOT_TOKEN` (global bot); users store `chatId` only. Phone/Signal are catalog stubs (`coming_soon`) until adapters ship.
