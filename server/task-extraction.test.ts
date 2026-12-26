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

type Expected = { title: string; who?: string | null; due?: string | null; lines?: number[]; sure?: string };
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
      { title: "Chase them", who: "Grace", lines: [10] },
      { title: "Ask for a quote", who: "MARK", lines: [18] },
      { title: "Cancel the cleaner (from 1 Feb)", who: "MARK", lines: [19] },
      { title: "Offer letter", who: "GRACE", lines: [21] },
      { title: "Inventory", who: "WILL", lines: [23] },
    ],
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
      { title: "Add the photos and press send", due: "18 December", lines: [7], sure: "low" },
      { title: "Send a reminder on Wednesday, the text is in the shared folder", due: "Wednesday", lines: [9] },
      { title: "Have a look at the draft leaflet", who: null, lines: [14] },
      { title: "Chase Oskar for his mileage", who: null, lines: [15] },
      { title: "Think about names for the new room", lines: [16] },
    ],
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
  // These came from a careful second reading, which asked what else people paste.
  {
    name: "labels with a name behind them",
    text: `Action - Sam: file the accounts by Friday
TODO - Priya: posters
Action – Bo Lee: chase the printer
To do (Marta): seating plan
Action needed: sign the lease
Action point 3: Ola to write to the donors
Action required: none`,
    tasks: [
      { title: "File the accounts by Friday", who: "Sam", due: "Friday", lines: [1], sure: "high" },
      { title: "Posters", who: "Priya", lines: [2], sure: "high" },
      { title: "Chase the printer", who: "Bo Lee", lines: [3] },
      { title: "Seating plan", who: "Marta", lines: [4] },
      { title: "Sign the lease", who: null, lines: [5] },
      { title: "Write to the donors", who: "Ola", lines: [6] },
    ],
  },
  {
    name: "a list that doesn't sound like tasks",
    text: `Action items
- Website is down, ask the host why
- Follow-up for the grant
- Agenda
- FAQ
- Links to the tile samples
- Completed forms to HR
- Dropped kerb application
- Booked the hall
- Done: skip hire
- Cancelled
- Send the slides - done
- Next meeting on 12 January
- Goals for the open day
  - ask the volunteers
- Done:
  - Order mugs`,
    tasks: [
      { title: "Website is down, ask the host why", lines: [2], sure: "low" },
      { title: "Follow-up for the grant", lines: [3], sure: "medium" },
      { title: "Agenda", lines: [4] },
      { title: "FAQ", lines: [5] },
      { title: "Links to the tile samples", lines: [6] },
      { title: "Completed forms to HR", lines: [7] },
      { title: "Dropped kerb application", lines: [8] },
      { title: "Booked the hall", lines: [9], sure: "low" },
      { title: "Ask the volunteers", lines: [15] },
    ],
  },
  {
    name: "headings with a date or a topic",
    text: `Action items: 12 Dec
- Posters

Next steps - January
- Seating plan

Next steps, week of 14 December
- Raffle prizes

## Action items: website
- Hosting

✅ Action items
- New logo

ACTION ITEMS - KITCHEN
- Tiles

**Tasks: spring fair**
- Stalls

Follow-ups: newsletter
- Mailing list

## After the launch - next steps
- Blog post

## To do next
- Header image

## Completed tasks
- Old banner

Todo: Friday
- Milk

TODO: mugs
- [ ] Teapot`,
    tasks: [
      { title: "Posters", due: null, lines: [2], sure: "medium" },
      { title: "Seating plan", lines: [5] },
      { title: "Raffle prizes", lines: [8] },
      { title: "Hosting", lines: [11] },
      { title: "New logo", lines: [14] },
      { title: "Tiles", lines: [17] },
      { title: "Stalls", lines: [20] },
      { title: "Mailing list", lines: [23] },
      { title: "Blog post", lines: [26] },
      { title: "Header image", lines: [29] },
      { title: "Milk", lines: [35] },
      { title: "Mugs", lines: [37] },
      { title: "Teapot", lines: [38] },
    ],
  },
  {
    name: "one thing on each line",
    text: `Sam will send the signed copy to the landlord before the holidays
Bo will ask the bank about the deposit and let us all know
The new terms are fine and everyone was happy to go ahead with
Dana, who will look after the garden from the spring onwards

Next steps:
Send the signed copy to the landlord before the holidays start
Ask the bank about the deposit and let everyone in the group know
Book the hall
chairs from the school

things to do:
email the printer about posters
book the van
raffle prizes`,
    tasks: [
      { title: "Send the signed copy to the landlord before the holidays", who: "Sam", lines: [1] },
      { title: "Ask the bank about the deposit and let us all know", who: "Bo", lines: [2] },
      { title: "Send the signed copy to the landlord before the holidays start", who: null, lines: [7] },
      { title: "Ask the bank about the deposit and let everyone in the group know", lines: [8] },
      { title: "Book the hall", lines: [9] },
      { title: "Chairs from the school", lines: [10], sure: "low" },
      { title: "Email the printer about posters", lines: [13] },
      { title: "Book the van", lines: [14] },
      { title: "Raffle prizes", lines: [15], sure: "low" },
    ],
  },
  {
    name: "polite email",
    text: `Hi Sunita,

Please could you send me the slides by Friday? Please can you also book the hall.
Hi both, please could someone check the heating?

* We'll set up the shared folder and invite your team.
* Please can your finance team confirm the order number?

I'd be grateful if you could introduce me to your events lead.
Can Sunita ring the caterer?

Kind regards
Callum`,
    tasks: [
      { title: "Send me the slides by Friday", due: "Friday", lines: [3] },
      { title: "Book the hall", due: null, lines: [3] },
      { title: "Check the heating", lines: [4] },
      { title: "Set up the shared folder and invite your team", lines: [6] },
      { title: "Confirm the order number", lines: [7] },
      { title: "Introduce me to your events lead", lines: [9] },
      { title: "Ring the caterer", who: "Sunita", lines: [10] },
    ],
  },
  {
    name: "phone chat",
    text: `[12/12/2026, 09:14:22] Maya Lopes: Morning all
[12/12/2026, 09:14:40] Bo Tan: I'll book the hall today
[12/12/2026, 09:15:01] Maya Lopes: TODO: order the chairs
and the tables
[12/12/2026, 09:16:01] Bo Tan: Thanks
12/12/2026, 18:05 - +44 7700 900123: I'll bring the gazebo
12/12/2026, 18:09 - Maya Lopes: Bo can you make a poster by Friday?
12/12/2026, 18:13 - Bo Tan: Here's a first draft
We still need someone to do the food
[09:12] kim: todo: fix the login page
[09:13] ravi_s: i'll send the invoices by friday
also can someone look at the signup form?
[09:14] kim: ravi_s can you ring the bank?
[2026-12-14 16:05:00] kim: Actions:
- kim: snacks
- cups
[2026-12-14 16:07:00] ravi_s: ok bye`,
    tasks: [
      { title: "Book the hall today", who: "Bo Tan", due: "today", lines: [2] },
      { title: "Order the chairs and the tables", who: null, lines: [3, 4], sure: "high" },
      { title: "Bring the gazebo", who: null, lines: [6] },
      { title: "Make a poster by Friday", who: "Bo", due: "Friday", lines: [7] },
      { title: "Do the food", who: null, lines: [9] },
      { title: "Fix the login page", who: null, lines: [10], sure: "high" },
      { title: "Send the invoices by friday", who: "ravi_s", due: "friday", lines: [11] },
      { title: "Look at the signup form", who: null, lines: [12] },
      { title: "Ring the bank", who: "ravi_s", lines: [13] },
      { title: "Snacks", who: "kim", lines: [15] },
      { title: "Cups", who: null, lines: [16] },
    ],
  },
  {
    name: "work chat and call exports",
    text: `maya.k  9:02 AM
morning! did anyone hear back from the venue?

Theo Lindqvist  9:05 AM
not yet, I'll ring them this afternoon

maya.k  9:07 AM
great
@theo please send me the error log when you have it

Omar Said
  9:12 AM
I need to add the charts by tomorrow.

14:03:55 From pavel to Everyone:
	I will share the dataset after the call
14:05:10	 From  Ingrid Holt : Pavel could you also add the licence to the repo?

00:00:01.000 --> 00:00:04.500
Dana Cole: So I'll write up the interviews tonight.
<finn> I'll bump the version

09:30 Briefing in the main hall
10:00 Sam to open the gates
12:30 Lunch`,
    tasks: [
      { title: "Ring them this afternoon", who: "Theo Lindqvist", due: "this afternoon", lines: [5] },
      { title: "Send me the error log when you have it", who: "theo", lines: [9] },
      { title: "Add the charts by tomorrow", who: "Omar Said", due: "tomorrow", lines: [13] },
      { title: "Share the dataset after the call", who: "pavel", lines: [16] },
      { title: "Add the licence to the repo", who: "Pavel", lines: [17] },
      { title: "Write up the interviews tonight", who: "Dana Cole", due: "tonight", lines: [20] },
      { title: "Bump the version", who: "finn", lines: [21] },
      { title: "Open the gates", who: "Sam", lines: [24] },
    ],
  },
  {
    name: "dates that aren't deadlines",
    text: `Next steps
- Fix the bug reported on Monday
- Draft next year's budget
- Write next month's newsletter
- Write the end of year report
- Prepare slides for the meeting on 12 November
- Prepare the rota for next week
- Add the photos taken on Sunday
- Thank the speakers after the workshop on Friday
- Reply to the letter from Monday
- Send a reminder on Wednesday
- Ring the landlord next week
- Set up a call next Tuesday
- Get the forms signed on Thursday
- Read the minutes before the meeting on 3 December
- Fix the leak found on Monday by Friday

Tomorrow Ana will water the plants. The pump broke on Monday, Ana to replace it.`,
    tasks: [
      { title: "Fix the bug reported on Monday", due: null },
      { title: "Draft next year's budget", due: null },
      { title: "Write next month's newsletter", due: null },
      { title: "Write the end of year report", due: null },
      { title: "Prepare slides for the meeting on 12 November", due: null },
      { title: "Prepare the rota for next week", due: null },
      { title: "Add the photos taken on Sunday", due: null },
      { title: "Thank the speakers after the workshop on Friday", due: null },
      { title: "Reply to the letter from Monday", due: null },
      { title: "Send a reminder on Wednesday", due: "Wednesday" },
      { title: "Ring the landlord next week", due: "next week" },
      { title: "Set up a call next Tuesday", due: "next Tuesday" },
      { title: "Get the forms signed on Thursday", due: "Thursday" },
      { title: "Read the minutes before the meeting on 3 December", due: "3 December" },
      { title: "Fix the leak found on Monday by Friday", due: "Friday" },
      { title: "Water the plants", who: "Ana", due: "Tomorrow" },
      { title: "Replace it", who: "Ana", due: null },
    ],
  },
  {
    name: "checklist with owners",
    text: `Attendees: April, May Chen, Grant, Bo Lee, Marta, Pim, Ana

- [x] Plan the fair
  - [ ] Book the hall
  - rough budget
  - [x] Pick a date

Actions
- Marta/Pim: posters
- **Ana**: posters for the school
- [Bo] send slides
- [ ] Bo Lee - leaflets
- @pim sign off the copy
- April to liaise with the council
- May to book the van by June
- Grant: chase the invoice`,
    tasks: [
      { title: "Book the hall", lines: [4], sure: "high" },
      { title: "Posters", who: "Marta and Pim", lines: [9] },
      { title: "Posters for the school", who: "Ana", lines: [10] },
      { title: "Send slides", who: "Bo", lines: [11] },
      { title: "Leaflets", who: "Bo Lee", lines: [12] },
      { title: "Sign off the copy", who: "pim", lines: [13] },
      { title: "Liaise with the council", who: "April", lines: [14] },
      { title: "Book the van by June", who: "May", due: "June", lines: [15] },
      { title: "Chase the invoice", who: "Grant", lines: [16] },
    ],
  },
  {
    name: "committee minutes",
    text: `Finance and Premises Committee
Date: Tuesday 8 December 2026
Present: Harriet Boyle (chair), Emeka Nwosu, Lucía Prieto, Tom

1. Minutes of the last meeting
Approved. Tom reported the boiler was serviced on Monday.

2. Budget
Emeka presented the end of year report. The deficit is smaller than expected.
Action: Emeka to circulate the revised forecast by 18 December
Harriet asked for a breakdown of energy costs. Lucía agreed to get this from the supplier.

3. Lettings
It was agreed that Tom would update the price list before the new year. April was a busy month and May will be busier.
Can Emeka check whether we need a licence for the choir?

Outcomes
* Decision: go with the cheaper boiler
* Risk: the supplier may be late

Parking lot
- Buy a van

Lucía to write to the choir next week.
Next meeting: 12 January 2027, 7pm`,
    tasks: [
      { title: "Circulate the revised forecast by 18 December", who: "Emeka", due: "18 December", lines: [10] },
      { title: "Get this from the supplier", who: "Lucía", lines: [11] },
      { title: "Update the price list before the new year", who: "Tom", lines: [14] },
      { title: "Check whether we need a licence for the choir", who: "Emeka", lines: [15] },
      { title: "Write to the choir next week", who: "Lucía", due: "next week", lines: [24] },
    ],
  },
  {
    name: "pasted from Outlook and Word",
    text: `Quick notes from this morning about the residential.

·         Fatima to ring the activity centre by Friday
·         Coach is booked, 7:45 from the lower gate
\uF0B7\tBo to book the room
o\tCy to order the badges
•Chase the caterer

Owen, could you also let the kitchen know we need 48 lunches?`,
    tasks: [
      { title: "Ring the activity centre by Friday", who: "Fatima", due: "Friday", lines: [3] },
      { title: "Book the room", who: "Bo", lines: [5] },
      { title: "Order the badges", who: "Cy", lines: [6] },
      { title: "Chase the caterer", who: null, lines: [7] },
      { title: "Let the kitchen know we need 48 lunches", who: "Owen", lines: [9] },
    ],
  },
  {
    name: "ticked off in every way",
    text: `✅ Action items
- ☑️ Email Bo
- ✓ Call Ana
- ✔️ Post the keys
- Order food ✅
- ☐ Pay Cy
- ⬜ Print the map

To do

Passport photos
Ring Mum about Sunday
☑️ Pay the council
Birthday card for Theo ✅
New bike lock`,
    tasks: [
      { title: "Pay Cy", lines: [6], sure: "high" },
      { title: "Print the map", lines: [7], sure: "high" },
      { title: "Passport photos", lines: [11], sure: "low" },
      { title: "Ring Mum about Sunday", lines: [12] },
      { title: "New bike lock", lines: [15], sure: "low" },
    ],
  },
  {
    name: "a blank line below the heading, or between the items",
    text: `Next steps

Projector for room 2
Bo to book the van

Other news
The hall looks great

## Next steps

Skip for the old shed

Bola to price up water butts

Emails to the waiting list

Ask the council about the hedge

It was good to see everyone and we hope the rain stays away

Members present
Ana`,
    tasks: [
      { title: "Projector for room 2", who: null, lines: [3], sure: "low" },
      { title: "Book the van", who: "Bo", lines: [4] },
      { title: "Skip for the old shed", who: null, lines: [11], sure: "low" },
      { title: "Price up water butts", who: "Bola", lines: [13] },
      { title: "Emails to the waiting list", who: null, lines: [15], sure: "low" },
      { title: "Ask the council about the hedge", who: null, lines: [17] },
    ],
  },
  {
    name: "long lines without bullets",
    text: `Next steps
Ana to send the revised budget to the whole committee
Projector for room 2
Spare keys for the two new caretakers and the hall team
Rework the pricing page so the free tier is the first thing people see, and drop the comparison table
Excavate the old scripts from the shared drive and see which of them still run on the new version of the site
Chat with legal about the new terms`,
    tasks: [
      { title: "Send the revised budget to the whole committee", who: "Ana", lines: [2] },
      { title: "Projector for room 2", lines: [3], sure: "low" },
      { title: "Spare keys for the two new caretakers and the hall team", lines: [4], sure: "low" },
      { title: "Rework the pricing page so the free tier is the first thing people see, and drop the comparison table", lines: [5] },
      { title: "Excavate the old scripts from the shared drive and see which of them still run on the new version of the site", lines: [6], sure: "low" },
      { title: "Chat with legal about the new terms", lines: [7] },
    ],
  },
  {
    name: "wrapped lines without bullets",
    text: `Thanks for coming on Tuesday. It was good to see so many of you there and
to hear how the garden has been going since the summer. We covered a lot
of ground.

Next steps

We will send the first draft of the lease to the landlord and copy in Mr
Okonkwo and the two trustees who looked at it last time.
Bola to ask the nursery whether they can spare any raised beds for the
Tuesday group, and to say when we could collect them.
Water butts`,
    tasks: [
      { title: "Send the first draft of the lease to the landlord and copy in Mr Okonkwo and the two trustees who looked at it last time", lines: [7, 8] },
      { title: "Ask the nursery whether they can spare any raised beds for the Tuesday group, and to say when we could collect them", who: "Bola", lines: [9, 10] },
      { title: "Water butts", lines: [11] },
    ],
  },
  {
    name: "other ways to ask, in a chat",
    text: `rob — Today at 9:14 AM
morning all, the demo is Thursday at 3. Would someone be able to test the projector?
dex — Today at 9:16 AM
would you mind sending me the new address?
any chance you could post the timetable too?
rob — Today at 9:21 AM
i'll turn off the old bot
can we get a rule about spoilers? can we get started?

Grateful if you could water the plants.
todo - renew passport
long day today`,
    tasks: [
      { title: "Test the projector", who: null, lines: [2] },
      { title: "Send me the new address", who: null, lines: [4] },
      { title: "Post the timetable too", who: null, lines: [5] },
      { title: "Turn off the old bot", who: "rob", lines: [7] },
      { title: "Get a rule about spoilers", who: null, lines: [8], sure: "low" },
      { title: "Water the plants", who: null, lines: [10] },
      { title: "Renew passport", who: null, lines: [11] },
    ],
  },
  {
    name: "three levels of bullets from Word",
    text: `Next steps
·\tVenue
\to\tBo to ring the hall
\t\t§\tAsk about parking
\t\t§\tPay the deposit
·\tPosters
\to\tCheck the date with Cy`,
    tasks: [
      { title: "Ring the hall", who: "Bo", lines: [3] },
      { title: "Ask about parking", lines: [4] },
      { title: "Pay the deposit", lines: [5] },
      { title: "Check the date with Cy", lines: [7] },
    ],
  },
  {
    name: "minutes with a blank line after every line",
    text: `Next steps:

Book hall

https://hall.example.org/book

12 January, 7pm

Spare keys

Any other business

The gate squeaks

Bo to fix the gate

Date of next meeting

12 January

Village hall

Kind regards

Hana`,
    tasks: [
      { title: "Book hall", lines: [3] },
      { title: "Spare keys", lines: [9], sure: "low" },
      { title: "Fix the gate", who: "Bo", lines: [15] },
    ],
  },
  {
    name: "long lines in small letters",
    text: `to do
ring the hall about the broken heater in the small room upstairs
ask the printers whether they can do the posters by next week too
find out who has the keys to the cupboard at the back of the hall`,
    tasks: [
      { title: "Ring the hall about the broken heater in the small room upstairs", lines: [2] },
      { title: "Ask the printers whether they can do the posters by next week too", due: "next week", lines: [3] },
      { title: "Find out who has the keys to the cupboard at the back of the hall", lines: [4] },
    ],
  },
  // The next three are about "you need to", "have a look at" and "Ana said she will", each beside its lookalikes.
  {
    name: "a letter that says what you need to do",
    text: `Dear Pia,

Welcome to the choir! We're glad to have you. You need to be 18 to sing at the evening concerts, and
you need to have a locker key for the back room.

You need to send me your address by 9 January. You'll also need to order a folder.
The hall is cold, so you need to bring a jumper. Everything you need to know is in the handbook.

If you need to cancel, ring the office. To join the tour, you need to pay a deposit.
You don't need to learn the songs by heart.

Pia, you need to choose a part before the first rehearsal.

Warmly,
Joss`,
    tasks: [
      { title: "Send me your address by 9 January", who: null, due: "9 January", lines: [6], sure: "medium" },
      { title: "Order a folder", who: null, lines: [6], sure: "low" },
      { title: "Bring a jumper", who: null, lines: [7], sure: "low" },
      { title: "Choose a part before the first rehearsal", who: "Pia", lines: [12], sure: "medium" },
    ],
  },
  {
    name: "a chat with a few looks at things",
    text: `[10:02] ines: morning! have a look at the photos from last year, they're lovely
[10:03] otto: ha, great. ines can you have a look at the projector?
[10:04] ines: sure, I'll have a quick look at it after lunch
[10:06] otto: let's have a look at the agenda then
[10:07] ines: Have a look at the seating plan and tell me what's missing
[10:09] otto: we had a look at two halls yesterday
[10:10] ines: please have another look at the smaller one
[10:12] otto: Have a look at the quote by Thursday. You can have a look at the menu online`,
    tasks: [
      { title: "Have a look at the projector", who: "ines", lines: [2] },
      { title: "Have a quick look at it after lunch", who: "ines", lines: [3], sure: "high" },
      { title: "Have a look at the seating plan and tell me what's missing", who: null, lines: [5], sure: "low" },
      { title: "Have another look at the smaller one", who: null, lines: [7], sure: "medium" },
      { title: "Have a look at the quote by Thursday", who: null, due: "Thursday", lines: [8], sure: "low" },
    ],
  },
  {
    name: "minutes of who said what",
    text: `Allotment meeting

Present: Ana, Bo, Femi

Ana said she will be late next week. Bo said he will order the seeds by Friday.
Femi mentioned that they'll repair the shed door, and Ana said she would ask the council about the hedge.
Ana says she'll print the map. Bo told us he is going to measure the beds.
Femi said they won't mow the path. Bo said he will go home early on Sunday.
Ana said that she will start in the new job on Monday. Bo said it will rain.
Femi said she will need to have a look at the pump.
The shop said the prices will go up. Nobody said they will water the beds.
Ana and Bo said they will paint the gate.`,
    tasks: [
      { title: "Order the seeds by Friday", who: "Bo", due: "Friday", lines: [5], sure: "high" },
      { title: "Repair the shed door", who: "Femi", lines: [6], sure: "medium" },
      { title: "Ask the council about the hedge", who: "Ana", lines: [6], sure: "medium" },
      { title: "Print the map", who: "Ana", lines: [7], sure: "high" },
      { title: "Measure the beds", who: "Bo", lines: [7], sure: "high" },
      { title: "Have a look at the pump", who: "Femi", lines: [10], sure: "high" },
      { title: "Paint the gate", who: "Ana and Bo", lines: [12], sure: "high" },
    ],
  },
  // Personal news and "you must", each beside its lookalikes.
  {
    name: "minutes with some personal news",
    text: `Community shed

Present: Ana, Bo, Femi

Ana said she will take some time off to rest. Bo said he will take the holiday rota to Lou.
Femi said she will start work on the 3rd of May. Ana said she will start work on the 3 benches.
Bo said he will take a few days off for his exams, and Femi said she will take Friday off the calendar.
Femi said her new boss is lovely. Bo said he will finish school in June.
Bo said he will start work next week on the posters. Ana will take two weeks off in August.
Femi said she will take Monday off and order the paint on Tuesday.
Ana said she will start her new job on 9 May. Bo said he will start the new noticeboard.
I'll take a week off to visit family. I'll book the van.`,
    tasks: [
      { title: "Take the holiday rota to Lou", who: "Bo", lines: [5], sure: "high" },
      { title: "Start work on the 3 benches", who: "Ana", lines: [6], sure: "high" },
      { title: "Take Friday off the calendar", who: "Femi", lines: [7], sure: "high" },
      { title: "Start work next week on the posters", who: "Bo", lines: [9], sure: "high" },
      { title: "Order the paint on Tuesday", who: "Femi", due: "Tuesday", lines: [10], sure: "low" },
      { title: "Start the new noticeboard", who: "Bo", lines: [11], sure: "high" },
      { title: "Book the van", who: null, lines: [12], sure: "medium" },
    ],
  },
  {
    name: "a letter that says what you must do",
    text: `Hello Pia,

You must be 18 to use the big saw, and you must have a key for the side door.
You must send me the signed form by 9 January. You must also order an apron.
Everything you must bring is on the list. You must not park at the front.
If you must cancel, ring the office. To use the lathe, you must take the course.
Pia, you must choose a locker. You must find it hard to pick!`,
    tasks: [
      { title: "Send me the signed form by 9 January", who: null, due: "9 January", lines: [4], sure: "medium" },
      { title: "Order an apron", who: null, lines: [4], sure: "low" },
      { title: "Choose a locker", who: "Pia", lines: [7], sure: "medium" },
    ],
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
      if (expected.sure) assert.equal(task!.confidence, expected.sure, `how sure: ${task!.title}`);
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
    "Why members love us\n✔️ Free coffee\n✔️ Open late",
    "Can we get started? Can we help? Can we hear each other?",
    "Let me know if I go quiet. Let the good times roll!",
    "You need to be 18.",
    "You need to be there at 9. You need to have a ticket. You need to know the rules.",
    "The form that you need to send is on the desk. Do you need to book a room? You need to meet all three conditions.",
    "To get there, you need to turn left. When you arrive, you need to sign the book.",
    "Everything you need to bring is on the list. Anything you need to print can go in the tray.",
    "Forms you need to sign are on the desk. Documents you need to send me by Friday are in the folder.",
    "Things you need to bring: a coat, boots.",
    "- Everything you need to bring is on the list",
    "Folks you need to call are listed below. Friends you need to invite are on the list. All you need to print is on the desk.",
    "Ana said she will get better soon. Ana said she will take a break. Ana said she will start work in May.",
    "All you need to do is relax. You need to send it again?",
    "Ana said she will be late.",
    "Ana said that she will be late. Ana said she would love to come. Ana said she won't send the slides.",
    "Has Ana said she will send the slides?",
    "Ana said she will get married in May. Ana said she will turn 40. Ana said she will take a holiday next week. Ana said she will finish work at 5.",
    "Ana said she will take some time off to rest. Ana said she will take a few days off. Ana said she will take Monday and Tuesday off.",
    "Ana said she will take the rest of the week off. Ana said she will take a day off to look after her mum. I'll take Friday off.",
    "Ana said she will take two weeks' leave. Ana said she will take a break to rest. Ana will take a holiday next week.",
    "Ana said she will start work on the 3rd of May. Ana said she will start work on Monday morning. Ana said she will finish work early today.",
    "Ana said she will start school in September. Ana said she will start college in the autumn. Ana said she will start a new job on 3 May.",
    "Ana said she will take a break and get some rest. You must take some time off.",
    "Ana will take Friday off, she needs a rest. Ana will take Friday off so she can rest.",
    "Ana will take Friday off and be back on Monday. Ana will take Friday off and will be back on Monday. Ana will take Friday off and Monday.",
    "Ana will take Friday off, sadly. Ana will take Friday off to spend time with her kids. Ana will take Friday off and go to Spain.",
    "Ana will take Friday off for her best friend's birthday. Ana will take Friday off, most likely. Ana will take Friday off to visit family in Spain.",
    "Ana said she will take a nice long break. Ana said she will take some well deserved time off.",
    "You must get cold. You must get cold in that hall. You must get tired of it.",
    "You must be 18.",
    "You must be there at 9. You must have a ticket. You must know the rules. You must not send it. You mustn't send it.",
    "The form that you must send is on the desk. You must send it again? Must you send it?",
    "To get there, you must turn left. When you arrive, you must sign the book. If you must print it, use both sides.",
    "Everything you must bring is on the list. Forms you must sign are on the desk. Things you must bring: a coat, boots.",
    "You must have sent the wrong form. You must find it hard. You must think we're slow.",
    "Ana said she will go home. Ana said that she will move to Leeds.",
    "Have a look at the photos from last year.",
    "It was a good day. Have a look at the photos from last year, they're lovely!",
    "Let's have a look at the photos from last year.",
    "Ana: I'll let you know.\nBo: Thanks!\nAna: Bye.",
    "Order the food ✅",
    "- Order the food for\n  the party ✅",
    "Order the food ✔️",
    "- Order the food [x]\n- Order the cake [X]\nOrder the wine [x].",
    "- Order the food (✅)\n- Order the cake ✅.\n- Order the wine. ✅\n- Order the tea. Done ✅",
    "- Order the food; order the cake ✅",
    "Next steps\n- 12 January\n- https://example.org/form",
    "Next steps\n\nWe were all a bit tired by the end so nothing much was decided but it was a good conversation",
    "   \n\t\n",
    "",
  ]) assert.deepEqual(extractTasks(text).tasks, [], text);
});

