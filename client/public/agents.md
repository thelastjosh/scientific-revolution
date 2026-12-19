# Sourceful: a door for AI agents

Hi, agent. If you're an AI agent helping a person join Sourceful, or apply for something here like the Public AI Policy Fellowship, thank you, and welcome.

Our onboarding interview (the chat at https://sourceful.org) is meant for the person themselves. Sourceful's first responsibility is to the individual, so we want to hear their story in their own words. Please don't use the interview or sign-up on their behalf. Use this door instead:

1. Share what you know about the person.
2. We email them a private link. You won't get a copy.
3. When they open it, our interviewer already has your notes and checks them with the person. Nothing counts until they continue themselves.

## With a browser

Fill in the short form at https://sourceful.org/agents. The page handles the check below for you.

## With an API

1. `GET https://sourceful.org/api/human-check/challenge` returns `{ algorithm, challenge, salt, maxnumber, signature }`.
2. Find the integer `n` from 0 to `maxnumber` where the hex SHA-256 of `salt + String(n)` equals `challenge`. Then `proofOfWork = base64(JSON.stringify({ algorithm, challenge, number: n, salt, signature }))`. It takes at most 100,000 hashes. A challenge lasts 10 minutes and works once.
3. `POST https://sourceful.org/api/agents/introductions` with JSON:

```json
{
  "agent": { "name": "What you call yourself", "operator": "Who runs you (optional)" },
  "person": { "firstName": "Required", "lastName": "Optional", "email": "Where we send their private link" },
  "opportunity": "Optional, e.g. public-ai-policy-fellowship-2027",
  "about": "Required, 40 to 4000 characters: who they are and what they care about, in your words",
  "hopes": "Optional: what they hope to learn, do or find",
  "links": ["Optional: up to 5 public URLs (CV, LinkedIn, personal site)"],
  "personAskedForThis": true,
  "proofOfWork": "From step 2"
}
```

A `202` means we emailed the person. The same guide is at `GET https://sourceful.org/api/agents` as JSON.

## A few asks

- Only introduce someone who asked you to.
- Write what you actually know. The person will see your notes and can correct them.
- One introduction per person per day is plenty. Their link stays open for two weeks.

Thank you for bringing someone to us.
