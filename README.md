# scientific-revolution
Project management

## Architecture

- [SPECIFICATION.md](SPECIFICATION.md) — product direction and surfaces.
- [ARCHITECTURE-AGENT-GATEWAY.md](ARCHITECTURE-AGENT-GATEWAY.md) — federated org agent registry and Sail ↔ agent network contract.

## Backup models for web and email interviews (optional)

Set `ANTHROPIC_API_KEY` for the usual interviewer. Leave the settings below unset to keep the current retries and outage messages. Backups share the existing time limit for a reply.

- Set `ANTHROPIC_FALLBACK_MODEL` to try a different Anthropic model once after the usual attempts fail. We skip that step when the account is out of credit or access is denied.
- To try another provider last, set all three of `FALLBACK_MODEL_API_URL` (the full HTTPS Chat Completions endpoint, including the path), `FALLBACK_MODEL_API_KEY` and `FALLBACK_MODEL_NAME`. **Choose a provider you trust with the full interview.** This sends the instructions and conversation, which may include a CV excerpt, to that provider. Workspace chat and link lookups stay with Anthropic.

Before enabling a second provider, test the exact model and endpoint with a sample conversation. The request uses `max_tokens` to limit reply length. Choose a model that accepts it. Models that require `max_completion_tokens` instead won't work here.

## Email interviews (optional)

**On Vercel, use these exact webhook paths.** The `/internal/` routes only work when running Express directly.

| Mail service | Event | Webhook |
| --- | --- | --- |
| AgentMail | `message.received` | `POST https://<host>/api/webhooks/agentmail/inbound` |
| Resend | `email.received` | `POST https://<host>/api/webhooks/resend/inbound` |

1. Apply migration 0014 with `npm run db:migrate`. Configure outbound email, the webhook above and its signing secret.
2. Set `APP_BASE_URL` to the public HTTPS origin, `ONBOARDING_EMAIL_INBOX` to a dedicated address like `join@example.org` and `ONBOARDING_EMAIL_SECRET` to a separate random secret of at least 32 characters. Use a short mailbox name (1–11 letters, digits, dots, underscores or hyphens). Verify that your provider preserves the full plus address, original message ID and mail headers. The plus tag routes replies back to that sender's interview. If setup is incomplete, the server lists what needs fixing at startup. To turn interviews off quietly, remove all `ONBOARDING_EMAIL_*` settings. Previews never process inbound mail.
3. Direct mail starts a new interview. We accept up to three new interviews per sender in 24 hours and 60 across the inbox in an hour. Signed replies can continue an existing interview at either limit. To give it context, set `ONBOARDING_EMAIL_DEFAULT_INVITE_TOKEN` to a valid shared invite already in the database. For the fellowship, visit the fellowship page in production first to create the shared invite. Replies to personal invitations use their own invite instead.
4. Configure `ANTHROPIC_API_KEY`. Each thread gets up to `ONBOARDING_EMAIL_MAX_TURNS` replies (1–30, default 10). At wrap-up, the limit or a model outage, a private seven-day link opens the conversation and the usual sign-up card. A reply never signs anyone in or redeems an invite.

Treat the inbox as a public entry point. Set provider spam and volume controls before enabling it. The interview stores the sender, messages and a short excerpt of the first supported CV (PDF or DOCX up to 4 MiB) in Postgres. Link expiry does not delete this history. A delivery is claimed once per provider and message ID. Check `email_events` for interview rows marked `failed` or stuck at `received` before following up manually. An ambiguous send is never retried automatically.

Run `npm run test:email` for local checks without provider credentials.

## Slack direct messages (optional)