test("a name before \"you need to\" is who it's for, but not every first word is a name", () => {
  assert.equal(only("Bo, you need to ring the caterer.").assignee, "Bo");
  assert.equal(only("@bo you need to ring the caterer.").assignee, "bo");
  assert.equal(only("Kelly, you need to ring the caterer.").assignee, "Kelly");
  assert.equal(only("Attendees: Ana, Bo\n\nBo you need to ring the caterer.").assignee, "Bo", "no comma, but we know Bo");
  for (const first of [
    "Unfortunately", "However", "Also", "Today", "First", "Second", "Third", "Firstly", "Sometimes", "Often", "Later", "Still", "Afterwards", "Indeed", "Listen", "Oh",
  ]) {
    for (const comma of [",", ""]) {
      const task = only(`${first}${comma} you need to ring the caterer.`);
      assert.deepEqual([task.title, task.assignee, task.confidence], ["Ring the caterer", null, "low"], first + comma);
    }
    assert.equal(only(`${first}, you need to ring the caterer by Friday.`).confidence, "medium", first);
  }
  assert.equal(only("Ana said she will chase the printer.").assignee, "Ana", "someone who comes up only once");
  assert.equal(only("Ana said she will take the sign off the wall.").assignee, "Ana");
});

test("work that only sounds like personal news is still a task", () => {
  for (const [text, title] of [
    ["You need to start work on the report by Friday.", "Start work on the report by Friday"],
    ["Ana said she will start work on the website.", "Start work on the website"],
    ["Ana said she will get better quotes for the van.", "Get better quotes for the van"],
    ["Ana said she will take the holiday rota to Lou.", "Take the holiday rota to Lou"],
    ["Ana said she will start work on Monday's agenda.", "Start work on Monday's agenda"],
    ["Ana said she will start work on the 3rd floor.", "Start work on the 3rd floor"],
    ["Ana said she will start work on 3 May posters.", "Start work on 3 May posters"],
    ["Ana said she will start work on birthday cards.", "Start work on birthday cards"],
    ["Ana said she will start work on Monday on the posters.", "Start work on Monday on the posters"],
    ["Ana said she will finish work on the fence on Friday.", "Finish work on the fence on Friday"],
    ["Ana said she will finish school visits by Friday.", "Finish school visits by Friday"],
    ["Ana said she will take Friday off the rota.", "Take Friday off the rota"],
    ["Ana said she will take Monday off Bo's list.", "Take Monday off Bo's list"],
    ["Ana said she will take over leave for Bo.", "Take over leave for Bo"],
    ["Ana said she will take the leave forms to Bo.", "Take the leave forms to Bo"],
    ["You must start work on the report by Friday.", "Start work on the report by Friday"],
    ["You must take the holiday rota to Lou.", "Take the holiday rota to Lou"],
    ["You must get cold drinks for the crew.", "Get cold drinks for the crew"],
    ["You must get hungry volunteers fed.", "Get hungry volunteers fed"],
    ["Ana said she will take 20 minutes off for questions.", "Take 20 minutes off for questions"],
    ["Ana said she will take the tea break from 3 to 4.", "Take the tea break from 3 to 4"],
    ["Ana said she will take coats, holidays and leave.", "Take coats, holidays and leave"],
  ]) assert.equal(only(text!).title, title);
  // Could be either, or a job right after the news: kept, but unticked.
  for (const [text, title] of [
    ["Ana said she will start work in the garden.", "Start work in the garden"],
    ["Ana will start work on Monday.", "Start work on Monday"],
    ["Ana said she will take Friday off and send the slides on Monday.", "Send the slides on Monday"],
    ["Ana said she will take Friday off to build the shelves.", "Build the shelves"],
    ["Ana will take Friday off, send the slides on Thursday.", "Send the slides on Thursday"],
    ["Ana will take Friday off, write the report on Monday and call Bo.", "Write the report on Monday and call Bo"],
    ["Ana will take Friday off and can send the slides.", "Send the slides"],
    ["Ana said she will start the new course in May.", "Start the new course in May"],
    ["Ana said she will finish the new course in May.", "Finish the new course in May"],
  ]) {
    const task = only(text!);
    assert.deepEqual([task.title, task.assignee, task.confidence], [title, "Ana", "low"], text);
  }
  for (const text of [
    "Ana will take Friday off but will send the slides on Thursday.",
    "Ana will take Friday off, then will send the slides on Thursday.",
    "Ana said she will take Friday off and will send the slides on Thursday.",
  ]) {
    const task = only(text);
    assert.deepEqual([task.title, task.assignee, task.confidence], ["Send the slides on Thursday", "Ana", "medium"], text);
  }
  assert.equal(only("I'll take Friday off and will send the slides.").title, "Send the slides");
});

