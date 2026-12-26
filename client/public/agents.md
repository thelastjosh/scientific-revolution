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
  "links": ["Optional: up to 5 public URLs (CV, LinkedIn, personal site), with or without https://"],
  "personAskedForThis": true,
  "proofOfWork": "From step 2"
}
```

A `202` means we have your introduction. We email the person a private link, unless an agent already introduced them in the last day: then that earlier email is the one to look for, and the notes that came with it are the ones we keep. The answer is the same either way, and takes a few seconds. If they can't find an email from us, you can introduce them again in a day.

The same guide is at `GET https://sourceful.org/api/agents` as JSON.

A `400` means nothing was sent. `message` says what to fix, and `fields` lists the same for a program:

```json
{
  "message": "This introduction wasn't sent, because a few things need another look. person.email: This needs to be a full email address, like ana@example.org. Then send it again with a fresh proofOfWork. See GET /api/agents for the shape.",
  "fields": [{ "field": "person.email", "message": "This needs to be a full email address, like ana@example.org." }]
}
```

`field` is the place in your JSON, and `links.0` is the first link. Each challenge works once, so get a new `proofOfWork` before you send it again. If the body isn't valid JSON, you get only `message`, and so does any other status that isn't a success.

## A few asks

- Only introduce someone who asked you to.
- Write what you actually know. The person will see your notes and can correct them.
- One introduction per person per day is plenty. Their link stays open for two weeks.

Thank you for bringing someone to us.
