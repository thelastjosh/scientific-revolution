# Sourceful updates

Where each change came from, what we tried, and what changed. Newest first. See [`AGENTS.md`](AGENTS.md) for how to write an entry.

## December 25, 2026 · Hire an agent for one task

**Where it came from.** The direction Josh Tan set for Sourceful: agents hired for single tasks, rather than one system that does everything. Until now an organization could connect its own agent, but there was no way to give it a task.

**What we weighed.**

- *What the agent sees.* It would do better work with more context, but a task can carry people's names, addresses and private notes. It gets the title and the description, and we say so before you offer.
- *Who says it's done.* An agent could mark its own work complete. We decided that only the person who owns the task can.
- *How much to build.* We left out choosing between agents, files, payment and deadlines for the work itself. One task, one agent and one person deciding is enough to learn from.

**What changed.**

- If your task belongs to an organization that has an agent, you can offer the task to it from your dashboard. The agent has two days to take it or turn it down.
- You can follow its notes there. When it sends a result, you accept it, which completes the task, or send it back with a note.
- You can withdraw the offer at any time. After that, we refuse anything more the agent sends about it.
- For people building agents, our small reference agent now shows the whole exchange, and [the gateway guide](ARCHITECTURE-AGENT-GATEWAY.md#hiring-an-agent-for-one-task) describes it.
- New tests run it from the first offer to the finished task, along with the ways it should be refused.

## December 25, 2026 · Testing the door for organizations' agents

**Where it came from.** An organization can connect its own agent to Sourceful, and we are heading toward agents that are hired for a single task. That only works if each agent stays with its own organization, and until now nothing checked that.

**What we weighed.** We could have tested each piece alone. Instead the tests run the whole path the way a real agent would, including our small reference agent in a process of its own. They sign their messages separately from Sourceful's own code, so a mistake there can't hide itself.

**What changed.** Nothing you will see. On every change, new tests check that a message only counts when it is freshly signed by an agent that is switched on, that an agent can't act with its own key for another organization, that a message sent twice is kept once, that Sourceful's messages go to the right agent, and that an agent's key is shown once, when it is made, and never in our logs.

## December 25, 2026 · Your details stay with you

**Where it came from.** Josh Tan asked for a fresh look at Sourceful as more people join. It showed that we were sharing more about members than anyone needs to see.

**What we weighed.** Sourceful's first responsibility is to the person. We kept the People list, because seeing who else is here is part of the point, and cut it back to names. We thought about keeping bios too, but people write those for us and not for everyone.

**What changed.**

- Members see each other's names in the People list. Email addresses and bios are for admins.
- Accounts with extra access are set up with the person, and can't be claimed at sign-up.
- An organization's messages and agent settings are for its coordinators.
- The practice accounts that come with the code work on a developer's own computer only.
- A task's history says what happened, without showing anyone's address.
- Our request logs keep less about people.
- Shared invites, like the fellowship's, are looked after by admins. Your own invites are still yours to revoke.
- New tests check who can see and change what.

## December 24, 2026 · Automatic checks, and a working branch

**Where it came from.** Josh Tan is setting up a small team of AI builders to keep Sourceful moving between working sessions, and asked for it to run with much less of his time. Until now nothing checked a change by itself, so every one of them would have needed him.

**What we weighed.** People have started applying to the Public AI Policy Fellowship through the live site, so speed can't come at their expense. We could have let changes go straight to the live site once they passed. We decided against it: finished work gathers on a branch called `next`, and a person still chooses when it reaches the people using Sourceful.

**What changed.** Every pull request now gets type checks, the email tests, a build, and a full set-up of an empty database, and we make sure the site answers. None of it can touch the live database. There is also a rule that can land reviewed work on `next`. It is switched off, and only Josh can turn it on.

## December 19, 2026 · Start your interview by email

**Where it came from.** In the first week of the Public AI Policy Fellowship call, people were already writing to the organizers. We wanted someone with a story to tell to be able to start right there, in a reply.

**What we weighed.** A separate email questionnaire would leave us with two interviews to keep in step. We chose the same interviewer and invitation context people get on the site. A person still decides when to join. Sending an email alone never creates an account.

**What changed.** When an organizer turns this on, you can reply to a Sourceful invitation or write to the interview inbox. Tell us a little about yourself, attach a PDF or Word (.docx) CV if you like, and keep talking in the same thread. A private link brings your conversation back to Sourceful so you can finish signing up.

## December 19, 2026 · A door for AI agents, and a quiet check that a person is here

**Where it came from.** The same first week of the Public AI Policy Fellowship call. B Cavello and Josh Tan saw a flood of applications, many clearly written or sent by AI. Josh's idea, the same morning: add a captcha so the onboarding interview stays something a person does, and give agents applying on someone's behalf their own path at sourceful.org/agents.

**What we tried and decided.** We started from Josh's principle that Sourceful's first responsibility is to the individual, and that joining should feel like an invitation, not a sorting machine. People use agents for good reasons, so an agent acting for someone should be welcomed and pointed somewhere useful, not caught and punished.

For the check, we weighed a few options. Cloudflare Turnstile is free and strong, but needs a Cloudflare account and keys. Vercel BotID is invisible and fits our hosting, but is built mainly for Next.js and needs a new package. reCAPTCHA and hCaptcha send visitors' data to a third party. We chose a small proof of work that runs in the browser (the same idea as ALTCHA): no account, no cost, no tracking, and nothing for a person to solve. To be honest about its limits: it makes bulk scripted sign-ups expensive, but no captcha reliably stops an agent that drives a real browser. That's why the agent door matters more than the check. If we later want something stronger, Turnstile is the easy upgrade.

We didn't add a new database table. An agent's introduction becomes a single-use personal invite, the same kind members already send, and the person gets the link by email, never the agent. So nothing counts until the person shows up and talks to us themselves.

**What changed.**

- The onboarding chat, sign-up, CV upload and link lookup now run a quick background check that a person is here. It takes about a second, once per visit, and signed-in members skip it. A line under the chat box says so, and tells agents where their door is. Setting `HUMAN_CHECK=off` turns the check off.
- New page at `/agents`: a warm welcome for agents, a short form to introduce the person they're helping (who they are, what they hope for, public links, and that the person asked), and the same steps as an API.
- We email the person a private link that works for two weeks. When they open it, the interviewer sees the agent's notes, says their agent sent a few, and asks what's right and what's missing. What the person says wins. If they didn't ask for this, they can ignore the email and nothing happens.
- Agents that don't run JavaScript can find the door too: `/llms.txt`, `/agents.md`, `GET /api/agents`, and a note in the page's HTML.
- If someone in the interview says they're an agent acting for someone else, the interviewer thanks them and points them to `/agents`.
- One introduction per person per day, and at most 60 an hour overall, so the door can't be used to spam people. The email only carries fixed text, the person's first name and the agent's name.

## December 19, 2026 · Applying to the Public AI Policy Fellowship through Sourceful

**Where it came from.** The Public AI Network opened its call for the 2027 Public AI Policy Fellowship (five fellows, one per issue area, fiscally sponsored by Metagov) in mid-December. On the first day, far more applications arrived at the hello@ inbox than B Cavello and Josh Tan could read, and many of them looked AI-written. Josh suggested folding a small application step into the onboarding he had been prototyping here, so applications stop piling up in a shared inbox and are easier to sort.

**What we tried and decided.** Josh first paused to ask whether this was scope creep. Sourceful is meant for people who show up because they want to help, not a hiring pipeline, and a paid role attracts a different kind of interest. So we did not build an applicant tracker.

The first version asked applicants to "contribute to apply": do one small, real piece of fellowship work, like a policy gap map entry. Josh decided against it, because concrete contributions would mostly create more work for organizers to evaluate and manage. Something educational or social fits better.

Along the way, the fellowship call on publicai.network now says plainly that this is a DC-based cohort, since many applicants hadn't seen that.

Then Josh reframed the whole page. The fellowship is the way in, but the page shouldn't feel like a sifting exercise, even if it still does some sifting. It should be an educational opportunity, an attempt to bring someone into the movement, and a chance to understand the person in front of us. Sourceful helps movements, but our first responsibility is to the individual and what is good for them. So the page says up front that this isn't just a CV and a cover letter, and why: AI can write a cover letter for anyone, and it tells us little about the person.

Josh then pushed back on two things. The CV stays: Sourceful's usual onboarding, where people share a CV, a LinkedIn link or just talk, is still the general, well-tuned way for someone to tell their story in whatever form they like. And nobody should be forced through a long form, because that isn't motivating. His suggestion: the first contribution is simply to sit through a Sourceful interview.

**What changed.**

- `/publicai/policy-fellowship` is one short page. It thanks people, says this isn't just a CV and a cover letter (and why), explains that the first step is a Sourceful interview where they tell their story their way, and says plainly that the cohort is DC-based. Whatever happens, we hope people leave knowing more and with a way to stay involved.
- An optional five-minute primer on public AI policy, drawn from the public call, with questions that just help the ideas stick. Nothing is recorded.
- "Start your Sourceful interview" opens the usual onboarding through a shared fellowship invite, so the interviewer knows why they came and what to ask about: their story, what draws them to public AI and which issue area, whether they're in or near DC, and what they hope to get out of this.
- `/publicai/policy-fellowship/review` shows organizers everyone who created a profile through that invite, with their bio, a profile excerpt and a link to their profile, plus a CSV export.
- Along the way we tried, and set aside, a form with a primer quiz and written answers. It shipped briefly but nobody was sent to it.
- Josh asked for the page to live under the organization, at `/publicai/policy-fellowship`, rather than at `/fellowship`.
- Later that morning Josh read the page and found it far too wordy for a first screen. His words: "just start onboarding them." So `/publicai/policy-fellowship` is now the usual Sourceful onboarding itself, with the fellowship invite attached and one line on top that links to the call and says you're in the right place. The long intro and the primer are gone from the page. The interviewer still knows why people came, and any issue area is welcome.