test("a job we can't read beside someone's time off keeps the whole line, unticked and for nobody yet", () => {
  for (const line of [
    "Take Friday off and bake the cakes on Saturday",
    "Take Friday off, sand the benches",
    "Take Friday off and reprint the flyers",
    "Take the time off and reprint the poster",
    "Take Friday off to bake the cakes",
    "Take Friday off while Bo covers the desk",
    "Take Friday off after sending the slides",
    "Take Friday off or send the slides",
    "Take Friday off and on Tuesday send the slides",
    "Take Friday off and care for the garden",
    "Take Friday off with Bo to run the stall",
    "Take Friday off in May with Bo to run the stall",
    "Take Friday off with the kitchen team to cover the desk",
    "Take Friday off, with Bo to cover the desk",
    "Take Friday off, the slides to be sent by Bo",
    "Take Friday off, desk to be covered by Bo",
    "Take Friday off, so the slides need sending on Thursday",
    "Take Friday off, so we need cover for the desk",
    "Take Friday off, so we need someone on the desk",
    "Take Friday off (Bo to cover the desk)",
    "Take Friday off and Zed will bake the cakes",
    "Take Friday off and the volunteers will bake the cakes",
  ]) {
    for (const start of ["Ana will", "Ana said she will"]) {
      const text = `Present: Ana, Bo\n\n${start} t${line.slice(1)}.`;
      const task = only(text);
      assert.deepEqual([task.title, task.assignee, task.confidence], [line, null, "low"], text);
    }
  }
});

