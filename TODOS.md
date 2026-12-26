# TODOs

Current backlog after the Pathway A agentic dashboard rebuild.

---

## 1. External delivery adapters

**Goal:** Move from metadata-only channel support to live delivery adapters.

**Note:** Federated org agent registry, canonical comms timeline, and hub↔agent contracts are in [ARCHITECTURE-AGENT-GATEWAY.md](ARCHITECTURE-AGENT-GATEWAY.md) (implemented). Task **open** handoff plus **Resend inbound** replies are wired (see README env vars). **Telegram outbound** (connector registry, handoff, admin/user test) is wired via `channel_credentials` + `TELEGRAM_BOT_TOKEN`; additional providers remain below.

**Scope**
- Gmail/Outlook send + status webhooks.
- Slack/Teams DM delivery + thread updates.
- Retry queue, dead-letter handling, and visibility in admin task pipeline.

---

## 1b. Telegram connect flow

**Done.** In **Connectors**, choose **Connect Telegram** and tap **Start** in the bot. The dashboard shows **Waiting for Telegram…** until the bot confirms the private chat, then **Connected**. You can send a test, reconnect or disconnect. Each signed link works once within ten minutes. A fresh link replaces the old one.

[Bot and webhook setup](README.md#connectors-telegram) also covers local testing and optional private interviews with a CV and a seven-day link to finish on the web. Interviews are off by default.

**Still out of scope.** Replying to tasks through Telegram and retrying failed sends.

---

## 2. Workspace extraction quality

**Goal:** Improve raw-doc task extraction quality and editing ergonomics.

**Done:** `server/task-extraction.ts` finds tasks with plain rules (no model). Each one has a title, the context around it, who and by when if the document says so, the lines it came from, how sure we are, and why. A document with no tasks says so. `server/task-extraction.test.ts` counts found, missed and wrong on made-up documents and fails if that gets worse. The task pane lists every task found, with its confidence, reason and source lines. Each can be edited, kept or left out, and the kept ones are created together (`client/src/features/dashboard/task-choices.ts`, tested in `server/task-choices.test.ts`).

**Left**
- Choosing tasks from the chat as well. Only the task pane does it today.
- Things the rules can't read yet: tables, "Ana told Bo she will ...", and tasks in languages other than English.
- "You need to ..." and "you must ..." can be general advice ("you need to show your ticket at the door"). Without a name, a deadline ("by Friday") or "send me", it comes back as low, so it starts unticked. When it opens with "if", "when" or "to", we leave it out, so a real task written that way is missed.
- "Pia, you need to ..." takes any capitalised word before the comma for a name, apart from a list of common openers, so "Forms, you need to sign them" is for "Forms". Without a comma, it only counts for people we know from the rest of the document.
- Some personal news still comes back as a task ("Ana said she will visit her mum"). Time off, holidays, getting married, and starting or finishing work or school on a date stay out. "Start work in the garden" and "Ana will start work on Monday" could be either, so they start unticked.
- "Ana said she will take Friday off and send the slides on Monday" gives "Send the slides on Monday", unticked, because what follows time off is often personal too. If anything else in the line isn't plainly about when or why ("with Bo to run the stall", "the slides to be sent by Bo"), the whole line comes back, unticked and without an owner. So does a reason we don't know ("because of the marathon"). That also holds when we find another job in the sentence, and for a question ("who will cover the desk?").
- Beside time off, a job made only of everyday words is kept when someone "will" do it to the course, the house, the school or the like ("but will attend the course on Monday"). Others can still be missed ("and will look after the kids"). So can one after a semicolon or full stop ("Ana will take Friday off; the slides need sending"), because "the slides need sending" isn't read on its own either.
- "We agreed Ana will send the slides", without "that", isn't read for any job, so a job beside her time off is missed there too. So is "the school needs a visit" beside time off, because those are all everyday words.
- Under "Action:" or a checkbox, "Ana will take a holiday" is still listed, but without Ana as the owner.
- "Ana said he will ..." names Ana, even when "he" is someone from the sentence before.
- Names that only turn up once, at the end or in front of something that isn't a verb ("Leaflets (Ana)", "Ana: leaflets"). They stay in the title, because "Kitchen: tiles" looks the same.
- Lists without bullets that are split into groups by a blank line or a heading in capitals: only the first group is read as a list. "Need a third first aider" as a plain bullet isn't read either.
- Short text that was wrapped just before a capital letter is read as two lines under a to-do heading. Two "can we ..." lines in a row are read as one.
- Titles that lean on the sentence before ("Dig it out"). The description has the full text.
- Decide whether a model should have a second look when the rules find little or are unsure.

---

## 3. Admin roles

**Where it stands:** Access belongs to an account, not a shared password. `users.role` is `member`, `reviewer` (reads the fellowship list) or `admin`. Every admin route goes through `requireRole` in `server/admin-access.ts`, and `server/admin-events.ts` keeps a record in `admin_events` of what admins change and when someone reads people's details. Admins read it in the Record tab of the admin page (`server/routes/record-routes.ts`). `server/roles.test.ts` checks both.

**Done:** admins give and take away roles in the Roles tab of the admin page (`server/routes/role-routes.ts`). Nobody can change their own, so there is always an admin left. Someone who has access through an address list is shown that way.

**What's left**
- retire the address lists in `server/admin-access.ts` and `FELLOWSHIP_REVIEWER_EMAILS` once those accounts carry their role. The Roles tab shows who is still on a list. Another admin has to give them the role, because nobody can change their own.
