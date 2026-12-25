/**
 * Does pasting a document find the tasks in it? No database, no network, no model.
 *
 * Each made-up document says which tasks a careful reader would pick out. We count what was found,
 * missed and wrong, print it, and fail when it gets worse. The known gaps are written down as they
 * are: if you close one, lower its number here.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_EXTRACTED_TASKS, draftFromDocument, extractTasks } from "./task-extraction";

type Expected = { title: string; who?: string | null; due?: string | null; lines?: number[] };
type Sample = { name: string; text: string; tasks: Expected[]; missed?: number; wrong?: number };

const SAMPLES: Sample[] = [
  {
    name: "meeting notes",
    text: `# Community garden planning, 3 December

Attendees: Amara Obi, Luis Ferreira, Tomas (chair), Wren

## Agenda
- Review last season
- Agree the spring budget
- Open day

## Discussion
The beds did well last season and we had 42 volunteers in total.
Luis walked us through the budget. Seeds cost more than expected, but the
water bill was lower.
We agreed that Amara will write to the council about the water meter
before the end of January.
Wren will be away in February.
- Compost delivery arrived on Monday
- 14 plots are taken, 3 are free
- Open day is on 12 April

## Next steps
1. Luis to send the revised budget to everyone by Friday
2. Book the hall for the open day (Wren)
3. Tomas and Amara to draw up a rota for watering, including the
   school holidays and both bank holiday weekends
4. New signs for the gate
- [x] Order the bulbs
- [ ] Return the borrowed rotavator

## Decisions
- We keep the plot fee at 30 a year

Action: Luis to send revised budget to everyone`,
    tasks: [
      { title: "Write to the council about the water meter before the end of January", who: "Amara", due: "end of January", lines: [14, 15] },
      { title: "Send the revised budget to everyone by Friday", who: "Luis", due: "Friday", lines: [22, 33] },
      { title: "Book the hall for the open day (Wren)", who: "Wren", due: null, lines: [23] },
      { title: "Draw up a rota for watering, including the school holidays and both bank holiday weekends", who: "Tomas and Amara", lines: [24, 25] },
      { title: "New signs for the gate", who: null, lines: [26] },
      { title: "Return the borrowed rotavator", who: null, lines: [28] },
    ],
  },
  {
    name: "email thread",
    text: `From: Nadia Rahman <nadia@example.org>
To: Ben Okafor <ben@example.org>
Cc: Ines <ines@example.org>
Date: Tue, 2 Dec 2026 09:14
Subject: Re: Workshop in March

Hi Ben,

Thanks for the draft programme, it looks great. Could you please send me the final list of
speakers by Thursday? I'll book the venue tomorrow.

Please find attached the floor plan. Ines, can you check the wheelchair access with the
venue?

Let me know if you have any questions.

Best,
Nadia

Nadia Rahman
Programme Lead | Example Trust
+1 555 0100

On Mon, 1 Dec 2026 at 17:02, Ben Okafor <ben@example.org> wrote:
> Hi Nadia,
> Please review the draft programme.
> - Send comments to me
> - Book the venue
>
> Ben

From: Ben Okafor <ben@example.org>
Sent: Monday, 1 December 2026 12:00
Subject: Workshop in March

Hi both,

The workshop is confirmed for 14 March. We have 30 places and 12 people have signed up.
Don't forget to submit your travel claims before 20 December.

Kind regards,
Ben
Sent from my phone`,
    tasks: [
      { title: "Send me the final list of speakers by Thursday", who: null, due: "Thursday", lines: [9, 10] },
      { title: "Book the venue tomorrow", who: "Nadia Rahman", due: "tomorrow", lines: [10] },
      { title: "Check the wheelchair access with the venue", who: "Ines", lines: [12, 13] },
      { title: "Submit your travel claims before 20 December", who: null, due: "20 December", lines: [39] },
    ],
  },
  {
    name: "transcript",
    text: `Weekly call

[00:00:04] Mei: Hi everyone, can you hear me?
[00:00:07] Jonas: Yes, all good.
[00:00:15] Mei: Great. So the survey closed on Sunday and we got 212 answers.
[00:00:31] Jonas: That's more than last year. I’ll clean the data and share the spreadsheet by Wednesday.
[00:00:44] Mei: Perfect. Will the charts be ready for the board?
[00:00:49] Jonas: They should be, yeah.
[00:00:58] Mei: OK. Priti, can you draft the summary for the website?
[00:01:05] Priti: Sure. I can also translate it into Spanish if that helps.
[00:01:12] Mei: Yes please. And I need to call the printer about the posters, I'll do that today.
[00:01:20] Jonas: We should ask Dele to look at the numbers before we publish anything.
[00:01:31] Mei: Good idea. Anything else? No? Then see you next week.
[00:01:36] Priti: Bye!`,
    tasks: [
      { title: "Clean the data and share the spreadsheet by Wednesday", who: "Jonas", due: "Wednesday", lines: [6] },
      { title: "Draft the summary for the website", who: "Priti", lines: [9] },
      { title: "Translate it into Spanish if that helps", who: "Priti", lines: [10] },
      { title: "Call the printer about the posters", who: "Mei", due: "today", lines: [11] },
      { title: "Ask Dele to look at the numbers before we publish anything", who: null, lines: [12] },
    ],
  },
  {
    name: "project plan",
    text: `PROJECT PLAN: NEW MEMBER GUIDE

Overview
The guide helps new members find their way in the first month. It will be a short website with a printed version.

Goals
- Make joining feel easy
- Answer the ten questions we hear most

Timeline
- Phase 1 runs from January to February
- Phase 2 will include translations

1. Content
   - Collect the ten most common questions by 15 January
   - Write first drafts
     - keep each answer under 200 words
   - Edit drafts for plain language (owner: Hana)

2. Design
   - TODO: choose a typeface that works in print and on screen
   - Sketch three layouts
   - Budget is 2,000 for design

3. Launch
   * Hana: write the announcement
   * Email the announcement to members before 1 March
   * ~~Print posters~~

To do:
Set up the website
Test it with five new members`,
    tasks: [
      { title: "Collect the ten most common questions by 15 January", due: "15 January", lines: [15] },
      { title: "Write first drafts", lines: [16, 17] },
      { title: "Edit drafts for plain language (owner: Hana)", who: "Hana", lines: [18] },
      { title: "Choose a typeface that works in print and on screen", who: null, lines: [21] },
      { title: "Sketch three layouts", lines: [22] },
      { title: "Write the announcement", who: "Hana", lines: [26] },
      { title: "Email the announcement to members before 1 March", due: "1 March", lines: [27] },
      { title: "Set up the website", lines: [31] },
      { title: "Test it with five new members", lines: [32] },
    ],
  },
  {
    name: "steering notes, loosely typed",
    text: `Notes from today's steering call (Friday):

Present - Grace, Mark, Ngozi, Will

1) Office move
Mark reported that the lease is signed. We need to give notice on the old place by 31 Jan. Will is going to ask the landlord for a copy of the inventory.

2) Hiring
We interviewed four people. Grace to make an offer to the first choice, and Ngozi will let the others know once it is accepted.
Nobody has heard back about the contract template; Grace said she will chase them.

3) Website
Decided not to redesign this year. Ngozi won't be updating the old pages.
Mark: could we get a quote anyway?

Actions:
MARK
 • Ask for a quote
 • Cancel the cleaner (from 1 Feb)
GRACE
 • Offer letter
WILL
 • Inventory

Next meeting on 16 January.`,
    tasks: [
      { title: "Give notice on the old place by 31 Jan", who: null, due: "31 Jan", lines: [6] },
      { title: "Ask the landlord for a copy of the inventory", who: "Will", lines: [6] },
      { title: "Make an offer to the first choice", who: "Grace", lines: [9] },
      { title: "Let the others know once it is accepted", who: "Ngozi", lines: [9] },
      // "Grace said she will" isn't read yet.
      { title: "Chase them", who: "Grace" },
      { title: "Ask for a quote", who: "MARK", lines: [18] },
      { title: "Cancel the cleaner (from 1 Feb)", who: "MARK", lines: [19] },
      { title: "Offer letter", who: "GRACE", lines: [21] },
      { title: "Inventory", who: "WILL", lines: [23] },
    ],
    missed: 1,
  },
  {
    name: "recorded call",
    text: `Elena Ruiz  0:03
Morning! Let's get started. Did everyone see the agenda?

David Kim  0:09
Yep. So I finished the wireframes yesterday, and I'm going to share them with the group this afternoon.

Elena Ruiz  0:21
Amazing. David will you also check in with legal? I think we need to update the privacy notice before launch.

Sofia Marin  0:41
I can take the privacy notice. It should be simple. Elena, could you forward me the old version?

Elena Ruiz  0:50
I'll send it right after this call. Oh, and someone needs to book the usability sessions; I won't have time.

Sofia Marin  1:02
If we get the room, I'll run them next week.`,
    tasks: [
      { title: "Share them with the group this afternoon", who: "David Kim", due: "this afternoon", lines: [5] },
      { title: "Check in with legal", who: "David", lines: [8] },
      { title: "Update the privacy notice before launch", who: null, lines: [8] },
      { title: "Take the privacy notice", who: "Sofia Marin", lines: [11] },
      { title: "Forward me the old version", who: "Elena", lines: [11] },
      { title: "Send it right after this call", who: "Elena Ruiz", lines: [14] },
      { title: "Book the usability sessions", who: null, lines: [14] },
      { title: "Run them next week", who: "Sofia Marin", due: "next week", lines: [17] },
    ],
  },
  {
    name: "news with a few asks",
    text: `Hey team,

The new site went live on Tuesday and traffic has doubled. Big thanks to everyone who helped!

A few things I need from you before the end of the month:

- Update your bio on the team page
- Send me a photo (at least 800px wide)
- Password reset: if you can't log in, please email support@example.org

@lena can you double-check the donation form? It was failing for two people last week.
We still need someone to write the release notes.

The analytics report needs to be shared with the funders by 30 November.

FYI:
- The old site stays up until January
- Plan B is to roll back

Cheers,
Marcus
--
Marcus Bell
Head of Digital, Example Org
Please consider the environment before printing this email.`,
    tasks: [
      { title: "Update your bio on the team page", lines: [7] },
      { title: "Send me a photo (at least 800px wide)", lines: [8] },
      { title: "Double-check the donation form", who: "lena", lines: [11] },
      { title: "Write the release notes", who: null, lines: [12] },
      { title: "The analytics report needs to be shared with the funders by 30 November", due: "30 November", lines: [14] },
    ],
    // A tip for people who are locked out reads like a request. It comes back as low.
    wrong: 1,
  },
  // The next two were written after the rules, to see how they do on something new.
  {
    name: "trustees' minutes",
    text: `Trustees meeting 12/11
In attendance: Bridget, Kwame, Lars, Yoko

1. Accounts
Kwame presented the accounts to the end of October. Surplus of £1,200. Auditor has asked for the lease, Kwame to dig it out.
Lars suggested moving the reserves to a savings account. Agreed in principle, Lars to bring options to January.

2. Safeguarding
Policy is due for renewal. Bridget will update it and circulate for comments before Christmas.
ACTION: all trustees to complete online training by end Jan

3. Events
- Quiz night made £640 - thank you Yoko!
- Summer fair: need a new venue. Yoko has two leads and will report back.
- Bunting still in Lars's garage

AOB: Kwame asked whether we should join the local network. Everyone in favour. Bridget to sign us up.

Date of next meeting: 14 January`,
    tasks: [
      { title: "Dig it out", who: "Kwame", lines: [5] },
      { title: "Bring options to January", who: "Lars", lines: [6] },
      { title: "Update it and circulate for comments before Christmas", who: "Bridget", lines: [9] },
      { title: "Complete online training by end Jan", who: null, lines: [10] },
      { title: "Report back", who: "Yoko", lines: [14] },
      { title: "Sign us up", who: "Bridget", lines: [17] },
    ],
  },
  {
    name: "handover email",
    text: `Subject: Handover while I'm away

Hi Imani,

I'm off from Monday for two weeks. Here's where things stand:

Funder report – nearly there. You just need to add the photos and press send. Deadline is 18 December.
Payroll – all done, nothing needed.
Partner survey – please send a reminder on Wednesday, the text is in the shared folder.

If Oskar rings about the van, tell him it's booked in for the 9th.

Things I'd love you to do if there's time:
* have a look at the draft leaflet
* chase Oskar for his mileage
* think about names for the new room

You can reach me on my mobile in an emergency. Please don't water the cactus!

Thanks so much,
Freja

Freja Holm | Operations | she/her`,
    tasks: [
      // "You just need to" is as often advice as a task, so we leave it out for now.
      { title: "Add the photos and press send", due: "18 December" },
      { title: "Send a reminder on Wednesday, the text is in the shared folder", due: "Wednesday", lines: [9] },
      { title: "Have a look at the draft leaflet" },
      { title: "Chase Oskar for his mileage", who: null, lines: [15] },
      { title: "Think about names for the new room", lines: [16] },
    ],
    missed: 2,
  },
  {
    name: "no tasks",
    text: `Minutes of the reading group, autumn term

Present: Aoife, Karim, Lotte

We talked about the second half of the book. Karim liked the chapter on rivers more than the
one on cities, and Lotte thought the ending was rushed.

Highlights:
- The author grew up near the coast
- Three of the essays were first published in 1998
- Review copies went to twelve libraries
- Support from the local library was generous

Action required: none

The library will be closed over the holidays. The next meeting is on 14 January at 7 pm.
Registration will open in spring. It was a lovely evening, thanks to Aoife for the soup.`,
    tasks: [],
  },
];

for (const sample of SAMPLES) {
  test(`finds the tasks in: ${sample.name}`, (t) => {
    const { tasks } = extractTasks(sample.text);
    const lines = sample.text.split("\n");
    const left = [...tasks];
    const missed: string[] = [];
    for (const expected of sample.tasks) {
      const at = left.findIndex((task) => task.title === expected.title);
      if (at < 0) { missed.push(expected.title); continue; }
      const [task] = left.splice(at, 1);
      if (expected.who !== undefined) assert.equal(task!.assignee, expected.who, `who: ${task!.title}`);
      if (expected.due !== undefined) assert.equal(task!.due, expected.due, `by when: ${task!.title}`);
      if (expected.lines) assert.deepEqual(task!.sourceLines, expected.lines, `lines: ${task!.title}`);
      // The lines we point at really hold the task.
      const source = task!.sourceLines.map((n) => lines[n - 1]).join(" ").toLowerCase();
      assert.ok(source.includes(task!.title.split(" ")[0]!.toLowerCase()), `source: ${task!.title}`);
    }
    const wrong = left.map((task) => task.title);
    t.diagnostic(`${sample.name}: ${sample.tasks.length - missed.length} found, ${missed.length} missed, ${wrong.length} wrong`);
    for (const title of missed) t.diagnostic(`  missed: ${title}`);
    for (const title of wrong) t.diagnostic(`  wrong: ${title}`);
    assert.ok(missed.length <= (sample.missed ?? 0), `missed: ${missed.join(" / ")}`);
    assert.ok(wrong.length <= (sample.wrong ?? 0), `wrong: ${wrong.join(" / ")}`);
    if (sample.wrong) assert.ok(left.every((task) => task.confidence === "low"), "a wrong guess should at least be unsure");
  });
}

const only = (text: string) => {
  const { tasks } = extractTasks(text);
  assert.equal(tasks.length, 1, `${text}\n${JSON.stringify(tasks, null, 1)}`);
  return tasks[0]!;
};

test("says how sure it is, and why", () => {
  const box = only("- [ ] Water the plants");
  assert.equal(box.confidence, "high");
  assert.match(box.reason, /unticked checkbox/);
  assert.match(only("TODO: water the plants").reason, /marked “TODO”/);
  const listed = only("Next steps\n- Seating plan");
  assert.equal(listed.confidence, "medium");
  assert.match(listed.reason, /listed under “Next steps”/);
  assert.equal(only("- Priya to send the slides").confidence, "high");
  assert.equal(only("- Send the slides").confidence, "medium");
  const unsure = only("We should send the slides.");
  assert.equal(unsure.confidence, "low");
  assert.match(unsure.reason, /isn't settled/);
});

test("the description carries what the title leaves out", () => {
  const long = `Write to every member who joined before the move ${"and ask how it went ".repeat(8)}by 3 March`;
  const task = only(`Notes\n\n## Next steps\n### Members\n- [ ] ${long}\n  - use the short form\n`);
  assert.ok(task.title.length <= 120 && task.title.endsWith("…"));
  assert.equal(task.due, "3 March");
  assert.ok(task.description.includes(long), "the whole text");
  assert.ok(task.description.includes("- use the short form"));
  assert.ok(task.description.includes("Under: Next steps > Members"));
  assert.ok(task.description.includes("By when: 3 March"));
  assert.ok(task.description.includes("From lines 5 to 6 of the document."));

  const said = only("Ana: Hello.\nBo: Hi.\nAna: Bo, can you book the room?\nBo: Fine.");
  assert.equal(said.assignee, "Bo");
  assert.ok(said.description.includes("Said by: Ana"));
});

test("leaves out what isn't a task", () => {
  for (const text of [
    "- [x] Send the slides",
    "☑ Send the slides",
    "- ~~Send the slides~~",
    "- Send the slides (done)",
    "> - [ ] Send the slides",
    "## Send the newsletter",
    "Out of scope\n- Send the slides",
    "What we did\n- Send the slides",
    "- The slides are ready",
    "- Review went well",
    "Sam won't send the slides.",
    "The shop will open on Monday.",
    "Task force - meets on Mondays",
    "Next steps: none",
    "Please find attached the slides.",
    "Please don't hesitate to contact us.",
    "How to join\n1. Fill in the form\n2. Send it to us",
    "   \n\t\n",
    "",
  ]) assert.deepEqual(extractTasks(text).tasks, [], text);
});

test("the same task twice is one, the same words for two people or two projects are two", () => {
  const twice = only("I'll send the slides by Friday.\n\nActions:\n- Send slides");
  assert.deepEqual(twice.sourceLines, [1, 4]);
  assert.equal(twice.confidence, "high");
  assert.equal(twice.due, "Friday");
  assert.equal(extractTasks("- Ana to review the plan\n- Bo to review the plan").tasks.length, 2);
  assert.equal(extractTasks("Website\n- [ ] Write tests\n\nNewsletter\n- [ ] Write tests").tasks.length, 2);
});

test("line numbers hold for Windows and old Mac line endings", () => {
  assert.deepEqual(only("Hello\r\n\r\n- [ ] Send the slides\r\n").sourceLines, [3]);
  assert.deepEqual(only("Hello\r\r- [ ] Send the slides").sourceLines, [3]);
});

test("a document with no tasks gets a kind answer the dashboard can show", () => {
  const draft = draftFromDocument("The weather was lovely and we all went home happy.");
  assert.deepEqual(draft.extractedTasks, []);
  assert.equal(draft.totalFound, 0);
  assert.equal(draft.truncated, false);
  assert.ok(draft.title && draft.description, "a dashboard from before this change shows these two");
  assert.match(draft.notice!, /didn't spot anything to do/);
});

test("the draft is the clearest task, and every task keeps a title and description", () => {
  const draft = draftFromDocument("We should repaint the hall.\n\nTODO: fix the door\n- Send the slides");
  assert.equal(draft.title, "Fix the door");
  assert.match(draft.description, /TODO: fix the door\nFrom line 3 of the document\./);
  assert.deepEqual(draft.extractedTasks.map((t) => t.title), ["Repaint the hall", "Fix the door", "Send the slides"]);
  assert.ok(draft.extractedTasks.every((t) => t.title && t.description));
  assert.equal(draft.notice, null);
});

test("a very long list is cut to the clearest tasks, and says so", () => {
  const maybe = Array.from({ length: 60 }, (_, i) => `- Send letter ${i}`);
  const draft = draftFromDocument([...maybe, "- [ ] Lock the door"].join("\n"));
  assert.equal(draft.extractedTasks.length, MAX_EXTRACTED_TASKS);
  assert.equal(draft.totalFound, 61);
  assert.equal(draft.truncated, true);
  assert.match(draft.notice!, /found 61 tasks and kept the 50 clearest/);
  assert.equal(draft.extractedTasks.at(-1)!.title, "Lock the door", "the clear one at the end survives");
});

test("50,000 awkward characters stay quick, whatever they are", (t) => {
  const pieces = [
    "a", "A", "#", "-", "*", " ", "\n", "\t", "\r", "(", "[", "@", "~", "`", "**", "=\n", ">", "<a", "[a](",
    "A ", "Aa ", "Aa, ", "Aa and ", "Aa:\n", "Aa: x\n", "Aa - ", "- a\n", "- a:\n", "- [ ] a\n", "- Send x\n", "A.\n",
    "; ", ". ", "TODO: ", "TODO ", "TODO: a\n", "action (a) ", "by the ", "by 1 ", "on Mon ", "1/1/", "Jan 1 ",
    "end of the ", "1:11 ", "please ", "I'll do ", "I will send ", "Aa will ", "Aa to send x and ", "the team ",
    "need to ", "'", "’ll", "On a wrote:", "On ", "From: ", "Best,\n", "Attendees: Aa,", "owner: ", "\u200b", "\u00a0", "😀",
  ];
  const starts = ["", "- ", "Next steps:\n", "TODO: ", "Attendees: "];
  let slowest = { ms: 0, name: "" };
  const time = (name: string, text: string) => {
    const began = performance.now();
    const draft = draftFromDocument(text);
    const ms = performance.now() - began;
    if (ms > slowest.ms) slowest = { ms, name };
    assert.ok(draft.extractedTasks.length <= MAX_EXTRACTED_TASKS);
    // What the task form accepts: titles up to 200 characters, descriptions up to 10,000.
    for (const task of draft.extractedTasks) {
      assert.ok(task.title.length > 0 && task.title.length <= 120, name);
      assert.ok(task.description.length > 0 && task.description.length < 10_000, name);
    }
  };
  for (const piece of pieces) {
    for (const start of starts) {
      const body = start + piece.repeat(Math.ceil(50_000 / piece.length));
      time(JSON.stringify(start + piece), `${body.slice(0, 49_990)} x!`);
    }
  }
  let staircase = "";
  for (let i = 0; staircase.length < 50_000; i += 1) staircase += `${" ".repeat(i)}- a\n`;
  time("staircase", staircase);
  t.diagnostic(`slowest: ${Math.round(slowest.ms)} ms for ${slowest.name}`);
  // About 200 ms on a laptop. A pattern that blows up takes minutes, so this leaves room for a slow machine.
  assert.ok(slowest.ms < 3_000, `${slowest.name} took ${Math.round(slowest.ms)} ms`);
});