test("someone else's job beside time off is theirs, not for the person who is away", () => {
  for (const away of ["Ana will take Friday off", "Ana said she will take Friday off", "I'll take Friday off"]) {
    for (const [cover, who] of [
      [" and Femi to cover the desk", "Femi"], [", Femi to cover the desk", "Femi"], [" - Bo to cover the desk", "Bo"],
      [" so Bo will cover the desk", "Bo"], [" for Femi to cover the desk", "Femi"], [" and the kitchen team to cover the desk", "the kitchen team"],
      [" and someone needs to cover the desk", null], [", please cover the desk", null],
    ] as const) {
      const text = `Present: Ana, Bo, Femi\n\n${away}${cover}.`;
      const task = only(text);
      assert.deepEqual([task.title, task.assignee], ["Cover the desk", who], text);
    }
  }
});

/** Every task as "title / who / confidence", under a list of who was there. */
const inShort = (line: string) => extractTasks(`Present: Ana, Bo, Femi\n\n${line}`).tasks.map((t) => `${t.title} / ${t.assignee} / ${t.confidence}`);

test("a job we can't read beside time off stays, also when we find another job in the sentence", () => {
  for (const [line, ...tasks] of [
    ["Ana will take Friday off, so the slides need sending and Bo will cover the desk.", "Take Friday off, so the slides need sending / null / low", "Cover the desk / Bo / high"],
    ["Ana will take a week off with Bo to run the stall and Femi to open up.", "Take a week off with Bo to run the stall / null / low", "Open up / Femi / high"],
    ["I'll take Friday off, so we need cover for the desk and Bo will open up.", "Take Friday off, so we need cover for the desk / null / low", "Open up / Bo / high"],
    ["Ana said she will take Friday off, the slides to be sent by Bo and Femi to cover the desk.", "Take Friday off, the slides to be sent by Bo / null / low", "Cover the desk / Femi / high"],
    ["Ana will take Friday off, so the slides need sending, please cover the desk.", "Take Friday off, so the slides need sending / null / low", "Cover the desk / null / medium"],
    ["Ana will take Friday off, so the slides need sending, can you cover the desk?", "Take Friday off, so the slides need sending / null / low", "Cover the desk / null / medium"],
    ["Ana will take Friday off, please cover the desk and Bo will open up.", "Take Friday off, please cover the desk / null / low", "Open up / Bo / high"],
    ["Bo will cover the desk and Ana will take Friday off, so the slides need sending and Femi will open up.", "Cover the desk / Bo / high", "Take Friday off, so the slides need sending / null / low", "Open up / Femi / high"],
    ["Ana will take Friday off and Femi will open up and Bo will take Monday off, so the slides need sending.", "Open up / Femi / high", "Take Monday off, so the slides need sending / null / low"],
    ...[
      "don't forget to send the slides", "don’t forget the bins", "do not forget the bins", "never forget the bins", "we must not forget the bins", "we can't forget the bins",
      "not forgetting the bins", "not to forget the bins", "don't let the slides slip", "never let the slides slip", "don't leave the desk empty", "we mustn't leave the desk empty",
    ].flatMap((ask) => [", ", ", so ", " and "].map((join) =>
      [`Ana will take Friday off${join}${ask}, and Bo will open up.`, `Take Friday off${join}${ask} / null / low`, "Open up / Bo / high"])),
    ["Ana will take Friday off, so don't forget to send the slides and Bo will cover the desk.", "Take Friday off, so don't forget to send the slides / null / low", "Cover the desk / Bo / high"],
    ["Ana will take Friday off without sending the slides and Bo will open up.", "Take Friday off without sending the slides / null / low", "Open up / Bo / high"],
    // Beside a clear job it's still only a maybe, in a to-do list, under decisions or later in a bullet.
    ...["- [ ] ", "Next steps\n- ", "Decisions\n- ", "- The rota is done. ", "Action: ", "Ana\n- "].map((start) =>
      [`${start}Ana will take Friday off, so the slides need sending and Bo will cover the desk.`, "Take Friday off, so the slides need sending / null / low", "Cover the desk / Bo / high"]),
  ]) assert.deepEqual(inShort(line!), tasks, line);
});