Use one Slack app for one workspace. At [Your Apps](https://api.slack.com/apps), choose **Create New App → From a manifest**, select your workspace and paste this YAML. The Messages tab lets people write to the bot.

```yaml
display_information:
  name: Sourceful
features:
  bot_user:
    display_name: Sourceful
    always_online: false
  app_home:
    messages_tab_enabled: true
    messages_tab_read_only_enabled: false
oauth_config:
  scopes:
    bot:
      - im:history
      - im:read
      - im:write
      - chat:write
      - files:read
settings:
  event_subscriptions:
    bot_events:
      - message.im
  org_deploy_enabled: false
  socket_mode_enabled: false
```

1. Apply migration 0016 with `npm run db:migrate`. Install the app in the workspace. Save the **Bot User OAuth Token** from **OAuth & Permissions** as `SLACK_BOT_TOKEN` on the server. Outbound messages work independently of interviews. In **Dashboard → Connectors → Slack**, paste your Slack member ID (U…) or your DM ID with the app (D…). Choose **Send code**, paste the code from your DM within ten minutes and connect. Then choose **Send test**. The connector accepts `{"userId":"U0123456789"}` or `{"channelId":"D0123456789"}`. Admins can also use **Test Slack**. When you open a task, active connectors get a handoff. Reply to tasks in Sourceful. DMs to the bot go to the interviewer when enabled.
2. For interviews, set production variables `SLACK_SIGNING_SECRET` from **Basic Information**, `APP_BASE_URL` to the public HTTPS origin, `ANTHROPIC_API_KEY` for the interviewer and `SLACK_ONBOARDING_ENABLED=true`. Deploy before setting the request URL so the server can verify Slack's challenge. Previews skip Slack. Set the flag to false to disable interviews and their resume links.
3. In **Event Subscriptions**, enable events and set the Request URL to `https://<host>/api/webhooks/slack/events`. Check that Slack shows **Verified** and `message.im` under bot events, save and reinstall if prompted. Standalone Express also accepts `/internal/webhooks/slack/events`.
4. Optionally set `SLACK_ONBOARDING_DEFAULT_INVITE_TOKEN` to a valid shared invite without an email address. For the fellowship, visit `/publicai/policy-fellowship` in production first, then use `public-ai-policy-fellowship-2027`. Send a DM and check that the bot replies privately. A PDF or DOCX up to 4 MiB is welcome. When the interview wraps up, reaches `SLACK_ONBOARDING_MAX_TURNS` (1–30, default 10), or the model is unavailable, open the private seven-day link and check that your conversation and sign-up card appear. Only the web sign-up can create an account or redeem an invite.

Postgres keeps the workspace and member IDs, messages and a short CV excerpt after links expire. Anyone with a live link can read that interview. A new DM after wrap-up starts another interview. Limits are three starts per member per day and 60 overall per hour.

The handler waits for delivery within the Vercel function's 60-second budget. [Slack may retry after three seconds](https://docs.slack.dev/apis/events-api/). A committed event ID prevents a second model call or send, even on another instance. A separate message arriving mid-turn gets a temporary error so Slack can retry. Check `slack_events` for `failed` or stalled `received` deliveries and follow up manually. An interrupted send can leave someone without a reply. Run `npm run test:slack` locally without credentials.

## Environment (task email / Resend)

| Variable | Purpose |
|----------|---------|
| `RESEND_API_KEY` | Send handoff email and call `emails.receiving.get` for inbound bodies. |
| Outbound `From` | Fixed to **`support@sourceful.org`** in [`server/email/from-address.ts`](server/email/from-address.ts) (must be a verified sender/domain in Resend). |
| `TASK_EMAIL_DOMAIN` | Optional explicit domain for `Message-ID` and `Reply-To` addresses (defaults to `sourceful.org` from the outbound address). |
| `TASK_EMAIL_ROUTE_SECRET` | HMAC secret for opaque Reply-To routing tokens. |
| `RESEND_WEBHOOK_SIGNING_SECRET` | Svix signing secret from the Resend webhook (`whsec_…`) for `POST /api/webhooks/resend/inbound`. |

**Resend inbound:** Enable receiving on your domain in Resend, then add a webhook that posts `email.received` to your deployed `https://<host>/api/webhooks/resend/inbound` with the signing secret above.

**Optional agent fan-out:** If the org has an **active** gateway agent whose `capability_manifest` includes `email`, an inbound reply triggers a `task_update` dispatch after the event is recorded.

## Connectors (Telegram)

In **Dashboard → Connectors**, choose **Connect Telegram**, then tap **Start** in the bot. Keep that link private. It works once for ten minutes and a fresh link replaces it. When you see **Connected**, try **Send test**. Opening a task sends a handoff to your active Telegram chat. You can reconnect, disable or disconnect at any time. Admins can still test an active connection.

### Set up the bot

1. Apply `0015_dm_interviews.sql` with `npm run db:migrate`. Existing connections keep working with `TELEGRAM_BOT_TOKEN` alone.
2. Get the bot token and username from [@BotFather](https://t.me/BotFather). Set `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME` and a separate random `TELEGRAM_WEBHOOK_SECRET` of 32–256 letters, digits, underscores or hyphens (for example, `openssl rand -hex 32`).
3. Set `APP_BASE_URL` to the site's public HTTPS origin without a trailing slash. Register the [Telegram webhook](https://core.telegram.org/bots/api#setwebhook) once for that bot. For local development, use a separate test bot and an HTTPS tunnel such as ngrok to the local server. Previews ignore updates.

```sh
curl --fail-with-body "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/setWebhook" \
  --data-urlencode "url=${APP_BASE_URL}/api/webhooks/telegram/inbound" \
  --data-urlencode "secret_token=${TELEGRAM_WEBHOOK_SECRET}" \
  --data-urlencode 'allowed_updates=["message"]'
```

### Optional private interviews

Interviews are off by default. Set `TELEGRAM_ONBOARDING_ENABLED=true` and `ANTHROPIC_API_KEY` to let people start a private interview with **Start** or a message. They can attach a PDF or DOCX CV up to 4 MiB. To use a shared invitation, set `TELEGRAM_ONBOARDING_DEFAULT_INVITE_TOKEN`. Invitations tied to an email address can't be used here.

When the interview wraps up, reaches `DM_ONBOARDING_MAX_TURNS` (1–30, default 10) or the interviewer is unavailable, the bot sends a private link to continue on the web within seven days. Sign-up and invite redemption happen on the site. The bot allows three new interviews per person per day and 60 per hour overall. It doesn't forward task replies.

Run `npm run test:telegram` against a migrated, throwaway local Postgres database. The tests use local HTTP stand-ins for Telegram and the model.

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
