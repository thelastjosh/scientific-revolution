# Working on Sourceful

Notes for agents (and people) making changes to Sourceful. They apply to code, copy, docs, commit messages and pull requests.

## Build in public: record where each change came from

Every new feature or significant update gets an entry in [`CHANGELOG.md`](CHANGELOG.md), in the same pull request. Each entry says:

- **Where it came from:** the real situation that prompted it, and the people involved. For example, "came out of the first week of the Public AI Policy Fellowship call."
- **What we tried and decided:** including ideas we dropped and why, so others can learn from the path, not just the result.
- **What changed:** in plain words, for someone who doesn't read code.

Conversations with Josh about Sourceful count as input too. After each working session, condense the discussion and the decisions into the entry: what was asked, what was weighed, what was decided and why.

Put the same short provenance in the pull request description. Keep private details out: no applicant data, no quotes from private channels, nothing someone shared in confidence.

## Use a warm voice, and name the people

Write everything at Sourceful, from interface copy to commit messages, the way a friendly colleague would: warm, plain and direct. Credit the people whose work, questions or feedback shaped a change, by name, when they are comfortable being named.

## Agents are hired, not merged into one system

Sourceful is built so that different agents can come in and be "hired" to operate particular tasks, much as people are. Josh's agent Moira is one example. We'd rather have many agents, each with its own name, inbox and track record, than one monolithic system that automates everything.

In practice:

- Keep what Sourceful itself says (the onboarding interviewer, invitations, notices) on Sourceful's own addresses, and keep a hired agent's work under that agent's own identity, so people can always tell who they're talking to.
- Don't hard-wire one agent's inbox or account into the platform. When a task needs an agent, route it to the agent hired for that task (see section 8 of [`SPECIFICATION.md`](SPECIFICATION.md) and [`ARCHITECTURE-AGENT-GATEWAY.md`](ARCHITECTURE-AGENT-GATEWAY.md)).

## Practical notes

- Preview deployments share the production Postgres database. Anything new that writes data must stay off the live database on previews (see `mayWrite()` in `server/fellowship-pilot/invite.ts` for one way to do this).
- Request logs include API response bodies. Keep personal data out of them (see the `/api/fellowship` exclusion in `server/app.ts`).
- The onboarding chat, sign-up, CV upload and link lookup need a solved human check (`server/human-check.ts`). If you add another public route that runs a model or creates accounts, add it to `HUMAN_CHECKED_PATHS`, and call it from the client with `humanCheckedFetch`.
- Agents acting for a person come in through `/agents` (`server/agents/agent-intro-service.ts`). Keep `/agents.md`, `/llms.txt` and `GET /api/agents` in step when that door changes.