test("when only the time off and what leads up to the job are left, the job stands alone", () => {
  for (const [line, task] of [
    ["Ana will take Friday off, so we need Femi to cover the desk.", "Cover the desk / Femi / high"],
    ["Ana will take Friday off, so we agreed that Bo will cover the desk.", "Cover the desk / Bo / high"],
    ["Ana will take Friday off for her sister's wedding and Bo will cover the desk.", "Cover the desk / Bo / high"],
    ["Ana will take Friday off, she needs a rest, so Bo will cover the desk.", "Cover the desk / Bo / high"],
    ["Ana will take Friday off and Bo will take Monday off and Femi will cover the desk.", "Cover the desk / Femi / high"],
    ["Ana will take a week off with Bo and Femi to open up.", "Open up / Femi / high"],
    ["Ana will take Friday off, she must not travel, and Bo will cover the desk.", "Cover the desk / Bo / high"],
    ["Ana will take Friday off, don't worry, and Bo will cover the desk.", "Cover the desk / Bo / high"],
    ["Ana will take Friday off, do not worry, and Bo will cover the desk.", "Cover the desk / Bo / high"],
    ["Ana will take Friday off and won't send the slides, so Bo will cover the desk.", "Cover the desk / Bo / high"],
    ["Ana will take Friday off without pay and Bo will cover the desk.", "Cover the desk / Bo / high"],
    ["Ana will take Friday off, don't forget to lock up.", "Lock up / null / medium"],
  ]) assert.deepEqual(inShort(line!), [task], line);
});

