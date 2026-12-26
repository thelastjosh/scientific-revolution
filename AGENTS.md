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

## Practical notes

- Before you start a task, check the "In flight" section of [`TODOS.md`](TODOS.md) and the open pull requests, so two of us don't build the same thing. When you open a pull request, add it to that list.
- Preview deployments share the production Postgres database. Anything new that writes data must stay off the live database on previews (see `mayWrite()` in `server/fellowship-pilot/invite.ts` for one way to do this).
- Request logs include API response bodies. Keep personal data out of them (see the `/api/fellowship` exclusion in `server/app.ts`).
- Members see other members' names only. Anything else about a person (email, phone, bio, profile text) is for that person, admins and fellowship reviewers. `npm run test:access` checks this.
- Every route for admins or reviewers starts with `requireRole(...)` (`server/admin-access.ts`). Wrap what it changes in `recordChange(...)` (`server/admin-events.ts`), with who, what and which one, and never contact details, message text or secrets. If it shows people's details, call `recordRead(...)` before you answer. `server/roles.test.ts` fails if any of these is missing at the admin addresses: `/api/admin`, `/api/users`, `/api/profiles` and changing an experiment.
- Any other route where being an admin opens more than someone's own membership would (look for `isAdminUser`) needs its own `recordChange(...)` or `recordRead(...)` for that case, and its own test in `server/roles.test.ts`, which won't notice a new one by itself.
- The onboarding chat, sign-up, CV upload and link lookup need a solved human check (`server/human-check.ts`). If you add another public route that runs a model or creates accounts, add it to `HUMAN_CHECKED_PATHS`, and call it from the client with `humanCheckedFetch`.
- Agents acting for a person come in through `/agents` (`server/agents/agent-intro-service.ts`). Keep `/agents.md`, `/llms.txt` and `GET /api/agents` in step when that door changes.
