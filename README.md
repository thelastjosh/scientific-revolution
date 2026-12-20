# scientific-revolution
Project management

## Architecture

- [SPECIFICATION.md](SPECIFICATION.md) — product direction and surfaces.
- [ARCHITECTURE-AGENT-GATEWAY.md](ARCHITECTURE-AGENT-GATEWAY.md) — federated org agent registry and Sail ↔ agent network contract.

## Email interviews (optional)

1. Apply migration 0014 with `npm run db:migrate`. Configure outbound email and the corresponding webhook signing secret below. Subscribe AgentMail to `message.received` at `/api/webhooks/agentmail/inbound` or Resend to `email.received` at `/api/webhooks/resend/inbound`. The original `/internal/webhooks/…` paths still work on Express.
2. Set `APP_BASE_URL` to the public HTTPS origin, `ONBOARDING_EMAIL_INBOX` to a dedicated address like `join@example.org` and `ONBOARDING_EMAIL_SECRET` to a separate random secret of at least 32 characters. Use a short mailbox name (1–11 letters, digits, dots, underscores or hyphens). Verify that your provider preserves the full plus address, original message ID and mail headers. The plus tag routes replies back to that sender's interview. Removing the inbox setting disables interviews. Previews never process inbound mail.
3. Direct mail starts a new interview. We accept up to three new interviews per sender in 24 hours and 60 across the inbox in an hour. Signed replies can continue an existing interview at either limit. To give it context, set `ONBOARDING_EMAIL_DEFAULT_INVITE_TOKEN` to a valid shared invite already in the database. For the fellowship, visit the fellowship page in production first to create the shared invite. Replies to personal invitations use their own invite instead.
4. Configure `ANTHROPIC_API_KEY`. Each thread gets up to `ONBOARDING_EMAIL_MAX_TURNS` replies (1–30, default 10). At wrap-up, the limit or a model outage, a private seven-day link opens the conversation and the usual sign-up card. A reply never signs anyone in or redeems an invite.

Treat the inbox as a public entry point. Set provider spam and volume controls before enabling it. The interview stores the sender, messages and a short excerpt of the first supported CV (PDF or DOCX up to 4 MiB) in Postgres. Link expiry does not delete this history. A delivery is claimed once per provider and message ID. Check `email_events` for interview rows marked `failed` or stuck at `received` before following up manually. An ambiguous send is never retried automatically.

Run `npm run test:email` for local checks without provider credentials.

## Environment (task email / Resend)

| Variable | Purpose |
|----------|---------|
| `RESEND_API_KEY` | Send handoff email and call `emails.receiving.get` for inbound bodies. |
| Outbound `From` | Fixed to **`support@sourceful.org`** in [`server/email/from-address.ts`](server/email/from-address.ts) (must be a verified sender/domain in Resend). |
| `TASK_EMAIL_DOMAIN` | Optional explicit domain for `Message-ID` and `Reply-To` addresses (defaults to `sourceful.org` from the outbound address). |
| `TASK_EMAIL_ROUTE_SECRET` | HMAC secret for opaque Reply-To routing tokens. |
| `RESEND_WEBHOOK_SIGNING_SECRET` | Svix signing secret from the Resend webhook (`whsec_…`) for `POST /internal/webhooks/resend/inbound`. |

**Resend inbound:** Enable receiving on your domain in Resend, then add a webhook that posts `email.received` to your deployed `https://<host>/internal/webhooks/resend/inbound` with the signing secret above.

**Optional agent fan-out:** If the org has an **active** gateway agent whose `capability_manifest` includes `email`, an inbound reply triggers a `task_update` dispatch after the event is recorded.

## Connectors (Telegram)

Pluggable outbound connectors live under [`server/connectors/`](server/connectors/). **Telegram** is the first send-capable integration.

| Variable | Purpose |
|----------|---------|
| `TELEGRAM_BOT_TOKEN` | Bot API token from [@BotFather](https://t.me/BotFather) for handoff + test sends. |

**Dashboard:** **Connectors** pane — save label + Telegram `chat_id`, **Send test**, disable/remove. **Tasks:** opening a task (`status` → `open`) sends handoff email (notify address) and Telegram (if you have an active Telegram connector).

**Admin:** **Test Telegram** on an account (requires that user’s active `telegram` row in `channel_credentials`).

Contributor checklist: [`server/connectors/README.md`](server/connectors/README.md).

## Matchmaking (local test)

1. Migrate and seed: `npm run db:migrate` (or `db:push`) then `npm run db:seed`
2. Run the demo (no Resend required in dev): `npm run matchmaking:demo`
3. Open the printed **Offer page** URL, or accept from CLI: `npm run matchmaking:demo -- accept <token>`

Seeded draft task `T-500103` should propose `marcus@unicef.test`. Login as `demo@scientific-revolution.test` / `Demo2026!SR` to test from the dashboard **Submit for matching** button, or use **Admin → matchmaking → Run matchmaking demo**.

| Variable | Purpose |
|----------|---------|
| `MATCHMAKER_SKIP_EMAIL` | Set `true` to skip offer emails (URLs still work) |
| `APP_BASE_URL` | Base URL for accept/decline links (default `http://localhost:5000`) |
| `MATCHMAKER_MODULE_ID` | Active module (default `rules-v0.1`) |

Offline module comparison: `npm run matchmaking:bench`