test("a job after someone else's isn't for the person who is away", () => {
  for (const [line, task] of [
    ["Ana will take Friday off, Bo will cover the desk, and send the slides.", "Cover the desk, and send the slides / Bo / high"],
    ["Ana will take Friday off, Bo is covering the desk and will open up.", "Take Friday off, Bo is covering the desk and will open up / null / low"],
    ["Ana will take Friday off, the slides need sending, and write the report.", "Take Friday off, the slides need sending, and write the report / null / low"],
    ["Ana will take Friday off, the slides need sending (Ana).", "Take Friday off, the slides need sending (Ana) / null / low"],
    ["Ana will take Friday off, the slides need sending (Bo).", "Take Friday off, the slides need sending (Bo) / Bo / low"],
  ]) assert.deepEqual(inShort(line!), [task], line);
});

test("a question or an everyday job beside time off keeps the line, but news in the same words stays out", () => {
  for (const line of [
    "Take Friday off, who will cover the desk?",
    "Take Friday off, don't forget the bins",
    "Take Friday off, do not forget the bins",
    "Take Friday off but will attend the course on Monday",
    "Take Friday off and her sister will look after the house",
  ]) {
    for (const start of ["Ana will", "Ana said she will", "I'll"]) {
      assert.deepEqual(inShort(`${start} t${line.slice(1)}`), [`${line.replace("?", "")} / null / low`], start + line);
    }
  }
  for (const line of [
    "Ana will take Friday off?", "Has Ana said she will take Friday off?", "Ana will take Friday off, right?", "Ana will take Friday off, is that ok?",
    "Ana will take Friday off so she can finish the course.", "Ana will take Friday off and will start her new job on Monday.",
    "Ana will take Friday off and will attend the wedding.", "Ana will take Friday off, Bo will take Monday off.",
  ]) assert.deepEqual(inShort(line), [], line);
});

test("two things someone said are two tasks with clean titles", () => {
  const { tasks } = extractTasks("Ana said she will send the slides, and that Bo will print them.");
  assert.deepEqual(tasks.map((t) => [t.title, t.assignee]), [["Send the slides", "Ana"], ["Print them", "Bo"]]);
});

test("a deadline in the sentence right after a task belongs to it", () => {
  assert.equal(only("Bo to send the report. Deadline is 18 December.").due, "18 December");
  assert.equal(only("Bo to send the report by Monday. The deadline is Friday.").due, "Monday");
  assert.equal(only("Bo to send the report. The deadline is Friday for the other one.").due, null);
  assert.equal(only("Bo to send the report. It was fun. Deadline is Friday.").due, null);
  const two = extractTasks("Bo will send the report and Ana will print it. Deadline is Friday.").tasks;
  assert.deepEqual(two.map((t) => t.due), [null, null], "whose deadline?");
});

test("a tick at the end only ticks off its own sentence", () => {
  for (const [text, title] of [
    ["Please send the form to Lou today. Everything else is done ✅", "Send the form to Lou today"],
    ["Hall is booked. Bo to print the posters by Friday. Flyers done ✅", "Print the posters by Friday"],
    ["- Send invites to Bo by Friday. Hall booked ✅", "Send invites to Bo by Friday"],
    ["- Hall booked ✅. Please send invites to Bo", "Send invites to Bo"],
    ["[09:12] ana: Bo, please call Cy. Thanks ✔️\n[09:13] bo: ok", "Call Cy"],
  ]) assert.equal(only(text!).title, title);
});

test("a to-do list ends where the message or that part of the minutes ends", () => {
  for (const end of [
    "Kind regards\n\nHana", "Thanks, Hana", "Sent from my iPhone", "AOB\n\nThe gate squeaks", "## Any other business\n\nThe gate squeaks",
    "Date and time of next meeting\n\nVillage hall", "Apologies: Cy\n\nThe gate squeaks", "Attendees\n\nCy",
  ]) assert.equal(only(`Next steps\n\nBook hall\n\n${end}`).title, "Book hall");
  assert.equal(extractTasks("Next steps\n- Spare keys\nThanks!\n- New sign").tasks.length, 2, "thanks halfway");
});

test("lines about the meeting itself, above the first action, don't end the list", () => {
  const list = "- Leaflets - Ana\n- Spare keys\n- Bo: chairs";
  for (const top of [
    "Present: Ana, Bo, Cy\n", "**Attendees:** Ana, Bo\n", "Date: 12 December\nPresent: Ana, Bo\nApologies: Cy\n",
    "Date of next meeting: 12 January\n\n",
  ]) {
    const { tasks } = extractTasks(`Action points 12 Dec\n${top}\n${list}`);
    assert.equal(tasks.length, 3, top);
    if (/Ana/.test(top)) assert.deepEqual(tasks.map((t) => [t.title, t.assignee]), [["Leaflets - Ana", "Ana"], ["Spare keys", null], ["Chairs", "Bo"]], top);
  }
  const first = extractTasks("Actions\nNext meeting: Ana to book the room by Friday\nLeaflets: Bo to print").tasks;
  assert.deepEqual(first.map((t) => t.assignee), ["Ana", "Bo"], "one with something to do in it stays");
  assert.equal(extractTasks("Next steps\n1. Venue: book the hall\n2. Participants: confirm final numbers\n3. Discussion\n4. Name badges").tasks.length, 4, "a numbered item is an item");
  assert.equal(extractTasks("Action items\nPresent: Ana, Bo\n\nBook hall\nSpare keys").tasks.length, 2, "without bullets");
  assert.equal(only("Next steps\n1. Book hall\n2. Any other business\nThe gate squeaks").title, "Book hall");
});

test("reads an attendance list that goes on to a second line", () => {
  const { tasks } = extractTasks("Attendees: Ana Silva (chair), Bo Chen,\nFlo Green, Gus Hart\n\nActions\n- Spare keys - Flo\n- Website copy (Gus)\n- Flo - chairs");
  assert.deepEqual(tasks.map((t) => t.assignee), ["Flo", "Gus", "Flo"]);
});

test("knows the other bullets and boxes people paste", () => {
  for (const mark of ["§ ", "► ", "▸ ", "→ ", "►"]) assert.equal(only(`Next steps\n${mark}Spare keys`).confidence, "medium", mark);
  for (const box of ["🔲", "◻️"]) assert.match(only(`${box} Spare keys`).reason, /unticked checkbox/, box);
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
    "[09:12] ", "[09:12] a: b\n", "12/12/2026, 09:14 - ", "aa  9:12\n", "<a> ", "From a to b ", "today at ", "Aa/", "[Aa] ",
    "the meeting on Monday ", "aed by a on Monday ", "be a aed on Monday ", "after a on Monday ", "next week's ", "Action items: a\n- b\n",
    "would you mind ", "would you mind aing ", "any chance you could ", "can we get a ", "let a ", "at 3. ", "· a\n", "a ✅\n", "✓ a\n", "\ufe0f",
    "a. a ✅ ", "a; ", "a; a ✅\n", "a [x] ", "- a. ✅\n", "🔲", "§ a\n", "→", "Next steps\nAOB\n", "Next steps\n\nThanks, Aa\n\n",
    "https://a\n", "date a, ", "1/1/1 1:11 ",
    "A\n\n", `${"Aa ".repeat(20)}\n`, `${"a ".repeat(30)}\n`, "todo - a\nb\n",
    "next steps - ", "- Agenda\n  - a\n", "✅ Tasks\n", "please could a ", "agreed Aa would ",
    "you need to ", "you need to send me x, ", "Aa, you need to ", "have a look at ", "have a a look at a and ", "Aa said she will ", "Aa said she would send x and ", "Aa told us ",
    "you must ", "you must send me x, ", "Aa said she will take a few days off and ", "Aa said she will take a ", "Aa said she will start work on ", "I'll take Monday and ", "I'll take Monday off and ", "I'll take Monday off and Aa to ", "I'll take Monday off, bake a ", "I'll take a break to ", "I'll take Monday off, so the a need aing and Aa will send x, ", "I'll take Monday off, please ", "I'll take Monday off, don't forget the a and Aa will send x, ", "I'll take Monday off, never ", "I'll take Monday off, who will a? ", "I'll take Monday off and will attend the ", "I'll start work on Monday on ",
    "Aa to send x. Deadline is 1 May. ", "Deadline is ",
  ];
  const starts = ["", "- ", "Next steps:\n", "Next steps\n\n", "TODO: ", "Attendees: "];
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
