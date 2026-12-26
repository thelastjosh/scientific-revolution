# Sourceful updates

Where each change came from, what we tried, and what changed. Newest first. See [`AGENTS.md`](AGENTS.md) for how to write an entry.

## December 26, 2026 · PDF CVs can be read on the live site

**Where it came from.** After putting the latest version live, we tried a made-up CV on sourceful.org. The Word file was read. The PDF wasn't, although the same PDF worked on our own machines.

**What we weighed.** The PDF library loads one of its files only while it's reading. Our host packs the files it sees being used, so it left that one out. We could switch to another library, but this one reads PDFs well. So we name the missing file in the host's settings.

**What changed.**

- You can upload a PDF CV on the live site.
- A test checks that the file we name is still there, in case the library moves it.

## December 26, 2026 · A personal invite sees you all the way through

**Where it came from.** While writing the tests for the way in, we read the code behind invites closely. An invite made for one person counted as used up the moment they signed up, so it had stopped working by the time they reached their workspace, and that last step was never written down.

**What we weighed.** An invite you've already used is yours to finish with, even if it has since run out or expired. If the person who sent it withdraws it, though, it stops for everyone. What you already have stays, and nothing new is added. Finishing with an invite that has closed doesn't add you back to an organization you've left. We also asked what should happen when something goes wrong halfway. An account matters more than an invite, so the account always stays, and the invite is applied completely or not at all.

**What changed.**

- A one-person invite now goes with you from signing up to your workspace.
- The last place on an invite goes to one person, even when two arrive together. Everyone using a shared invite at the same moment is counted, and nobody is counted twice.
- If we can't apply your invite, you still get your account and stay signed in. Open your invite link and sign in again to pick it up later.
- New tests check each of these on every change.

## December 26, 2026 · On the reviewers' list once you know who reads it

**Where it came from.** Josh Tan looked at who would be on the fellowship reviewers' list, and asked us to tell people first. Someone an AI agent introduced earlier joined before our page said that reviewers read about them.

**What we weighed.**

- *A date or a note.* We could have picked a day and listed everyone who joined after it. But a day says nothing about what someone read. So the page says when it has told someone, we note that as they join, and the list goes by that note.
- *How to get on it.* The fellowship's page already asks people who are signed in if they want to join the list. That question is for them too, so a yes is all it takes.

**What changed.**

- People an agent introduced are on the list if the page told them who reads their profile before they joined. That's above the button to create an account or log in.
- Everyone else who used such a link isn't on it, for example because they joined earlier or were signed in already. If they open the fellowship's page, it asks them, and they're on the list after a yes.
- The help beside profile.md and the interviewer say so too.

## December 26, 2026 · Invites and agents that do what they say

**Where it came from.** Josh Tan asked for a closer look at invites and at the agents that organizations connect, after the latest round of automatic tests.

**What we weighed.** When we send someone a personal invite, it's meant for them, so it goes with the account that has that address. We thought about letting it pass quietly when it doesn't match. We'd rather say so, because you should know whether your invite counted. Links without an address still work for everyone who has them.

For agents, one person decides whether an agent is on: an admin. How well we can reach it is a separate thing, so we now keep the two apart.

**What changed.**

- A personal invite is added to the account with the address it was sent to. If you sign in with another one, you still get in, and we tell you what to do about the invite.
- An agent stays on, off or waiting until an admin changes that. Messages and signs of life only say whether we can reach an agent that's on.
- New tests check this on a practice database.

## December 26, 2026 · Everyone who applies on the fellowship page can get on the reviewers' list

**Where it came from.** Josh Tan asked for Sourceful to keep improving through the holidays. While checking what the interviewer says about the Public AI Policy Fellowship, we followed people through its page. Someone who was signed in already could tell their whole story there and never reach the reviewers. So could someone who pressed "Sourceful" to start over and then signed up. Nothing told them.

**What we weighed.**

- *Asking or adding.* We could have added everyone who's signed in and opens the page. But being on the list lets reviewers read about you, and some people only come to look. So we ask, and only a yes counts.
- *Where to ask.* Above the chat, where the question stays until you answer. In the chat it would scroll away. While you're deciding what goes on your profile, that question goes first, and you can still ask for this one.
- *After a no.* You can change your mind on that page. We don't keep the no, so we ask again when you come back.
- *One browser, several people.* A yes belongs to the account that was on the page. If someone else has signed in since, it doesn't count for either of them.

**What changed.**

- If you're signed in and not on the list, the fellowship page asks if you want to join it, and says what the reviewers can read. If you're on it, also through an agent's introduction, it says so and doesn't ask.
- If joining didn't work, the page tells you, and you can try again.
- Anyone who creates an account or logs in there reads the same words first, at the top of the page and right above the button.
- Joining also makes you a member of Public AI on Sourceful, through an agent's introduction too. That isn't new, but now you read it first, with what it means for tasks you own.
- With the page open in two tabs, both end up saying the same.
- "Sourceful" and "Logout" on the fellowship page start over on that page.
- Once you've joined, we tell you that you're on the list and can still add to your profile. Everyone else reads that we'll email them if a task fits their profile. Before, we promised everyone a task.
- The box for the text about you, the help beside profile.md and the interviewer say how someone gets on the list, and who can read what.

## December 26, 2026 · One name, and one sentence about what Sourceful is

**Where it came from.** Josh Tan asked for Sourceful to keep improving through the holidays. We looked at what a friend sees when you send them a link to Sourceful: "A coordination platform for distributed, intrinsically motivated movements." Few people could tell from that whether it's for them. Search engines got no description at all, and a few places still used names from before we settled on Sourceful.

**What we weighed.**

- *Which words.* Our emails already say that Sourceful is a small, community-run place for people who want to help with public-interest work. We use the same words, and add what we do: match people with tasks that need a volunteer.
- *What to leave alone.* Some older names are part of how organizations' agents talk to us, such as `X-Sail-Signature`. Changing those would break the agents, so they stay. "Tell me more about Sourceful" still says where the older names come from.
- *A link that wasn't there.* The reply we suggest to agents, for people who write to them out of the blue, mentioned a secure link we had sent. We don't send one, so it now says where to sign in.

**What changed.**

- Link previews, search engines and AI agents get the same sentence about Sourceful.
- The words we give to organizations' agents call us Sourceful, in the same fields as before.
- The admins' test email says Sourceful, and that there's nothing you need to do.
- When we open a link you share, we tell that site we're Sourceful, at sourceful.org.

Apps and search engines keep their own copies, so the old words may show for a while.

## December 26, 2026 · Emails that say what comes next

**Where it came from.** Josh Tan asked for Sourceful to keep improving through the holidays. We read our first emails the way someone would who has never heard of us. An invite had a name and a link, and could pass for spam. The one after the interview said "your workspace is ready", with no link to it.

**What we weighed.**

- *Whose words are whose.* A note from the person who invites you used to stand among our own sentences. Now it says who wrote it, each line is marked, and it comes last, so our words are read first however long the note is.
- *A note nobody wrote.* The dashboard puts a line of its own on every invite. We leave it out of the email, because calling it a note from your friend wouldn't be true.
- *When the link stops working.* We say it only when there is a date or a number of people. The date is in UTC, since we don't know where you are, and "at the latest", since whoever invited you can cancel sooner.
- *What we can promise.* A task may fit you, or none may. The email says that, and that an empty profile gets no offers.

**What changed.**

- An invite says who invited you, what Sourceful is, that a chat of about ten minutes with our AI interviewer comes first, and that it's fine to ignore it. If it's also for an organization, it says that you'd become a member there.
- The email after the interview links to your dashboard, and says where to change your profile and how we offer tasks.
- Both have a plain text version with the same words and the whole address of each link.
- They go to the same people at the same moments as before.

## December 26, 2026 · Hear it when the page changes

**Where it came from.** Josh Tan asked for Sourceful to keep improving through the holidays. While giving each page its own name, we noticed that nobody who listens to Sourceful hears that name when they follow a link. Inside Sourceful, one page takes the place of another without a reload, and a browser says nothing about that. The link you pressed is gone too, and the keyboard's place with it.

**What we weighed.**

- *One way to say it.* The keyboard moves to the page's name, just above the page, and a screen reader reads out where the keyboard is. Saying it separately as well would mean hearing it twice. We only do that when something else has the keyboard already, such as a message you're in the middle of answering.
- *When to say it.* Once the page is there, not while it's on its way. If a page sends you on to another, you only hear the one you end up on.
- *When to keep quiet.* A browser says the name itself when you first open Sourceful, so we don't.
- *The interview.* It speaks and moves the keyboard by itself. It still does, after the page's name.

**What changed.**

- After a link, a redirect, or the back or forward button, a screen reader says the new page's name once, such as "Create account". Tab then goes to the first thing on that page.
- A new page opens at its top. Going back takes you to where you were, as before.
- When you've been signed out and we ask you to sign in again, a screen reader can say what the form is for.
- Nothing looks different.

We checked this in Chromium, with the keyboard and with what the browser hands to a screen reader. We haven't tried a real screen reader yet.

## December 26, 2026 · Reviewers see the people an agent introduced

**Where it came from.** Josh Tan asked for Sourceful to keep improving through the holidays. While writing down what the interviewer should know, we saw that someone whose AI agent introduced them for the Public AI Policy Fellowship could do the interview and create an account, and the fellowship's reviewers would never see them. Their list only had people from the fellowship's own page.

**What we weighed.**

- *Who counts.* Only people who joined through a link that our page for agents made for the fellowship. An invite from a member doesn't count, whatever it says.
- *What reviewers see.* The same as for everyone else, and "Introduced by an AI agent" beside the name. We leave out the agent's name and notes, because the person may not have confirmed them. What counts is what they write themselves.
- *Telling people first.* Reviewers can read the start of these profiles, so we say so before someone joins, right above the button, whether they create an account or log in. That's also there for links we emailed earlier.

**What changed.**

- People introduced for the fellowship are on the reviewers' list once they join through their link. Someone who came in both ways is listed once, with the earlier date.
- The CSV has a new last column, "introduced_by_ai_agent".
- The email, the page where you create your account or log in, the box for the text about you, the help beside profile.md and the interviewer all say who can read what.
- An agent can write "policy-fellowship" with a dash too. Before, we didn't recognize that as the fellowship.

## December 26, 2026 · What you tell us in the interview can go on your profile

**Where it came from.** Josh Tan asked for Sourceful to keep improving through the holidays. Our first page invites you to tell your story by talking, without a CV or a link. We followed someone who does just that, and at the end their profile was still empty. No task could find them, and the fellowship's reviewers would have seen a name and an address. The chat even offered to "update your profile", and then nothing did.

**What we weighed.**

- *Who writes the text.* The interviewer, at the end of the conversation, in the same reply that wraps up. It doesn't take another call to the AI service. We ask it to use only what you said about yourself, and to leave out health, family and other people. It can still get something wrong, so you see the text in a box first, and can change every word.
- *When someone else wrote notes about you.* If a friend or an agent introduced you with notes, the interviewer has read them, and they could slip into a text that says "I". So then we don't ask it for one. You start from your own answers instead.
- *When the interviewer can't answer.* You can write the text yourself, from an empty box or from what you've said so far.
- *Your words or an addition.* For matching, a CV counts a little less than your own words. This text counts as your own words, because you read it and said yes.
- *The bio.* Reviewers mostly read the bio. If yours is a copy of your profile, for example of a CV you added first, this text goes below it, and nothing else does. A bio that says something else stays as it is.

**What changed.**

- Near the end of the interview there's a box with a text about you. Under it, we say who can read it on your profile. Nothing goes there until you say yes.
- After a yes, it goes below what you wrote, once, also if you press twice or reload the page.
- Without an account, it waits until you create one. If you sign in to one you already have, we ask again first.
- If saving fails, we say so, and your text is still there to try again.
- Creating an account or signing in before you've answered brings the box back, so it isn't forgotten.
- "Edit profile" is now "Write about yourself", and opens that box.
- "Forget it" takes a link's address out of the text too.
- The help beside profile.md says all this.

## December 26, 2026 · A short break after many sign-ins that don't work

**Where it came from.** Josh Tan asked for Sourceful to keep improving through the holidays. After giving a sign-in that doesn't work plainer words, we looked at what should happen when it keeps not working.

**What we weighed.**

- *Whose break it is.* It holds for one email on one connection. Someone else's typing somewhere else never keeps you out, and a break for your email isn't one for the person next to you. There's a much higher number for a whole connection, with room for a school or an office.
- *How many.* Ten for one email, so a few typing mistakes go unnoticed. A hundred for a connection. The break ends 15 minutes after the first one, and asking again doesn't make it longer.
- *What we keep.* Only a number and a time, under a code that doesn't show an email or a connection. We take them away once they're over. They live in the table where we already count emails, so nothing about the database changes.

**What changed.**

- After ten sign-ins that don't work, you read: "A lot of sign-ins didn't work, so we're taking a short break from them. Please try again in 12 minutes." It's the same for every email, on every sign-in form.
- Signing in clears your count.

## December 26, 2026 · The interviewer knows what Sourceful does

**Where it came from.** Josh Tan asked for Sourceful to keep improving through the holidays. Reading what the interviewer is told, we saw that it knew next to nothing about Sourceful. If you asked "What happens now?" or "Who will read this?", it had to guess, and people act on what it says. The dashboard's assistant had the same gap until yesterday.

**What we weighed.**

- *How much to tell it.* What it says goes along with every reply, and a long list makes answers slower and worse. So it gets the facts people ask about, and says that it doesn't know the rest.
- *Uncomfortable facts.* What you say in the interview isn't copied to your profile today, so it doesn't count when we look for someone for a task. The interviewer now says so, and can offer a few lines for you to add yourself. When that changes, its instructions change too.
- *The page and email.* An interview by email has no buttons and is kept by us, and one on the page is only saved if you ask. So each has its own facts, and the rest is shared.
- *Notes that come with an invite.* They're marked off as information that someone else wrote. They can suggest what to talk about, but aren't meant to change what the interviewer does. It no longer gets the invited person's email address, because it has no use for it.

**What changed.**

- The interviewer can say how offers work, who can read what, how to add a link or a CV, and where to change your profile.
- It's told never to say that it saved, sent or looked up something, and not to guess who gets a fellowship place or when they'll hear.
- It asks one thing at a time, and not for what you or your invite said already.
- "Edit profile" used to answer "I'll update your profile", and nothing did. Now it says where you can change it.

We tested what the interviewer is told, not yet how it answers: that takes a real AI model.

## December 26, 2026 · Plain words when signing in doesn't work

**Where it came from.** Josh Tan asked for Sourceful to keep improving through the holidays. Trying the sign-in page with a wrong password, we read "Invalid credentials", once on the form and once more in a small pop-up. That's a machine's way of saying it, and a screen reader said it twice.

**What we weighed.**

- *One answer for everyone.* The words are the same for every address, so they can't be used to find out who has an account. That's why they also say that you can create one.
- *What we can't offer yet.* There is no way to reset a password today, so the message doesn't hint at one.
- *Read out once.* We could announce the message or move to it. Moving to it does both: it is read out, it's in view on a phone, and on the sign-in page the next Tab takes you to your email. If you're already typing again when it arrives, you stay where you are, and it's only read out.

**What changed.**

- You read: "That email and password don't go together. Check both for typing mistakes, then try again. If you don't have an account yet, you can create one."
- It's the same on the sign-in page, when you're asked to sign in again, and in the interview.
- Every problem with signing in or creating an account shows once, on the form, and what you typed stays.
- In the interview, a message about signing in goes away when you switch to creating an account, and the other way round.

## December 26, 2026 · Start the interview without a mouse

**Where it came from.** Josh Tan asked for Sourceful to keep improving through the holidays. After the interview learned to speak to screen readers, we went through its first card with only a keyboard. The link box had no name, nothing showed when you were on "Choose file", and pressing one of the two opening buttons lost your place on the page.

**What we weighed.**

- *Where the keyboard goes after a button.* To what came up. If that's a card, you land on the whole card, and the next Tab goes into it. Going straight to its first box would open the keyboard on a phone. If the chat is what comes next, you land in the message box, except on a touch screen.
- *A wrong address.* The message used to pop up in a corner and go away. Now it stays under the box. We take you back to the box on a phone too, because typing is the next thing to do there.
- *What counts as an address.* Something with a dot in the site's name. "my website" or an email address gets a hint right away, without a lookup that can't work.
- *Saying things once.* The chat already says when we start and finish reading a link or a CV, so the buttons don't say it again.

**What changed.**

- The link box and "Choose file" have names that a screen reader can say, with the kinds and size of file we take.
- "Choose file" shows the same outline as the buttons around it. In high contrast mode, the card shows where you are too.
- You can press Enter in the link box to add your link, and you keep your place while we read it.
- An empty or wrong address is explained under the box, and what you typed stays.
- After "Help me onboard", "Tell me more about Sourceful", "Continue interview" or "Create account", the keyboard goes on from what came up.
- With a mouse, adding a link or a CV works and looks the same.

## December 26, 2026 · A CV you share counts right away

**Where it came from.** Josh Tan asked for Sourceful to keep improving through the holidays. While checking what the profile help says, we found that a CV or a link shared in the interview went onto your profile, but often didn't count when we looked for someone for a task. If you already had a bio, it only counted after you pressed "Save Profile" on the dashboard, and nothing there told you to. In a very long profile it didn't count even then.

**What we weighed.**

- *Copy it into the bio, or read the profile itself.* We read the profile. Nothing is copied, nobody can read more than before, and what people added earlier counts too, without them doing anything.
- *People with only a bio.* Nothing changes for them. If a bio says something that isn't in the profile text, both count.
- *Your own words first.* With everything counted alike, we would have asked about twice as many people by chance, and people whose own words fit were found less often. So each person gets the better of two scores: their own words alone, or everything with their links and CVs, less a little. We tried taking off 0, 0.02, 0.03 and 0.04, and chose 0.02. More than that lost more good matches through CVs than it avoided chance ones.
- *Our own headings.* Above each CV we write "CV Import" and the file's name, and above each link "Link-Derived Profile" and its address. In a trial with twelve made-up CVs, those words alone made all twelve fit a task about broken links on profile pages. Now they don't count, also when someone changed them a little, and neither do the older "CV Summary" or the heading with your name.
- *A limit on length.* Not needed. With 60 people who all added a CV, looking takes a few hundredths of a second longer.

**What it costs.** More words still means more chance matches. We tried it with two sets of made-up people, 20 at a time, about six of them with a CV. When nobody was right for the task, someone was asked for 11 of 192 tasks in one set, up from 10, and for 68 of 360 in the other, up from 33. In return, someone whose CV has the one line that fits was the one we asked for 144 of 192 and 306 of 360 tasks, up from 0 and 1.

**What changed.**

- A CV or a link you share in the interview counts for the next task, also at the end of a long profile.
- The help beside profile.md says so, and how to take something out again.
- While a task waits for a match, its owner gets the kind of reason, without a score. The page reads the same as before.
- Repeated text in a long profile counts once, and runs stay quick.

## December 26, 2026 · An offer email says who it's from, and until when it counts

**Where it came from.** Josh Tan asked for Sourceful to keep improving through the holidays. Reading the email that offers someone a task, we saw that it began with "We think you may be a good fit" and never said who "we" are. If you told us your story weeks ago, you could easily take it for spam. It also gave the last day as "2026-12-27", which for some people was the wrong day.

**What we weighed.**

- *Which time to give.* An offer runs out at a set minute, and we don't know where you are. So the email gives the day and time in UTC and says so, and the page it links to has it in your own time. We leave off the seconds rather than round up, so an answer by the time in the email always counts.
- *What the links say.* "Accept this task" sounded as if pressing it was your yes. Now the links say that they take you to the page where you answer.
- *Answering by reply.* A reply doesn't count as a yes or a no, so the email says that too, before anyone waits for an answer that never comes.

**What changed.**

- The subject starts with "Task offer from Sourceful", and the first lines say what Sourceful is and why you get the email: there is a profile with your address.
- It says that nothing is sent until you confirm, and that it's fine to say no or not to answer.
- There is a plain text version with the same words and links, for mail programs that prefer it.

Who gets an offer, and for how long, stays as it was.

## December 26, 2026 · One answer for every accepted introduction

**Where it came from.** Josh Tan asked for Sourceful to keep improving through the holidays. Going through the form for AI agents once more, we saw that introducing someone a second time on the same day came back as an error, though nothing was wrong.

**What we weighed.**

- *One answer or several.* Every introduction we accept now gets the same answer, in words that hold each time: what happens now, which email to look for, and what to do if it isn't there.
- *Whose notes count.* The first ones of the day, as before. The person already has a link that goes with them, so we don't send a second email.
- *A date for the link.* We took it out of the answer. The email itself says how long the link works.

**What changed.**

- An agent, or a person using the form at `/agents`, reads "Thank you, we have your introduction" and what comes next. The answer takes about five seconds.
- If the person can't find an email from us, they can be introduced again a day later.
- For programs: `status` is now `accepted`, and `expiresAt` is gone. The guides for agents say what a `202` means.
- If a field needs fixing, the answer still says which one and how.

## December 26, 2026 · Who reads what you write on your profile

**Where it came from.** Josh Tan asked for Sourceful to keep improving through the holidays. Reading the dashboard again, we checked the "?" beside each of the three profile texts against what Sourceful really does. It said that others see your profile when they browse People. They see only your name. It didn't say that Sourceful's admins can read all three texts, or that the fellowship's reviewers can read one of them.

**What we weighed.**

- *Change the words, or change who can read.* Only the words. Who can read what is the same as before.
- *How much to say.* Every "?" answers the same questions: what the text is for, who can read it, whether it counts for matching, and what we add to it. The one for profile.md is longer, because more happens to that text.
- *Your CV.* We copy the start of it into your profile word for word, and people often put an address or a phone number there. That can happen with a CV you share as a link too. So the help suggests that you check.
- *A tooltip, or a window you open.* The help was a tooltip, which doesn't open on a touchscreen and can't be scrolled. Now it opens with a click, a tap or the keyboard, and scrolls when it doesn't fit. The "?" is as small as before, but the space around it opens the help too.

**What changed.**

- The help for profile.md, relationship.md and skill.md says who can read each text, and who can't.
- It says how each text is used for matching. relationship.md isn't.
- It says what we add from the interview, and that this may only count for matching after you save.
- The examples are made up, and it says Sourceful instead of Sail.

## December 26, 2026 · Follow the interview with a screen reader

**Where it came from.** Josh Tan asked for Sourceful to keep improving through the holidays. Reading the interview's code, we saw that someone who uses a screen reader heard "Assistant is typing", and then nothing. The answer was on the page, typed out letter by letter, and they had to go and look for it. Nothing said who had written what.

**What we weighed.**

- *When to read an answer out.* Following the typing would mean hearing it in pieces. So a screen reader gets the whole answer as soon as it comes in, once, while everyone else sees it typed out as before.
- *Where the keyboard is.* The message box used to switch off while you waited, and then you had to find it again. Now it keeps its place and doesn't take new text until the answer is there. On a touch screen it still switches off, so the keyboard makes room.
- *Saying things once.* Some problems were already read out from the note in the corner. Those aren't repeated.
- *Less motion.* If your device is set to reduce motion, an answer now appears at once, and the three dots stand still.

**What changed.**

- A screen reader reads each answer once, in full, and says when we start on a link or a CV, and when it's done or didn't work.
- Each message says who wrote it, "You said" or "Sourceful said", for screen readers only. After a reload, the old conversation stays quiet.
- The Tab key no longer stops at a hidden field next to the message box. The box has a thin line under it while you're in it.
- When a question opens below the chat, the newest message stays in view, unless you had scrolled up to read.

We checked this in a browser, by what it hands to a screen reader. We haven't tried it with a real one yet. If you use one, we'd love to hear how it goes.

## December 26, 2026 · When your agent tells us your last name, we keep it

**Where it came from.** Josh Tan asked for Sourceful to keep improving through the holidays. While making the form for AI agents clearer, we saw that an agent could give the last name of the person it introduces, and that we then dropped it without a word. So people were asked for something their agent had already told us.

**What we weighed.**

- *Where it goes.* Into the agent's notes, with a line that says the agent gave it. The person sees the notes when they create their account, and the interviewer goes through them with the person.
- *Filling it in for them.* We left the last name on the sign-up card empty. It's what an agent said, and the name on your account should be the one you give yourself.
- *The email.* It stays as it was, with only a first name and the agent's name in it.

**What changed.**

- A last name from an agent is in the notes, marked as from the agent and not confirmed. If it's wrong, tell the interviewer, and what you say counts.
- Without a last name, the notes read as before.
- A last name with a web address in it is sent back with a clear message, as a first name already was.

## December 26, 2026 · Every page has a name in your browser

**Where it came from.** Looking through Sourceful with several tabs open. Only the profile page and the "page not found" page had a title. For every other page, the browser tab, your history and a saved bookmark showed just the address, and a screen reader had no name to read out.

**What we weighed.**

- *What a title may say.* Titles stay in your browser's history, where the next person at the same computer can read them. So a title says what kind of page it is, and never whose: no names, no tasks, and nothing from an invitation or an offer link.
- *One list, or a title in each page.* We keep one list, by address. That way the title is already right while a page is still loading, and there is never more than one. A test checks that every page is on it.
- *When your sign-in runs out.* The page is then hidden behind "Sign in again", so that's what the tab says too, until you're back.

**What changed.**

- Every page has a title, such as "Sign in · Sourceful", "Dashboard · Sourceful" or "Task offer · Sourceful". It follows you when you move to another page or go back.
- While Sourceful itself is still loading, the tab says "Sourceful" instead of the address.

## December 26, 2026 · The admin page on matching says what its numbers mean

**Where it came from.** Josh Tan asked for Sourceful to keep improving through the holidays. Reading the admin page on matching again, we saw two numbers that didn't go together. With two people who said yes, two who said no and four who hadn't answered yet, it showed 25% accepted and 50% declined. Everything else on the page was in the matcher's own words, such as "Propose", "Avg conf." and "Top score 0.05 below threshold 0.12".

**What we weighed.**

- *A share of what.* Yes, no and "ran out without an answer" are now shares of the offers that are over, so they add up to 100%. Someone who is still thinking about it hasn't said anything yet, so those offers stand beside the shares, as a number.
- *When someone drops out later.* Their yes still counts. These numbers are about how people answer, and not about who has the task today.
- *When our email couldn't be sent.* Nobody was asked, so that isn't an offer. The page says how often it happened, and not to whom.
- *No numbers yet.* 0% would look like everyone said no. When there is nothing to count, the page says that instead.
- *Keeping the scores.* Admins need them, so they stay, inside a sentence that says what they mean.

**What changed.**

- The page explains what a run, an offer and a score are, and each share says what it's a share of.
- Each run says why it chose someone or nobody, in a sentence.
- Times and days are the ones where you are. They were UTC, without saying so.
- The numbers in the chart are in a table too, for screen readers and anyone who prefers to read them.
- The box for test runs shows only where the made-up people for testing are.
- If the latest runs can't be loaded, the page says so. Before, it said "No runs yet".

## December 26, 2026 · Your name, spelled your way

**Where it came from.** Building and reviewing "Link to your CV and we'll read it", below. We tried made-up pages like the ones many universities still have, and Zoë Müller from Köln came out as "Zo� M�ller, Universit�t K�ln". That name is also what we fill in on the sign-up card, so it was a poor hello.

**What we weighed.**

- *Whom to believe.* Older pages use other character sets than most of the web does now, and say so in up to three places, not always the same. We follow the order browsers do: how the file starts, then the server, then the page.
- *When a page is plainly newer than its server says.* Some servers name one old set for every page they have. If a page reads well as UTF-8, the set most of the web uses, we read it that way, so pages like that still come out right.
- *Not guessing.* A page that names no set, or one we don't know, is read as before.
- *Pictures stay out.* In some older sets almost any bytes look like letters. So we check whether something is words before we read it that way.

**What changed.**

- Names and words on a page you link to come out right in Greek, Cyrillic, Hebrew, Arabic, Thai, Chinese, Japanese, Korean and accented letters, also on older pages. The same goes for a linked text file, if its server says which set it's in.
- Characters that a page writes as a code are shown as themselves: `Ana&#8217;s lab &amp; garden` is now "Ana’s lab & garden".
- The name we suggest from a page's title keeps its hyphen, so Anne-Marie is no longer just Anne.
- A PDF or Word CV that writes about web code, such as `</p>`, keeps everything in angle brackets, an email address included.

## December 26, 2026 · A zoomed-in interview opens at its top

**Where it came from.** When we made it possible to zoom in on every page, the review of that change found that at 400% the front page opened a little way down. "Sourceful" and "Login" were out of view, and you had to find out that you could scroll up. While we looked into it, we saw something else: if you scrolled up to read while an answer was being typed out, at any size, the chat pulled you back down.

**What we weighed.**

- *What should move.* Zoomed in, the chat scrolls, and so does the page around it. Before you've said anything, only the chat moves now, so the page stays at its top. Once you're talking, both move, because otherwise the newest message could be below the edge of the screen.
- *When to stop following.* As soon as you scroll up, even a little. We follow again when you come back down to the newest message, or when you do something new, like sending a message or adding a link.
- *Gliding or stepping.* The chat used to glide down all the time while text was typed out, and that swallowed your own scrolling. Now it moves a line at a time. It still glides to a new message, unless your device asks for less motion.

**What changed.**

- Zoomed in, the front page opens with "Sourceful" and "Login" in view.
- If you scroll up to read, you stay there, also when a new message comes in.
- An unfinished conversation still opens at its newest message.
- If your device is set to reduce motion, the chat jumps to a new message instead of gliding.

## December 26, 2026 · Agents hear what to fix in an introduction

**Where it came from.** Josh Tan asked for Sourceful to keep improving through the holidays. On `/agents`, someone's AI agent can introduce the person it helps. Reading that page again, we saw that a link written the usual way, `linkedin.com/in/ana`, was refused with "A few fields need another look", and no word on which ones. A sixth link was left out without telling anyone.

**What we weighed.**

- *One set of sentences.* The page and the API now use the same check and the same words, so an agent gets the same advice at either door. The page makes the check before it sends anything, so nobody waits to hear that a field is empty.
- *Agents that already use the API.* `message` and `issues` are still there, in the same shape. The new list, `fields`, comes next to them, because `issues` can say that something about the person is wrong, but not that it's their email.
- *Cutting off or telling.* The boxes used to stop at their limit, so the end of a long pasted text just went missing. Now all of it stays, and the page says how much fits.
- *What counts as a link.* We put "https://" in front of something like `example.org/ana`. A plain word or an email address isn't a page, so we ask about it instead of guessing.

**What changed.**

- The form on `/agents` says which fields need another look and what to do, next to each one. What you typed stays.
- Links work with or without "https://", in the form and through the API. With more than five, the form asks you to choose.
- An agent that uses the API reads what to fix in one message, and as a list for a program. `/agents.md` and `/api/agents` explain it.
- A hidden character that we can't save, which can come along with pasted text, gets a plain answer too. Before, it looked like something broke on our side.
- A screen reader hears when something needs fixing, and the keyboard goes to the first field to fix. After sending, it goes to the thank-you.

## December 26, 2026 · Set limits for reading CV files

**Where it came from.** Building and reviewing "Link to your CV and we'll read it", below. A CV can now come from an upload, a link or an email, and all three go through one reader. So we gave that reader clear limits.

**What we weighed.**

- *Where to read.* Reading a CV kept the whole server busy until it was done. Now each PDF or DOCX is read in a small process of its own, which can stop at any moment while everyone else carries on.
- *How much is enough.* We made CVs the way people do: in Word, LibreOffice, LaTeX and a browser, with big photos, as scans, and up to hundreds of pages. The longest took about one second and 180 MB. The limits are 8 seconds and 400 MB.
- *How many files from one person.* 40 files and links in ten minutes, which is meant to be enough for a room full of people who share one connection. It's four at a time, so in that room a fifth person may have to try again a minute later.

**What changed.**

- A file that takes too much to read gets the message you'd get for any file we can't open, with a suggestion to try another format.
- Two files are read at a time and the others wait their turn. If it takes too long, we ask you to try again in a minute.
- The words we get from a CV are the same as before.

## December 26, 2026 · A yes gets you the task by email, and the owner knows when it didn't

**Where it came from.** Josh Tan asked for Sourceful to keep improving through the holidays. While checking what the dashboard's assistant says, we found that some volunteers never get the email with their task: if whoever posted it isn't in an organization, we skipped it. The volunteer could read that no email went out. The person who posted the task couldn't, and would think all was well.

**What we weighed.**

- *Why it needed an organization at all.* For its name in the email, and for the organization's own message log. A volunteer's email can do without both. The offer already went to the same person, with the same task in it.
- *Notify addresses still need one.* The owner types those in. Without this rule, anyone who signs up could have us write to whomever they like.
- *One yes, one email.* It's noted on the task and in our list of emails, so opening the task again, or adding an organization later, doesn't send a second one.
- *Only saying it when it's sure.* Sometimes a mail service gives no clear answer, and the email may have arrived. Then we don't tell the owner that it failed.
- *What the owner needs.* When it happened and what to do, in plain words. Not why, and not who the volunteer is.

**What changed.**

- If you say yes to a task, you get its email, also when the task has no organization.
- If a task's email didn't go out, your task list and the task say so, with the time and how to try again. That goes away once an email does go out, or once the task passes to someone else.
- The dashboard's assistant knows about both.

## December 26, 2026 · "Forget it" forgets all of it

**Where it came from.** The review of "Forgetting one link leaves the others alone", below, found a few places where a link you turned down in the interview still left something behind. "Leave it out", which you see when saving fails, kept the card. A sign-up form that was already open kept the name we had read from the page. And after the last "No, forget it", the keyboard was back at the top of the page.

**What we weighed.**

- *What to do with the link's address.* The whole address stayed in the chat. Now only the site's name does, so you can still see which link it was. If you wrote the address inside a message of your own, or in one you haven't sent yet, the site's name takes its place there too. All your other words stay.
- *How exact to be.* A short link can lead to another page, so we look for both addresses. We also find one without "https://" or with a comma right after it. Another page on the same site is left alone, and so is a link you keep.
- *Where the keyboard goes.* To the next question if there is one, and otherwise to the message box, because that's where you go on. On a phone or tablet it stops just before the box, so the on-screen keyboard doesn't jump up. If you've already moved on to something else, we leave you there.

**What changed.**

- "Leave it out" now does the same as "No, forget it", for links and CVs: the card goes, and so does everything we read. If the save may have reached your profile after all, the chat says so.
- The address of a forgotten link is left out of the chat, and of what is saved from it.
- An open sign-up form drops the name it took from a forgotten link. What you typed yourself stays.
- A new question waits a moment before it takes an answer, so a double click on "No" can't answer the next one too.
- A screen reader hears once what was left out.
- We no longer say that we use search snippets when you add a link.

## December 26, 2026 · The dashboard's assistant knows today's page

**Where it came from.** Josh Tan asked for Sourceful to keep improving through the holidays. Reading what the chat on the dashboard is told before it answers, we found it out of date. It heard about your twelve oldest tasks and called them your current ones. It didn't know which were done, it described a page that has changed since, and it introduced itself with a name that isn't Sourceful's.

**What we weighed.**

- *How many tasks to tell it about.* The twenty newest, and how many there are in all. If you ask about an older one, it can say that it wasn't told about it, and send you to your list.
- *What to say about each.* The title, the status, the day it was made, and the short lines your page has, like "Match offer pending" or "A reply came". The assistant runs on an outside model, so it doesn't get descriptions, or the names of the people involved.
- *Titles are other people's words too.* They are often copied from a document. So they come as a list of names, with a note not to follow anything in them. Email addresses and links in a title are left out.
- *Saying "I don't know".* We'd rather it did that than guess, and it's asked to say where on the page to look.
- *Keeping it true.* The page will change again. A test now checks that every button and label the assistant mentions is really there.

**What changed.**

- The assistant knows your newest tasks first, how each is going, and when there are more.
- It knows how the page works today: one document can give several tasks, you're told about a yes or a reply, and your organization's agent can take on a task.
- It speaks as Sourceful, and doesn't say that it did something it can't do.

## December 26, 2026 · Link to your CV and we'll read it

**Where it came from.** In the interview you can add a link, and we start your profile from it. For many people that link is their CV, as a PDF. We read every link as if it were a web page, so a PDF ended up in the notes about you as code. We found this by trying it with a made-up CV.

**What we weighed.**

- *How to tell what a link opens.* The address isn't enough: a page can end in `.pdf`, and a CV can sit at an address that says nothing. We look at how the file starts, then at what the site calls it. The ending of the address only counts when the site doesn't say.
- *One reader for CVs.* A linked CV goes through the same reader as an uploaded one, so you get the same words, and the same plain message if it's empty, a scan, locked or broken.
- *Which address to keep.* Shared files often open at a temporary address. We keep the one you gave us, so the link on your profile still works later.
- *The web search.* We also looked each link up in a search service, for a line or two of background. We only need the page you chose, so we dropped it.

**What changed.**

- You can link to a CV as a PDF, DOCX, TXT or MD file of up to 3 MB, the same as for an upload.
- If a link opens a picture, a zip or something else we can't read, we say so and suggest uploading your CV or telling us in the chat.
- We read only the page or file you link to.
- From a very long PDF, linked or uploaded, we read the first 200 pages.
- Web pages are read as before. One that's sent as plain text no longer keeps its code.

## December 26, 2026 · Forgetting one link leaves the others alone

**Where it came from.** The review of "Adding a link keeps what you wrote", below, noticed it. Someone adds two links in the interview, signs in, says yes to one and "No, forget it" to the other. The preview cards of both disappeared. The link they kept was safe on their profile, but it looked gone.

**What we weighed.**

- *Whose details a card shows.* All cards showed the newest link, so with two links the first card had the second one's details. A card can only stay by itself if it knows what it is about. Now each keeps its own.
- *Taking the card away, or leaving a line.* When nothing came after the forgotten link, a reload put "I'm adding a link" back in the message box, as if it had never been sent. So a short line takes the card's place: "We've left out the link …".

**What changed.**

- "No, forget it" takes away the cards of that link only. A reload shows the same ones.
- Each card shows its own link's details, and "Create account" on a card starts with the name on that card.
- Nothing changes in what is saved to a profile.

## December 26, 2026 · A translator is asked to translate

**Where it came from.** Josh Tan asked for Sourceful to keep improving through the holidays. The matcher only saw words that were exactly equal, in the letters a to z. A made-up "Translator, translating leaflets" shared nothing with a task that said "translate". Somebody who wrote their profile in Ukrainian, Greek or Arabic could never be asked at all, and "português" didn't match "portugues". The reviews of "Telling us more doesn't cost you a match", below, asked for this next.

**What we weighed.**

- *Our own rules, or a package or a model.* We wrote about twenty rules for English endings, with a list of forms that follow no rule ("taught") and a list of words that only look alike ("poster" and "post", "marketing" and "market"). It's quick, it costs nothing, and anyone can read why two words match. We went through the 30,000 most common English words to see what the rules bring together, and that's where most of the second list comes from.
- *Who else gets asked.* More words match now, also by chance: "Model trains" for "Train new telephone volunteers". We tried 40 new tasks on a finished set of rules, with someone who fits and someone chosen to trip it up. Tried alone, 40 of those who fit are asked, where it was 21. Of the others it's 21, where it was 6. When the two are up against each other, the one who fits is asked for 32 tasks and the other for none, where it was 20 and 5. We think that's a good trade, because a real task has many people to choose from.
- *A list of skills on separate lines.* A list of 45 skills was asked for 8 of 10 tasks. Each line now counts as two words or more when we look at how long a profile is, and it's 3 of 10. Joining the lines into one would have done more, but then one more line could cost you a task.
- *Two mistakes that came with it.* "Clean driving licence" suddenly fit "Drive the minibus", and a developer fit a task that said "no developer needed". A driving licence on a profile now counts as one word of its own, and what a task says it doesn't need is left out.

**What changed.**

- Other forms of a word count as the same word: translate, translating, translation and translator, or garden, gardens and gardening. British and American spellings like "organise" and "organize" do too.
- Profiles and tasks in other alphabets are read, and accents make no difference. Small words such as "for" and "we" are skipped in Russian, Ukrainian, Greek, Arabic, Hindi, Thai, Chinese and Japanese, and so are ones with an accent, like "für" and "não".
- The benchmark has four new tasks and 14 new short profiles. All the earlier answers stayed the same, and 11 people with a short profile who fit are now asked and weren't before.
- What it still can't do: match between languages, or see that two different forms of a word in Russian or Greek belong together. That one is for English only.

## December 26, 2026 · Answer an offer without signing in again

**Where it came from.** The review of "A fresh page when you sign in or out", below. You don't need an account to answer an offer of a task. But if you were signed in with an offer open and your sign-in ran out, "Sign in again" covered the page, and you had to do that before you could say yes or no.

**What we weighed.**

- *Which pages stay open.* Only the offer. Every other page is about your account, so it still asks you to sign in again.
- *How long the offer stays.* As long as you're on it. When you leave it, the link in your email is the way back, and the back button isn't. That can cost you a click, and it keeps an offer with the person it was opened for.
- *Loading the page again.* Our first version kept the offer. Now that counts as leaving too, so there is one rule.

**What changed.**

- If your sign-in runs out while you're reading an offer, the offer stays, and you can answer it.
- If you sign out, or someone else signs in, a page with an offer open goes to the home page.

## December 26, 2026 · Tidier task references from agents

**Where it came from.** Reading how an organization's software agent and Sourceful both write about the same task, after "A task's email isn't sent twice when our note about it is lost", below.

**What we weighed.**

- *Refusing a request, or leaving a part out.* An agent that is already connected should keep working. So a field we don't use is left out, and the rest of its request is kept.
- *Whose names are whose.* Agents give each message a key, so the same one isn't saved twice. Two organizations could pick the same key without knowing. Now each has its own set, and so does Sourceful.

**What changed.**

- A message from an agent is linked to a task when that task belongs to the agent's organization. Otherwise it is saved without a task.
- References that Sourceful writes on a task, about its own messages and replies, come from Sourceful. Agents add their own next to them, as before.
- Messages an agent sent earlier are still recognized when it sends them again.
- If a line of our own can't be added to the message log because its key is in use, the server log says so.
- The [gateway guide](ARCHITECTURE-AGENT-GATEWAY.md) explains this for people who build agents.

## December 26, 2026 · After a yes, the page says whether the email went out

**Where it came from.** When someone says yes to a task, we send them an email with it. The page they said yes on could only say that an email "may" come, because the server didn't tell it what became of the email. A volunteer couldn't know whether to look for it, or whether there was nothing to find.

**What we weighed.**

- *Three answers instead of two.* Sometimes nobody can tell: the email is still on its way, or the mail service gave no clear answer. Then the page keeps the careful words it had.
- *When we may say that it didn't go out.* Only when every try was refused, or when we never tried because email isn't set up. AgentMail's own software tries again when the service has trouble, without saying so. We do those tries ourselves now, up to three as before, so we know what each one came to.
- *Remembering it.* The answer comes from the notes we already keep about emails, so it's the same right after the yes and days later. It also changes if the task is opened again and the email goes out after all.
- *Someone who had the task before.* We send a task's email to each person once. So the page says to look for the earlier one.
- *What the page may give away.* Whoever has the link can read it. It hears yes, no or nothing, and never an address or a reason.

**What changed.**

- If the email went out, the page says so.
- If it didn't, the page says that too, and that the yes still counts. The task is on the page, and the link opens it again.
- If we can't tell, the words are as before.
- For emails from before this change, the page can say that one went out, but not that one didn't.

## December 26, 2026 · Telling us more doesn't cost you a match

**Where it came from.** Josh Tan asked for Sourceful to keep improving through the holidays. Trying the matcher on longer profiles, we found that the more you told us about yourself, the less likely you were to be asked. We counted the words you share with a task out of all the words of both, so every extra line sank the score. A made-up translator was a clear match with one line about translating. After adding a CV, they lost the task to someone who had only written that they like Portuguese food.

**What we weighed.**

- *Counting only how much of the task you cover.* Then nothing you add can hurt. But a made-up person who mentions a bit of everything came first for seven of our 30 examples, and Sourceful got only 15 right.
- *Letting the length of a profile count for less.* We tried it two ways and got 25 right each time. The translator with a CV still lost to the one who likes Portuguese food.
- *Looking at the closest part.* This is what we chose. We look for the two or three sentences of your profile that fit the task best, and judge those. Whatever else you've written can't hide them.
- *When a profile is only a few words.* The reviews caught us twice here. In our first version, "Arabic translator" was no longer enough to be asked to translate a leaflet into Arabic. In the second it was, but only if no other member shared even a word with the task. We also tried a list of words that say where a task is or who it's for, like "club" and "village", to ask fewer people who don't fit. On new examples it turned away as many who do, like a bus driver for the community bus, so we dropped it. Now a few words can score well by themselves, a little less with everything you add, and never as well as a full description can.
- *When two people fit equally well.* A very long profile has a line for nearly everything, so it loses up to a fifth of its score, and a bit more if it shares only one word with the task. That can cost someone with a long CV a close call. If they share more than one word with the task, it's never the reason that nobody is asked.

**What changed.**

- Adding a CV or a link to your profile no longer spoils a good match.
- A long task, or one that comes with pages of notes, now finds the person it needs. That was one of our known misses.
- If your profile is only a few words, you're asked about as often as before, also when many other members share a word with the task. That now holds after you add a CV too, though not every time.
- We still ask people who don't fit when a word happens to match, as often as before: "Minibus passenger" and "Minibus mechanic" look alike to a matcher that only compares words. That's for a next change.
- We added 66 tasks, each with a short profile that fits and one that doesn't, and tests that put people among 20 other members.
- Six new examples check the rest: one line, the same person with a CV, a long task, a bit of everything, and two where a word in passing isn't enough. Sourceful gets 28 of 30 right, and the other two are still listed as known misses.

## December 26, 2026 · The invite page gets just what it shows

**Where it came from.** Tidying up after "If your invite link doesn't work, we say so", below. The invite page was handed a long list of fields, and used only a few.

**What we weighed.**

- *The note that came with your invite.* It stays. You should be able to read what it says about you, and put it right.
- *One rule in one place.* The page, the server and the interviewer share one idea of what an invite brings along, so the next change is easier.

**What changed.**

- The page gets the fields it shows, and no longer carries ones it never used.
- If you open an invite you came in with before and log in after that, what came with it appears without a reload.
- Which invites work hasn't changed.

## December 26, 2026 · The email with a task says what's true

**Where it came from.** Reading the emails a volunteer gets, one after the other. Someone says yes on Sourceful, and the email with their task opens with the name of a product they have never heard of. It ends with "Replies are reviewed by your contact", but the person who posted the task only sees that a reply came. A volunteer could wait for an answer to a question nobody had read.

**What we weighed.**

- *Leaving out how replies work.* Shorter, but then people assume that someone reads them, as with any other email.
- *Who gets these words.* A volunteer who said yes, a contact whose address the owner entered, and the owner, whose Telegram message uses them too. So the first line doesn't say "you said yes", and nothing in it is untrue for any of them.
- *What comes first.* Our first version explained replies and ended with what to do. The review pointed out that most volunteers don't know who posted the task, and that a reply shows their name. So what to do comes first now, and the name is mentioned.
- *Whether owners should be able to read replies.* That isn't settled here. If the answer becomes yes, one sentence changes.

**What changed.**

- The first line says that the task comes through Sourceful, and which organization the person who posted it is in.
- The end starts with what to do if you can't do the task or have a question: tell the person who posted it, if you know them. If you don't, reply within 90 days, from the address we wrote to.
- It then says what they see: that a reply came, but not what you wrote. If you said yes on Sourceful, they may see your name too, which their page doesn't show before you reply.
- If the organization uses a software agent here, the email says that it may get your reply.
- No new email goes out, and the other emails are as they were.

## December 26, 2026 · A task's email isn't sent twice when our note about it is lost

**Where it came from.** The review of "If our own record of an email can't be saved, the server log says so", below. When a task's email goes out, the task keeps a note of it. If that note couldn't be saved, putting the task back to draft and opening it again sent the volunteer the same email a second time.

**What we weighed.**

- *What else shows that it went out.* We write it down in two more places: our list of emails and the organization's message log. Either one is enough now. A line that says the email was refused isn't.
- *Whose email it was.* A task can move from one volunteer to the next, and the next one needs their own copy. So both places now say whom the email was for, not only where it went.
- *When nothing could be saved.* Then we can't know, and it goes out again if the task is opened again. A second copy is a small nuisance. A volunteer who never hears about the task is worse.

**What changed.**

- Opening a task again doesn't repeat its email, or the Telegram message to the person who posted it, as long as one of our records has it.
- If the volunteer writes back, their reply still finds the task, also when the note is missing.
- If nothing could be saved, the server log says that a second copy may go out, and for which task. It doesn't say to whom.

## December 26, 2026 · If your invite link doesn't work, we say so

**Where it came from.** Trying invite links on a copy of the site. Someone who opened one that had expired, was used up or was cancelled saw the ordinary home page. Only after "Help me onboard" did a line such as "INVITE STATUS: EXPIRED TIME" turn up, and a link with a piece missing said nothing at all.

**What we weighed.**

- *One sentence for everything.* Simpler, but what helps is different each time. If part of the link is missing, opening it again may be enough. If it was used up, it may have been you who used it.
- *Not letting people in.* No. You can always carry on without an invite, and the note says so.
- *People who come back.* An invite for one person stops working once that person has used it. If you're logged in and came in through it, it did its job, so we don't mention it.
- *When we can't tell.* If the check itself goes wrong, we say that, and don't call your invite bad.

**What changed.**

- A note above the first message says that the invite doesn't work, why, and what you can do. There is one for each case: expired, already used, cancelled, or a link that isn't complete.
- An invite that works no longer shows "INVITE STATUS: VALID", since there's nothing you need to do about it.
- The fellowship page brings its own invite, so its note doesn't tell you to ask whoever sent it.
- If you carry on without it, you start fresh: we don't greet you with the name on the invite, and you type your own name and email. Before, an invite someone else had used kept their address in the form, and you couldn't change it.
- Which invites work hasn't changed.

## December 26, 2026 · If an offer never went out, you hear about it and can ask again

**Where it came from.** The review of "If our own record of an email can't be saved, the server log says so", below. When you ask for a match, we email an offer to a volunteer. If the mail service refused that email, nobody had been asked, but your task still said that an offer was waiting for an answer. You couldn't ask again until it ran out a week later.

**What we weighed.**

- *When we can't be sure.* If the connection drops while we're sending, the volunteer may have the email. Then the offer stays open, so that their yes still counts. We only take an offer back when the mail service said no, or when email isn't set up.
- *Closing the offer or removing it.* A closed offer would have to be called "ran out" or "turned down", and neither happened. So we remove it. We still keep a note that we tried.
- *Asking the next volunteer right away by ourselves.* If the trouble is with our email and not with one address, that would try one person after another for nothing. For now you decide when to ask again.
- *Who gets asked next.* Someone we couldn't reach goes to the back of the line for that task, so one bad address can't hold it up. If nobody else fits, we try again, starting with whoever we tried longest ago. Our first version went back to the best fit each time, and the review found that this could leave someone waiting for good. If the trouble was on our side, like a wrong key, nobody loses their place.

**What changed.**

- If the email didn't go out, you read that nobody has been asked, and you can ask for a match again right away. It doesn't say who it would have been.
- Someone who never got the email doesn't count as asked, or as having said no.
- If a volunteer says no and the email to the next one is refused, their no is still saved, and they don't see an error.
- Pressing the button twice at the same moment sends one offer, not two.

## December 26, 2026 · Keep typing when you get a new role

**Where it came from.** Reviewing "A fresh page when you sign in or out", below. When an admin gave you a role, your open page loaded again by itself, and anything half-written was gone.

**What we weighed.**

- *Asking first, or keeping the text.* Carrying text over to a new page means knowing about every box you can type in. Leaving the page as it is keeps all of them, so you choose when to move on.
- *When a role is taken away.* The page still starts fresh at once, and what you were typing goes with it. We thought about keeping that text too, but it can sit next to things you may no longer see, and those have to go first.

**What changed.**

- If your new role opens more, the page stays as it is. A note at the top says what you can open now, and takes you there when you're ready.
- Tasks you've found in a document keep the organization shown beside them.
- If it opens less, or someone else signs in, the page starts fresh right away, as before.

## December 26, 2026 · You can zoom in on your phone

**Where it came from.** Much of our text is small, and the site told phones not to let you make it bigger. On many Android phones, pinching did nothing at all.

**What we weighed.**

- *Only taking the block away.* It was most likely there because iPhones zoom in by themselves when you tap a field with small text. So on touch screens, what you type is now at least 16 pixels, which is the size where iPhones leave the page alone.
- *Making all text bigger.* Tempting, but that's a change to how the whole site looks, and it deserves its own conversation. With a mouse, everything looks as it did.
- *Zooming in on a computer.* While we were there, we tried every page at 200% and 400%, and with large text on a phone. The dashboard ran out of room: what you'd opened in it was squeezed to nothing. The login box lost its button off the edge. Both now scroll.

**What changed.**

- You can pinch to zoom on every page.
- On a touch screen, the words in fields and menus are easier to read, and tapping one shouldn't make an iPhone jump. We couldn't try a real iPhone, so if yours still does, please tell us.
- Zoomed far in, or with large text, the dashboard, the interview, the login box and "Sign in again" scroll, so you can get to everything.

## December 26, 2026 · If our own record of an email can't be saved, the server log says so

**Where it came from.** The review of the change that made tasks remember the emails that went out. We keep a list of which emails were sent, skipped or failed. When a line in it couldn't be saved, nothing said so, and the list could have gaps that nobody would notice.

**What we weighed.**

- *Stopping the email.* No. The email matters more than our list, so it goes out either way, and nobody gets it twice because a line is missing.
- *Telling the person who sent it.* There is nothing for them to do about it, and "something went wrong" could make them send it again. So it only goes to the server log.
- *What the log may say.* Which kind of email it was, whether it went out, and which task it was for. Never the address, the subject, a link or anything from the message.

**What changed.**

- This covers the email with a task, the offer of a task, and an admin's test email to a member. They now share one piece of code instead of three copies.
- We found one more slip on the way. If an offer went out but the organization's message log couldn't be written, we noted the offer as failed. Now it counts as sent.

## December 26, 2026 · A reply without a name isn't taken for the volunteer's

**Where it came from.** Reviewing "When a volunteer drops out, someone else can take the task". If you posted a task, its page tells you when someone says yes, and that it doesn't show who it was. Once an email reply came, that last part went away, even when we had no name for the writer. The note then read as if your volunteer had written, and it may have been the task's own contact.

**What we weighed.** We could have only kept the sentence that was lost. But a yes with a reply right behind it still reads like one person, so the note now says that it may not be. We could also have said that it was the contact, but we don't always know that.

**What changed.**

- After a yes, a reply without a name comes with "It may not be from the person who said yes."
- The note goes on saying that the page doesn't show who said yes, unless the latest reply since then has their name.

## December 26, 2026 · The old dossier page opens your dashboard

**Where it came from.** Reading through the code, we found a page that nothing links to any more. It said "Task execution moved off-platform", which wouldn't mean much to anyone who landed on it.

**What we weighed.** We could have removed the address along with the page. But someone may still have it bookmarked, and "page not found" is no help to them.

**What changed.** The page is gone. An old link to it now opens your dashboard. If you aren't signed in, you're asked to sign in first, and then you go on to the dashboard.

## December 26, 2026 · A fresh page when you sign in or out

**Where it came from.** Going over what happens on the page around signing in and out.

**What we weighed.**

- *Resetting each part, or loading the page again.* We could have reset every part of the page by itself, but each new part would have to be added to that list. Loading the page again needs no list. It takes a moment, and only when someone signs out or changes accounts.
- *What you were typing.* Our first version loaded the page again when your sign-in ran out too, and that threw away anything half-written. Now the page waits for you instead.
- *Your conversation.* If you start a conversation and then create an account or sign in, it stays with you, as before.

**What changed.**

- The page starts fresh when you sign out, when you sign in with another account, and when your role changes.
- Other tabs you have open follow along.
- If your sign-in runs out, the page asks you to sign in again right where you are. Then you carry on, with what you were typing still there, and a link or CV that was waiting is added.
- The fellowship review page asks you to sign in first, as the admin page does, and brings you back.
- If we can't reach the server to check, the page stays as it is, and so does what you were typing.

## December 26, 2026 · When a volunteer drops out, someone else can take the task

**Where it came from.** Trying out what happens after "If you posted a task, you can see that someone said yes", below. We put a task back to draft and offered it to a second volunteer. They said yes, and read that the task had already found someone. The first volunteer still had it, and nobody could change that.

**What we weighed.**

- *When to let the first volunteer go.* We could have done it as soon as the task goes back to draft. But people do that to fix a typo, and that shouldn't cost anyone their task. So it happens when you ask for a new match.
- *Telling the first volunteer.* That would be a new kind of email, so we haven't added one. The link from their offer now says that the task has moved on.
- *Asking them again.* Someone who has been let go isn't offered the same task again, just like someone who said no.
- *If we find nobody new.* The first volunteer is still let go. You asked for someone else, and it would be odd if the answer depended on who we found.

**What changed.**

- The next volunteer can say yes, and gets the email with the task. Nobody gets that email twice.
- A reply from someone who no longer has the task is set aside. A reply from the person who has it now is filed with their name, as before.
- When someone says yes, your task tells you how to edit it and keep them, and what a new match would mean. After you ask for one, it says that the task isn't theirs any more.
- If a task was opened with a notify address and a volunteer takes it on later, they get the email too. Before, it only went to the first address. Replies from that address still count, for as long as it's on the task.
- Tasks that were already stuck work again. If an offer is out, that person can say yes. If it ran out, you can ask for a new match.

## December 26, 2026 · If you posted a task, you can see that someone said yes

**Where it came from.** The review of "After you say yes, you know what happens next", below. It signed in as the person who posted a task, just after a volunteer had said yes. The task had turned from draft to open, and nothing said why.

**What we weighed.**

- *Saying who.* For now the page says only that someone said yes. It tells you it doesn't show who, so you don't go looking.
- *Saying that the volunteer has been emailed.* Often they have, but not always, so the page doesn't claim it.
- *What happens to the note later.* You can put the task back to draft, offer it again or finish it, and that yes still happened. So the note stays and gives the date, instead of sounding like news.

**What changed.**

- In your list, the task says "Someone said yes on Dec 26, 2026". The review found that without the date, an old yes could look like the answer to a newer offer.
- When you open the task, a sentence says that someone we offered it to said yes, and when.
- If email replies come too, the list tells you about whichever came last, the yes or a reply. The task itself shows both, in the order they came.

## December 26, 2026 · Adding a link keeps what you wrote

**Where it came from.** Trying out the interview as someone who already has an account. We wrote a profile by hand, added a link, and our own words were gone: the text from the page had taken the place of the bio, the profile and the relationship notes. A CV had the opposite problem. We said it would go on your profile, and it never did.

**What we weighed.**

- *Asking first.* We could have asked "Replace your profile?" each time. But nobody adds a link to lose what they wrote, so there's no good reason to offer that. New text now always goes below yours, under its own heading.
- *Relationship notes.* A link used to write the name of the page there. That says nothing about the people you know, and the link is on your profile already, so your notes are left alone.
- *Adding the same thing again.* A page's summary can come out a little differently each time, so we go by the page's address. For a CV, we go by what it says.
- *Signing in to an account you already have.* We first added what was waiting right away. But your profile has a life of its own by then, so now we ask before we add anything to it. A new account starts empty, so there we don't.
- *Emptying a field.* If you clear a field on your dashboard, it stays clear. The server can't tell a slip from a decision, so we made the part that adds things careful instead.

**What changed.**

- A link or a CV goes on your profile below what you wrote. Only an empty bio is filled in.
- This works if you're signed in or make an account. If you add something first and then sign in to an account you already have, we ask about each thing, and "No" forgets it.
- If you add several, all of them are kept, not only the last.
- We read your profile right before saving. If we can't read it, we don't write anything. If saving fails, we say so, and you can try again or leave it out.
- If your profile is full, we tell you, and it stays whole.
- We only talk about making an account to people who aren't signed in.

## December 26, 2026 · When a form can't be saved, it says what to fix

**Where it came from.** Trying the dashboard with the kind of slips people make. If you cleared your first name and pressed Save, the message was "[object Object]". Making an account with half an email address said "Invalid input". And without a connection, the button said "Saving..." and nothing else, for as long as you cared to wait.

**What we weighed.**

- *Where to fix it.* The server already says which field is wrong, only not in words for people. We turn that into sentences on the page, in one place that signing up, signing in and the dashboard share. What the server accepts hasn't changed.
- *Passing on what the server says.* If it's a sentence written for you, you see it as it is. Codes, error pages and notes about our setup stay out, and you get a plain sentence.
- *Saving by itself once you're back online.* That is what the dashboard quietly did. But you couldn't tell, and closing the tab lost your words. Now it tells you straight away, and you press Save again.

**What changed.**

- The message names each field and what to do, such as "First name can't be empty. Last name is too long. Keep it to 50 characters or fewer."
- If you've been signed out, it says so, and how to carry on without losing what you typed.
- If there's no connection, or something breaks on our side, it says that. What you typed stays in the form.
- These messages stay up for ten seconds instead of five, so there's time to read them. Screen readers say them out loud, as before.

## December 26, 2026 · After you say yes, you know what happens next

**Where it came from.** Reading the offer page the way a volunteer would. If you said yes, it answered "You've accepted this task." and stopped there. Until then it said "Status: pending · expires 2026-01-02", which is how computers talk to each other.

**What we weighed.**

- *Promising the email.* A yes sends the volunteer an email with the task, but not always: email may be switched off, sending may fail, or the task's email may have gone out before. The page isn't told which it was. So it says an email may come, and that nobody has to wait for it.
- *Telling the page whether it went out.* That would be clearer still, and needs a change behind the page. We left it for later, so this one stays small.
- *What the person who posted the task sees.* Our first version said they could see that someone said yes. The review signed in as them and found only that the task was now open. So we took it out, and say what is true today.

**What changed.**

- After a yes, the page thanks you, says what may land in your inbox, and that you can start from the description if nothing does. It also says we don't message the person who posted the task, so it helps to tell them if you know them.
- After a no, it thanks you, and you're done.
- After either, the page moves to that message, so it isn't out of sight above a long task.
- The last moment to answer is written out, like "January 2, 2027 at 1:40 AM", in your own time zone.
- If the link is wrong, the connection drops or something breaks on our side, you read a plain sentence about what to do. If your yes came in and only our reply got lost, the page notices and shows your yes.

## December 26, 2026 · Back to the page you came for

**Where it came from.** Reading through how signing in works. If someone sent you a link to a person's profile and you had to sign in first, you always ended up on your dashboard, and had to go and find the link again. The profile page even said so: "Once you're signed in, open this link again."

**What we weighed.**

- *Where to keep the page you came for.* Many sites put it in the address of the sign-in page. Then anyone can write a link that chooses where you go after signing in, and the address ends up in logs. We keep it in your browser's own history instead. The catch: if you open "Sign in" in a new tab, that tab doesn't know where you came from, and you land on the dashboard.
- *Checking it anyway.* Only a page on Sourceful counts. Anything else, or the sign-in page itself, takes you to the dashboard.
- *The admin page.* It didn't ask you to sign in, it only showed an error. Now it sends you to sign in, as the dashboard does. If you're signed in without being an admin, it says what it said before.

**What changed.**

- After signing in, you land on the page that asked you to. That also works if you go on to "Create one" and make an account. If no page asked, you land on your dashboard, as before.
- The back button takes you back past signing in. It used to bring you back to the sign-in form, and from the dashboard you could go round in circles.
- If you open the sign-in page when you're already signed in, you go straight on.

## December 26, 2026 · A task knows its message went out, even on a bad day

**Where it came from.** The review of "A task remembers every message we sent for it", a few entries below. It asked what happens when something goes wrong just after a message leaves. The answer was that the task could forget it had gone, and the same person could hear from us twice.

**What we weighed.**

- *What to write down first.* After sending, we wrote in our message log and then on the task. Now the task comes first, because that's the note everything else relies on. If the log can't be written, we still hear about it in our error log, and the task is right either way.
- *Two people at once.* We could have put a "sending" mark on the task before each message. But if we stopped halfway, that mark would stay and hold back a message nobody had sent. Instead, requests that open the same task take turns, and only the first one sends.

**What changed.**

- Once a message has gone out, the task says so, even if our log fails.
- If two requests open a task at the same moment, or a volunteer says yes just as you open it yourself, one email goes out.
- If a message couldn't be sent, the task doesn't claim that it was, and opening it again tries again. That was already so, and now a test keeps it that way.

## December 26, 2026 · Every job beside someone's time off is kept

**Where it came from.** The last review of "Your time off isn't a task", further down, found a sentence that says three things: "Ana will take Friday off, so the slides need sending and Bo will cover the desk." We found Bo's job, and the slides disappeared without a word.

**What we weighed.**

- *Learning more ways to say it.* We could teach the rules "needs sending", then the next phrase, and the next. There is always another one. So we look at it from the other side: once every job we can read is found, is there anything left between the time off and the next job besides when and why? If so, that part stays.
- *Whose job it is.* After something about someone else, "and send the slides" may not be for the person who is away. We don't guess, and leave it open.

**What changed.**

- That sentence now gives two tasks: Bo's, and "Take Friday off, so the slides need sending", unticked and without an owner, for you to look at.
- A question ("who will cover the desk?") or a reminder ("don't forget the bins") after time off is kept as well, and so are some jobs in everyday words ("but will attend the course on Monday").
- When two people are away and that's all it says, nothing is listed.

## December 26, 2026 · The open tab on the admin page stays readable

**Where it came from.** Looking over the new Record tab (see "Admins can read their own record", further down). The open tab on the admin page is white on black, but with the mouse over it, it turned nearly white and its name disappeared. Every tab did it, and it was there before the Record tab.

**What we weighed.**

- *A new hover color, or none.* The open tab could have had a hover color of its own. But clicking it again does nothing, so now it keeps its colors, as the open tab on the dashboard does.
- *High contrast mode.* We checked there too, and found that nothing showed which tab was open, and that only a thin change of border color showed where the keyboard was. That mode leaves out background colors, so the open tab gets a thicker border there, and the tab you've reached with the keyboard gets an outline.

**What changed.**

- You can read the name of the open tab with the mouse over it, while you press it, and when you reach it with the keyboard, in light and dark colors.
- In high contrast mode, you can see which tab is open, and more clearly which one the keyboard is on.
- Screen readers now say which tab is the current one.

## December 26, 2026 · One description of a task

**Where it came from.** Building "They wrote back", just below. Four places in our code each wrote out what a task looks like to its owner, so every change to the page meant four edits that had to match.

**What we weighed.**

- *A list of what goes in, or of what stays out.* We list what goes in. When we start keeping something new about a task, it reaches the page only if someone adds it for the page.
- *How far to trim.* Fields that nothing on the page reads are the ones to drop, but we kept the plain facts about a task, such as when it was made, since they're likely to be shown one day.

**What changed.**

- The dashboard, the task list, and making or saving a task all describe a task the same way, from one place in the code.
- That description is trimmed to what the page uses. The page looks and works as it did, and what we store is the same.

## December 26, 2026 · They wrote back

**Where it came from.** The review of "We tell you when a reply came that we couldn't confirm", a few entries below. If someone's first reply couldn't be confirmed and they wrote again, the task's owner kept reading about the first one, and nothing said that a good one had arrived.

**What we weighed.**

- *How long the first note stays.* We could have kept it for good, since that reply is still unconfirmed. But its job is to get you to ask the person, and once they've written back there's nothing left to ask. If another reply comes later that we can't confirm, the note returns, about that one only.
- *What to show of the reply.* When it came, and the name we have for the person if they took the task on through Sourceful. The subject and the words stay out: they were written in an email, not for this page. The note says so, so you don't go looking for them.

**What changed.**

- When a reply comes from the person your task went to, the task says so and when, with their name if we have it. The task list has a short line too.
- The note about a reply we couldn't confirm goes away once a confirmed one comes after it.
- The task's history, as your browser gets it, keeps to the same few things: that a reply came, when, the name we have and which mail service brought it.

## December 26, 2026 · Admins can read their own record

**Where it came from.** "Show the record on the admin page" was the next line on our list for admin roles. We already keep a record of what admins change and when someone reads people's details, but seeing it meant looking in the database. A record nobody looks at doesn't keep anyone honest.

**What we weighed.**

- *Words or data.* We could have shown each row as it's stored. But then you'd have to know our codes, and anything that ever slipped into a row would be on the page. So we write a sentence for each kind of entry, and only what the sentence needs leaves the database.
- *Names.* The record keeps account numbers, which say little to a person. The page looks up the names, and nothing else about anyone. Two people can have the same name, or names that look the same, so each name comes with the first part of its account number.
- *How much at once.* Fifty entries, then fifty older ones when you ask. The admin page used to fetch the last 200 every time without showing them, and that has stopped.

**What changed.**

- The admin page has a Record tab: who did what, to whom or to which one, and when, with the newest first.
- If something was recorded and then didn't go through, it says so.
- Only admins can open it, and nothing on the page changes or removes an entry.

## December 26, 2026 · A task remembers every message we sent for it

**Where it came from.** Reading the code behind "Your links stay in your email", just below. A task can go out by email and on Telegram at the same time. The Telegram step then saved an older copy of the task's history, and the note about the email was gone.

**What we weighed.**

- *Passing the newer copy along.* That would have fixed these two steps, but anything else noted while a message was on its way would still be lost. So each step now adds its own line to what is there, and never saves the whole list again.
- *The same habit elsewhere.* We looked at everything that writes to a task's history or references. Two more places saved an old copy: references sent by an organization's agent, and starting the matching demo over. Both are fixed too.

**What changed.**

- A task that goes out by email and on Telegram keeps a note of both.
- When someone answers the email, their answer joins the task.
- Putting a task back to draft and opening it again doesn't send the same messages twice.

## December 26, 2026 · The dashboard, by ear and in high contrast

**Where it came from.** The review of "Every field on the dashboard has a name" found three small things left over for people who use a screen reader or high contrast mode.

**What we weighed.**

- *Telling found tasks apart.* We could have put the task's name into every field, as in "Title of Book the hall". That gets long, and you'd hear it again at each field. Grouping the fields under the task's name lets your screen reader say it when you arrive.
- *High contrast.* That mode takes away soft outlines and background colors, which is how we showed where you are. We could have changed the look for everyone. Instead we draw a solid outline only when high contrast is on.

**What changed.**

- When several found tasks are open for editing, a screen reader can say which task a "Title" or "Description" belongs to.
- In high contrast mode, you can see which field or button you're on. The pane you have open and the task you picked get a thicker border.
- The button that closes a small pop-up message is now called "Close". It had no name before.
- Without high contrast, everything looks the same.

## December 26, 2026 · Your time off isn't a task

**Where it came from.** The review of "you need to" and "Ana said she will" (how we find tasks in notes you paste) turned up two lines that still came back as tasks: "Ana said she will take some time off to rest" and "start work on the 3rd of May". The same list of gaps had "you must ...", which we didn't read at all.

**What we weighed.** A simple rule, such as leaving out anything with "time off" or "start work", would also lose real work: "take Friday off the rota", "start work on the 3 benches". So we look at what comes next. When a line could be either, like "start work in the garden", we keep it and leave it unticked, because a task you can skip is better than one you never see.

**What changed.**

- Time off, holidays, and starting or finishing work or school on a date stay out of the tasks we find.
- If there's a job in the same sentence ("take Friday off and send the slides on Monday"), you get the job, unticked. If it's someone else's ("Ana will take Friday off and Femi to cover the desk"), it goes to them. We first got both of these wrong, and the review caught it.
- "You must send me the form by Friday" is now found, the same way as "you need to". "You must be 18" isn't.

## December 26, 2026 · Your links stay in your email

**Where it came from.** Reviewing "Whose reply is it?", a few entries below. We asked what our own notes about an email need to say, once it has gone out or a reply has come in.

**What we weighed.**

- *What a note is for.* It should tell us that an email went out, to whom and for which task. The personal link in an offer, and the reply address in a handoff, are for the person who got the email, so that's where they belong.
- *What people write back.* Mail programs like to quote the email you're answering, address and all. We thought about dropping the whole quote, but it can hold words someone added in between. So we take out the link or address and keep the rest, even when the quote breaks it over several lines.

**What changed.**

- Our notes about an email say that it went out, to whom and for which task.
- In a reply, a quoted reply address reads "[reply address]" and an offer link ends in "[removed]". An organization's own agent gets the same text.
- With Resend, one of our mail services, a reply is filed under someone's name when its full "From" line names them and nobody else.
- Replies are tidied into characters our database can hold before we save them.

## December 26, 2026 · We tell you when a reply came that we couldn't confirm

**Where it came from.** Building "Whose reply is it?", a few entries below. A reply we can't match to the person we wrote to is kept aside, but only the task's history knew. The task's owner had no way to see that someone had written.

**What we weighed.**

- *How much to say.* We could have shown the name or the first words of the reply. But we couldn't confirm any of it, so showing it might mislead you. You read that a reply came, when, and what you can do.
- *More than one.* Several replies share one note, with the time of the latest, so your task stays easy to read.
- *Where to put it.* The full note is on the task itself. The task list has a few words too, because otherwise you'd have to open each task to find it.

**What changed.**

- On your dashboard, a task says when a reply came that we couldn't confirm.
- It suggests asking the person the task went to whether they wrote. If they did, they can reply again from the address our email went to, or tell you directly.
- There is no new email, and tasks without such a reply look the same.

## December 25, 2026 · Keeping an interview going

**Where it came from.** While checking how people could join by chat or email, we found two ways they could be left waiting. The interviewer had run out of credit, and our setup notes pointed people to an address where Vercel couldn't receive mail.

**What we weighed.** Trying another model on the same account can help on a busy day. It can't help when the credit runs out. A second service could answer then, but it would see the person's conversation, including anything they shared from a CV. So the team running Sourceful chooses whether to use one.

We first divided the waiting time equally. In a test, that cut off a reply after six seconds when it only needed seven. Now a quick refusal leaves the next interviewer more time to answer.

**What changed.** The team can choose a backup interviewer for the web and email. The interview stays within the same time limit. The setup notes now show where each mail service should send replies, and the server says what's missing at startup without printing private settings.

## December 25, 2026 · Connect Telegram with a tap

**Where it came from.** After we added email interviews, the organizers wanted people to be able to start in a direct message too. Telegram could already send a task, but first we asked each person to look up their chat ID.

**What we weighed.** We tried keeping the box for that number alongside a link. A mistyped number could send a task to someone else. When you tap Start, the bot can tell which chat is yours, so we took the box out. We kept sign-up on the web so you can read over the conversation before you join.

**What changed.** Choose **Connect Telegram** in Connectors and tap **Start**. The dashboard lets you know when you're connected. If the organizers turn on interviews, newcomers can share a CV in a private chat and follow a private link to finish on Sourceful within seven days.

**What we caught in review.** Replying to a task started an interview, so the bot now points connected members back to the dashboard. It also tells newcomers when a CV needs to be a PDF or DOCX up to 4 MiB. People who connected earlier can still disable or disconnect Telegram before the new tables are in place.

## December 25, 2026 · Say hello to Sourceful in Slack

**Where it came from.** During the Public AI Policy Fellowship call, organizers wanted people to start an interview where they were already writing. We tried email first. For people who work together in Slack, a direct message was a natural next step.

**What we weighed.** Sending people straight to the site would mean asking them to tell their story twice. We carry the conversation over and leave the decision to join until they get there. For task updates, a mistyped Slack ID could send someone else your work, so we ask you to confirm a code first.

**What changed.** If your workspace turns this on, you can chat privately with Sourceful in Slack and attach a PDF or Word CV. A private link gives you seven days to finish signing up on the site. In review, we caught Slack’s formatting showing up in the conversation. Links, email addresses and symbols like “&” now read naturally on both sides. Already a member? You can connect Slack in your dashboard and get a direct message when you open a task.

## December 25, 2026 · We say when an organization already has an agent

**Where it came from.** The review of "Error messages on the admin side" (the network pages) tried to register a second agent for an organization. The answer was "Please try again in a moment", which would never have worked.

**What we weighed.** We could have let the second registration replace the first. But then an agent that's hard at work would lose its secret without anyone meaning it to. So the first one stays as it is, and we say what you can do with it.

**What changed.**

- Registering a second agent now tells you that the organization already has one, and that you can switch it off, give it a new secret, or ask the organization's coordinator to change its other settings.
- If two people register an agent at the same moment, one agent is made. The other person gets that same answer.
- If two coordinators save their agent's first settings at the same moment, both saves go through and they share one agent.
- A test message for an organization we don't have now says "Organization not found".

## December 25, 2026 · Every field on the dashboard has a name

**Where it came from.** Reading the dashboard's code the way a screen reader would. A task's title, description and status had no name, so all you'd hear was "edit text". The same went for the three large boxes on your profile, which also showed nothing when the keyboard reached them.

**What we weighed.** We could have added names only a screen reader hears. But a box that already has your words in it doesn't tell anyone what it's for, so we show the name above it wherever there's room. The chat box and the people search still explain themselves on screen, so their names are only spoken.

**What changed.**

- A task's title, description and status now say so above the box. So do your first and last name, and the email and number of uses on a new invite.
- Your profile boxes are named after their headings, and get a clear outline when you're in them.
- In the chat, messages are from "You" and "Sourceful". They used to say "user" and "assistant", which are our words, not yours.

## December 25, 2026 · Whose reply is it?

**Where it came from.** Following a volunteer's email reply through Sourceful, from their inbox to the task they took on. We wanted to be sure that a reply filed under someone's name is really from them, and that nobody's words go missing.

**What we weighed.**

- *Whose name to show.* An email carries whatever name its writer's mail program puts there. We use the name we already have for the person who took the task on. If we don't have one, we don't show one.
- *Replies from another address.* Plenty of people have two inboxes. Turning those replies away would lose what they wrote, and guessing who wrote them could put words in someone's mouth. So we keep the reply aside, and the task's history notes that a reply came that we couldn't confirm. We thought about writing back to ask, and left that for later, because it would be a new email to people.

**What changed.**

- A reply joins the task when it comes from the address we wrote to, and the mail service confirms where it was sent from.
- Any other reply is kept aside for the Sourceful team. Mail that the service marks as spam or unverified isn't taken in.
- An organization's own agent gets the reply with the person's name, and without their address.
- We now read the newer messages from AgentMail, one of our mail services, which carry a few extra details.

## December 25, 2026 · The message log says what happened

**Where it came from.** Reviewing "A task's owner gets what the page needs", which gave match offers a short entry in an organization's message log. We asked what the other entries need to say, and gave them the same treatment.

**What we weighed.** Our first version kept the words people write and tidied them up. But no page shows them, and a message is for the person it was sent to. So the log now has one short summary for every entry, in our own words. If a page needs more one day, we can add it on purpose.

**What changed.**

- An organization's message log says what happened ("Match offer", "Handoff", "Message received" or "Message sent"), when, through which channel and for which task.
- What was written, and how to reach someone, stays with the people it was for.
- This goes for earlier messages too. Nothing on any page looks different.

## December 25, 2026 · The offer page says "why you" plainly too

**Where it came from.** Rewording "Why you" in the offer email, two entries below. The page that email links to still showed the matcher's own notes, so the score we'd taken out of the email was waiting one click later.

**What we weighed.** We could have reworded the notes on the page itself. Then the notes would still travel to your browser, and the page and the email could slowly come to say different things. Instead the server puts them into plain words once, for both.

**What changed.**

- The offer page now gives the same reasons as the email, under the same "Why you".
- The matcher's scores and notes are no longer sent to the page at all. If there's nothing we can say plainly, there is no "Why you".
- The email reads as before, and admins still see the matcher's own notes.

## December 25, 2026 · Why your task is still waiting

**Where it came from.** The review of "We tell you when an offer falls through" noticed that a waiting task still showed our matcher's own note, such as "Top score 0.00 below threshold 0.12". That helps us tune the matching. It doesn't help you.

**What we weighed.** We could have hidden the note and only said "Waiting for a match". But there are different reasons for waiting, and you can do something about most of them, so we put each one in plain words. If the matcher ever gives a reason we have no words for, you get a general line instead of the raw note.

**What changed.**

- A waiting task now says why: nobody we know is a good fit yet, more than one person fits about equally well, or there's nobody new to ask right now.
- It also says what you can do, such as describing the skills the task needs and submitting it again.
- If the last offer ran out or was turned down, you still see that first. After a no, it says nobody else we know is a good fit yet.
- The admin page still shows the matcher's own reasons.

## December 25, 2026 · "Why you", in words that mean something

**Where it came from.** Reading the email that offers someone a task the way a volunteer would. Under "Why you" it said things like "skill overlap score 0.21". Those are the matcher's notes to us. To the person reading, they explain nothing, and they sound like a grade.

**What we weighed.**

- *How much to claim.* The matcher looks for words that a task and your profile share. "You're a great fit" would promise more than that, so the email says the task touches on skills or interests in your profile.
- *Reasons we haven't put into words yet.* We could show them as they are, or leave them out. We leave them out, so a new way of matching can't put its own notes in your inbox.

**What changed.**

- "Why you" now says that the task touches on skills or interests in your profile, that it comes from an organization you belong to, or both.
- Scores no longer reach the email. If there's nothing we can say plainly, there is no "Why you".
- The admin page still shows the matcher's own notes, because there they help.

## December 25, 2026 · A task's owner gets what the page needs

**Where it came from.** Reviewing "We tell you when an offer falls through", which settled that the page talks about the offer and not about the person. We went through the matching code to give it one clear answer to "what does a task's owner need?"

**What we weighed.** We could have kept one full record and picked from it on the page. We chose to write down the short list the page uses, and send that. It's easier to read, and anything new has to be added on purpose.

**What changed.**

- For a task's owner, matching now comes down to this: whether an offer is open and until when, how the last one ended, and why there's no match yet.
- An organization's message log notes that a match offer went out, and leaves the details between us and the person who got it.
- Admins see the same matching numbers and runs as before. Nothing on the page looks different.

## December 25, 2026 · The same kind words on the network admin pages

**Where it came from.** Tidying up after "Kinder errors, and steadier invites, offers and links". The pages where admins look after organizations' agents and approvals still had their own way of answering when something went wrong.

**What we weighed.** We could have reworded each page's answer, but then there would be eight answers to keep in step. We removed the separate handling instead, so these pages rely on the shared reply like the rest of Sourceful.

**What changed.**

- When something breaks on our side, the network admin pages say so in the same words as everywhere else, and ask you to try again in a moment.
- Answers that help you fix something, such as "Organization not found" or "Approval not found or already resolved", read as before.

## December 25, 2026 · Give someone a role from the admin page

**Where it came from.** Josh Tan asked for admin access to belong to people rather than to a shared password. That works now, but making someone a reviewer still meant changing the database by hand, which few people can do and anyone can get wrong.

**What we weighed.** There should always be an admin left. We could have counted the admins before each change, but two people clicking at the same moment can both count two. Instead, nobody can change their own role, and the server checks that you're still an admin at the very moment it saves. If two admins take away each other's role at once, only the first one goes through.

Some people have access because their address is on a list in our settings. We thought about hiding that until the lists are gone. We show it instead, because otherwise you could make someone a member and believe their access had ended.

**What changed.**

- The admin page has a Roles tab. It starts with everyone who has extra access, and you can find anyone else by name or email.
- You choose member, reviewer or admin and press Save. It counts right away, and it all works with the keyboard.
- If a change isn't saved, it says so next to the person, and why. That includes the case where someone else changed the same role a moment before you.
- Each change is in the admin record: who made it, whose role it was, and from what to what. If we can't record it, we don't make it.
- Nothing can be changed from a preview, because previews share the live database.

## December 25, 2026 · We tell you when an offer falls through

**Where it came from.** The review of "Ask again when an offer runs out" noticed a gap. You could ask for a match again, but nothing told you why. The task only said "Last run: propose (module rules-v0.1)", which means something to us and nothing to you.

**What we weighed.**

- *An email, or a line on the task.* We chose the line. It's there when you open the task, and it doesn't add to your inbox.
- *Saying who it was.* We don't. The line says what happened to the offer, and nothing about the person. Nobody should feel awkward about saying no, or about missing an email.
- *After a no.* We already look for someone else straight away. If we find them, you see that an offer is out, as before. If we don't, you now see both things: the last offer was turned down, and we're still waiting for a match.

**What changed.**

- When the last offer ran out or was turned down, the task says so, and says you can ask for a match again.
- The "Last run" line is gone.
- An open offer, a task waiting for its first match and a task you haven't submitted read as they did.

## December 25, 2026 · Saying where our notes about you come from

**Where it came from.** Reading through the first conversation as a newcomer would. If someone invited you, your profile shows what they told us about you. Those notes were headed "Invite / prior notes:", which is a label for us, not for you.

**What we weighed.** Your profile already says "Notes about you" just above, so this line only needs to say where they came from. We thought about "What your inviter told us", but some invitations come from an AI agent or a shared link, and "From your invitation" is true for all of them.

**What changed.** The notes now say "From your invitation:", both in the preview in the chat and in the profile panel that opens once you're in. If your invitation came without notes, there is no heading, as before.

## December 25, 2026 · More ways of writing a task

**Where it came from.** When we taught Sourceful to find the tasks in your notes, we kept a list of what it still missed (`TODOS.md`). Three everyday ones were on it: "you need to ...", "have a look at ..." and "Ana said she will ...". People had to spot those themselves and add them by hand.

**What we weighed.** Each of these has a twin that isn't a task. "You need to send me your address" is one, "you need to be 18" isn't. We wrote both kinds into made-up documents first, and only then the rules.

"You need to bring a coat" can be a task or friendly advice, and the words alone don't say which. We considered leaving it out, as before, or adding it with full confidence. We chose the middle: it's on your list, marked as unsure and unticked, so you decide. A name, a deadline or "send me" makes us surer.

**What changed.**

- "You need to ..." is found, and "Pia, you need to ..." is for Pia. Rules such as "to join, you need to pay a deposit" stay out.
- "Have a look at ..." counts when someone asks for it, takes it on or puts it in a list. "Have a look at the photos from last year" on its own is only a remark.
- "Ana said she will ..." is found, with Ana as the owner. So are "Ana says she'll", "Bo told us he will" and "Ana said she would". "Ana said she will be late" stays out.
- A short "Deadline is 18 December." right after a task now gives that task its date.
- "Do you need to book a room?" is no longer taken for a task.

## December 25, 2026 · "Local" and "free" don't make a match either

**Where it came from.** Josh Tan asked for Sourceful to keep improving through the holidays. The review of "Everyday words don't make a match" found more words that slip through, such as "local", "free", "hours" and "well". If you wrote that you're free for a few hours, and your organization needed a local plumber for a couple of hours, we could email you the plumbing.

**What we weighed.** Each new word had to pass one question: can it name a skill, or a kind of work? If so, it still counts. That kept out some words that look harmless, such as "minutes" (somebody has to take them), "early" (as in early years), "patient" and "end" (as in front end). A second reading also saved "lived", because some tasks ask for lived experience. Words that only describe a skill could go: "local history" still matches on "history".

**What changed.**

- Words about when you're free, where you are and how friendly you are no longer count when we compare a task with your profile. This still covers English only.
- One shared word that names a skill is still enough.
- Four new examples check this: two tasks that shouldn't be offered on everyday words alone, and two that should be, on "history" and on "lived". Sourceful gets 21 of 24 right, and the other three are the same known misses as before.

## December 25, 2026 · Trying again doesn't say it twice

**Where it came from.** We found it while reading our own code for the dashboard chat. When we couldn't reply, we kept your words in the box so you could send them again. But we had already saved them once, so after a second try the same message was in your conversation twice, and our next reply was written from that doubled conversation.

**What we weighed.** We could have kept the first copy and looked for it when you tried again. That goes wrong as soon as you fix a typo first, because then both versions stay. Saving your message together with its reply is simpler, and it matches what we tell you: "Message not sent". The price is that if you close the page before trying again, those words aren't in your conversation when you come back.

**What changed.**

- A message in the dashboard chat is saved once, together with its reply, however many tries it took.
- If you change your words before trying again, only the version we answered is kept.
- If you mean to say the same thing twice, with an answer in between, both are still there.
- When we can't reply, you still get the same kind note, and your words stay in the box.
- Copies saved twice before this change stay as they are. We'd rather not delete anything from your conversations.

## December 25, 2026 · Ask again when an offer runs out

**Where it came from.** Reading through how matching works, we noticed what happens when someone never answers an offer. After a week it runs out, but the task went on saying it was waiting for them, and its owner couldn't ask for anyone else. A new test showed it really was stuck.

**What we weighed.**

- *A nightly tidy-up, or looking at the date.* A job that marks old offers as run out would leave tasks stuck until it next ran, and longer if it failed. We look at the date whenever it matters instead, so an offer runs out on time.
- *Asking the same person again.* If they are still the best match, a new request can go back to them. Silence isn't a no: they may have been away, or missed the email. People who said no still aren't asked again.

**What changed.**

- When an offer runs out, the task stops saying it's waiting for an answer, and its owner can submit it for matching again.
- While an offer still has time left, a second one can't go out, as before.
- If you answer an old link late, we tell you kindly that the offer ran out. Your answer changes nothing, even if a new offer is already out. Before, a late "no" still counted, and could send out another offer.
- The admin numbers count an offer that ran out as expired, not as pending.

## December 25, 2026 · You choose which tasks to keep

**Where it came from.** It follows straight from the new way of finding tasks in a document, and was next on Sourceful's own list (`TODOS.md`). We could find every task in your notes, but the task pane showed you one and let the others go without a word.

**What we weighed.** We could have created everything we found and let you tidy up afterwards. We'd rather ask first, because it's your work and we are sometimes wrong. The ones we're sure or fairly sure about start ticked. The ones we aren't sure about are there too, unticked, so a doubtful one never slips in and never quietly disappears.

We also thought about what happens when the connection drops halfway. Asking you to press the button again could have made the same task twice, so we look for it first. Reading the first version again showed that this memory was too short: finding tasks a second time threw it away, along with your edits. Now a task that may already exist stays on the list until we know, and we ask before a new list replaces one you've worked on.

**What changed.**

- Every task we find is listed, with how sure we are, why, and the lines it came from in your own words.
- Tick or untick any of them, and change the title or description before anything is created. Unticking is never final.
- One button creates all the ticked ones and says how many, like "Create 3 tasks". The organization and notify email apply to all of them, and you can now choose no organization. We start with one you belong to, or with none.
- If one doesn't go through, the rest still do. That one stays on the list with the reason, and pressing again only tries what's left.
- If the answer got lost and the task turns out to be there already, we don't make it again. If you've picked another organization or email since, we say where it really is. If you've changed its words since, your version stays on the list.
- If you find tasks again, the ones you already created or that may already exist aren't ticked for you, even if you've changed other parts of your notes.
- Notes that are too long to read at once get a plain sentence saying so.
- You can look at another pane and come back without losing your choices.
- The list is built for the keyboard, and the news of what was found and created is there for screen readers to read out.

## December 25, 2026 · Paste your notes, get the real tasks

**Where it came from.** It was next on Sourceful's own list (`TODOS.md`, workspace extraction quality). When you pasted a document into the task pane, we took any line that started with a dash or had the word "task" in it, and described it as "Extracted from source line 1", which often wasn't even the right line.

**What we weighed.** A language model would read more kinds of writing, but it costs money on every paste, sends your notes somewhere else, and can make things up. We chose plain rules first: the same text always gives the same tasks, and each one can say why it's there. We also chose to show our doubts. "We should ask Ana" comes back marked as unsure, rather than hidden or passed off as settled.

To keep ourselves honest we wrote ten short made-up documents (meeting notes, emails, call transcripts, a plan, and one with nothing to do in it) and marked the tasks a careful reader would pick out. The old way found 11 of 57 and got 32 wrong. The new way finds 54 and gets 1 wrong.

A careful second reading then found plenty we still lost: chats copied from a phone, headings with a date in them, lists without bullets, "Please could you ...". So we wrote ten more documents like those, and fixed the rules until all 94 of their tasks were found. We tuned the rules on nearly all twenty, so expect real notes to be harder. The tests count this on every run, and the gaps we know about are listed in `TODOS.md`.

Two more careful readings, on fresh notes, found losses with patterns: bullets pasted from Outlook and Word, things ticked off with an emoji, a blank line between items, and long lines without bullets. Some of our first fixes went too far. One ✅ at the end of a paragraph hid open tasks before it, and a list with blank lines ran on into the sign-off. Now a tick only counts for its own sentence, and a list ends at "Kind regards" or "Any other business". Each of these has its own test.

**What changed.**

- We now read bullets, numbered lists, checkboxes, "Action:" and "TODO:" lines, "Next steps" sections, and sentences like "Ana to book the hall by Friday" or "I'll send it tomorrow". Chats and call transcripts work too, with or without dates beside the times.
- Lists copied from Outlook and Word work, and so do lists without bullets, with or without a blank line between the items. When such a line could be a note, we keep it and say we're unsure.
- Things already ticked off (✔️, ✅ or [x], at either end of the line), quoted emails, signatures, attendee lists and plain news are left out, and a task that comes up twice is listed once.
- When a line under "Action items" sounds more like news ("Website is down"), we keep it and say we're unsure.
- A date only counts as "by when" if it says when to do the task, so "next year's budget" doesn't become a deadline.
- Each task says who, by when, which heading it was under and which lines it came from, when the document tells us.
- If there is nothing to do in a document, we say so kindly instead of making up a task.
- Very long lists are cut to the 50 clearest, and we tell you.
- The task pane still shows one task at a time, now the clearest one. Showing all of them comes next.

## December 25, 2026 · Hire an agent for one task

**Where it came from.** The direction Josh Tan set for Sourceful: agents hired for single tasks, rather than one system that does everything. Until now an organization could connect its own agent, but there was no way to give it a task.

**What we weighed.**

- *What the agent sees.* It would do better work with more context, but a task can carry people's names, addresses and private notes. It gets the title and the description, and we say so before you offer.
- *Who says it's done.* An agent could mark its own work complete. We decided that only the person who owns the task can.
- *How much to build.* We left out choosing between agents, files, payment and deadlines for the work itself. One task, one agent and one person deciding is enough to learn from.

**What changed.**

- If your task belongs to an organization that has an agent, you can offer the task to it from your dashboard. The agent has two days to take it or turn it down.
- You can follow its notes there. When it sends a result, you accept it, which completes the task, or send it back with a note.
- You can withdraw the offer at any time. After that, we refuse anything more the agent sends about it. Finishing the task or moving it to another organization ends the offer too. If you reopen the task or move it back, the agent only gets it again if you offer it again.
- For people building agents, our small reference agent now shows the whole exchange, and [the gateway guide](ARCHITECTURE-AGENT-GATEWAY.md#hiring-an-agent-for-one-task) describes it.
- New tests run it from the first offer to the finished task, along with the ways it should be refused.

## December 25, 2026 · Clear roles for looking after Sourceful, and a record of what's done

**Where it came from.** Admin roles were next on Sourceful's own list ([`TODOS.md`](TODOS.md)). Reading the code again showed the list was out of date: it described a shared admin password that is already gone. What was still missing was one clear set of roles, and a record of what admins do.

**What we weighed.** We considered a new table for roles. Accounts already carry a role, so we use that, and nothing in the database has to change. The address lists we had before still count, so nobody loses access. For the record, we asked what should happen when something can't be written down. A change waits: if we can't record it, we don't make it. Reading goes on, because a hiccup in our records shouldn't stop someone from reviewing applications.

**What changed.**

- There are two roles beyond being a member. Reviewers can read the fellowship list, and nothing else. Admins look after the rest.
- Every admin page checks this in the same way. A new test asks every admin address on the site as a visitor, a member and a reviewer, and expects a no each time.
- When an admin changes something, we keep who did it, what it was and when. If it didn't work out, the record says that too. Outside the admin pages, that counts when being an admin is the only reason they could: changing the settings of an organization's agent, or inviting people into an organization they aren't in.
- We also note when an admin or reviewer opens a page or list with other people's details: the fellowship list, the member summary, the lists of accounts and profiles, an admin's own dashboard, requests waiting for approval, and the messages of an organization they don't coordinate.
- The record leaves out phone numbers, what messages say and secret keys.
- The admin summary brings the newest 200 records instead of all of them.

## December 25, 2026 · Checking the moment you say yes

**Where it came from.** Saying yes or no to a task is the moment Sourceful exists for, so it should work every time. Until now we only checked how tasks are matched to people, not what happens when someone answers.

**What we weighed.** We could have tested each step by itself. We follow the whole path instead, from a task's owner asking for a match to someone answering from the link in their email, because that's how people meet it. No email is sent along the way, and the tests stop if anything tries to reach another service.

**What changed.** Nothing you'll see. New tests check that a yes gives you the task, a no passes it to the next person, and a link works once. They also cover a yes that comes too late, links nobody was sent, a change of mind after someone else has said yes, and that the offer page says nothing about the task's owner.

## December 25, 2026 · Testing the door for organizations' agents

**Where it came from.** An organization can connect its own agent to Sourceful, and we are heading toward agents that are hired for a single task. That only works if each agent stays with its own organization, and until now nothing checked that.

**What we weighed.** We could have tested each piece alone. Instead the tests run the whole path the way a real agent would, including our small reference agent in a process of its own. They sign their messages separately from Sourceful's own code, so a mistake there can't hide itself.

**What changed.** Nothing you will see. On every change, new tests check that a message only counts when it is freshly signed with the agent's own key, that an agent we have switched off is refused, that an agent can't act with its own key for another organization, that a message sent twice is kept once, that Sourceful's messages go to the right agent, and that an agent's key is shown once, when it is made, and never in our logs.

## December 25, 2026 · Who can read a fellowship application, checked every time

**Where it came from.** Josh Tan is having Sourceful built with more automatic checks. People trust us with their story when they apply to the Public AI Policy Fellowship, so who can read it should be proven on every change.

**What we weighed.** We could have checked only the review page's own address. We also try the site's other read addresses with an applicant's details and the fellowship link, so most accidental leaks from a new one would be noticed. The spreadsheet download is made in the reviewer's browser from the same list, so it is covered too.

**What changed.** Nothing on the site. New tests apply as a made-up person and check that reviewers and admins can read what they shared, that visitors, members and other applicants can't, that signing up with a reviewer's address gets nothing, and that our request logs stay quiet about applicants.

## December 25, 2026 · The way in, checked on every change

**Where it came from.** Josh Tan is having Sourceful built with more automatic checks, so changes can move faster without costing anyone their application. People apply to the Public AI Policy Fellowship by following an invite and signing up, and nothing was checking that path from start to finish.

**What we weighed.** We test the path the way a person walks it, through the site and into a real, throwaway database, and look at what is there afterwards. Checking each piece alone would run faster, but could miss the moment where someone's application goes astray.

**What changed.** Nothing you'll notice on the site. On every change, new tests make sure that:

- An invite link says correctly whether it still works, whether it's for one person or for everyone who has it.
- Signing up or signing in with an invite brings its context along, counts once, and joins you to the organization as a member.
- If your invite has expired, been used up, been withdrawn or never existed, you still get your account.
- Someone who applies to the fellowship shows up for its reviewers.

## December 25, 2026 · A kind word when we can't answer

**Where it came from.** Josh Tan asked for Sourceful to keep improving between working sessions, starting with the first conversation people have here. An AI model asks the questions in that conversation. When the service behind it couldn't answer, people were shown its own error text, written for developers.

**What we weighed.** We could have explained each kind of trouble separately. But whether the service is busy or the connection dropped, you can only do one thing: try again later. So there is one message, and the reason goes in our own log, without what you wrote. We also thought about suggesting an account in the message, and left it out: one next step is easier to follow than two.

**What changed.**

- If we can't reply, we say so plainly: it's on our side, your message is in the box, and you can try again in a few minutes. The chat in your workspace says the same.
- We stop waiting after about 50 seconds, so you get that message rather than silence.
- If you add a link to your profile while the service is down, you still get a simple profile made from the page itself.

## December 25, 2026 · If you can attach it, we read it

**Where it came from.** Josh Tan asked us to keep improving the first conversation people have here. Trying each way to attach something turned up a broken promise. You could add an image or a file, we would say "selected", and then it went nowhere.

**What we weighed.** We could have taught the interview to look at pictures and any kind of file. That's a bigger piece of work, so for now it's more honest to offer only what we can read. We thought about opening older Word files too, but saving one as a PDF or .docx takes a moment and works everywhere.

**What changed.**

- The + menu in the interview now offers a CV or a website, and both reach us.
- You can send a CV as a PDF, a Word .docx, or a .txt or .md file, up to 3 MB. The file picker shows only those.
- If a file is too big, empty, the wrong kind or won't open, we say so in plain words and suggest what to try.
- A scanned CV with no text in it used to be marked as read. Now we tell you we couldn't find any words, and leave your profile alone.
- A file that only looks like text, such as a PDF renamed to .txt, gets the same kind of answer. Text files saved by older Windows programs now keep their accents.
- If a second upload doesn't work, the CV you added first stays, under its own name.

## December 25, 2026 · Everyday words don't make a match

**Where it came from.** Josh Tan asked for Sourceful to keep improving through the holidays. A review of an earlier change that day, "We suggest people for what they can do", found a gap: sharing one everyday word with a task, plus being at the same organization, was still enough for us to offer it to you. Someone who wrote "I work with spreadsheets" could be asked to do carpentry, because the task said "someone who can work with us".

**What we weighed.** We could have asked for at least two words in common. But one word is sometimes all it takes, when that word is "spreadsheets". So we look at which word it is instead. Words that can also name a skill still count, such as "writing", "support" or "running", even though people use them in passing too.

**What changed.**

- Everyday words such as "work", "help", "someone" and "really" no longer count when we compare a task with your profile. This covers English only for now.
- One shared word that names a skill still counts.
- Two new examples check both sides of this. An older one now comes out right as well, though only just: a task that mentions a finished dashboard in passing, and needs someone for community events. Sourceful gets 17 of 20 right, and the other three are still listed as known misses.

## December 25, 2026 · A lighter first visit

**Where it came from.** Josh Tan asked us to keep improving Sourceful between working sessions. Opening any page downloaded the whole site first, including the charts on the admin page, which almost nobody sees. On a slow phone, that kept people waiting before we could even say hello.

**What we weighed.** We could have split every page out. We kept the first conversation and the sign-in and sign-up pages together, because most visits start there and a second wait would undo the gain. Splitting pages also brings a new way to fail: if we update Sourceful while you have it open, the page you ask for next may have moved. Reloading fixes that, but with no connection a reload would only leave you with your browser's error page. So we check for a new version first.

**What changed.**

- A first visit downloads 158 kB of code instead of 290 kB. On a simulated slow connection, the first words appeared in about 1.3 seconds instead of 2.
- Your dashboard, profiles, task offers and the other pages arrive when you open them, with a "Loading…" note if that takes a moment.
- If we've updated Sourceful since you opened it, the page you asked for loads in the new version by itself.
- If your connection drops, we say so and offer a "Try again" button.

## December 25, 2026 · Profile pages show the real person

**Where it came from.** Josh Tan asked us to keep improving Sourceful between working sessions, and reading through the site turned up two pages left over from an early sketch. If you opened someone's profile from the fellowship list, you saw invented skills, activity and praise, the same for everybody. Another page, `/profile`, said "Profile Saved" when nothing had been saved.

**What we weighed.** We could have opened profiles up so members can read about each other. That's a choice about people's privacy, not a repair, so we left today's rules alone. When you can't see something, the page says so. We also thought about making the form on `/profile` work, but your dashboard already has one that does.

**What changed.**

- A profile page now shows what that person really told us, and only to those who could already see it. Fellowship reviewers and admins see the same details as before, you see all of your own, and other members see a name.
- If you're signed out, the link is wrong, or something breaks on our side, the page tells you which.
- `/profile` takes you to your dashboard, where your profile can be edited and saved.
- The made-up skills, badges, counts and portraits are gone.

## December 25, 2026 · A tidier card for creating your account

**Where it came from.** Josh Tan asked us to keep improving Sourceful between working sessions. Reading through the interview, we found that the card for creating an account was talking to us instead of to you. It listed your invite code, and lines like "Research summary: None".

**What we weighed.** We could have hidden everything that came with an invitation. But when someone, or their agent, introduces you with a few notes, you should be able to see what they said. So the notes stay, in plain words, and only the code and the empty lines are gone.

**What changed.**

- The card, the profile preview and the profile panel no longer show your invite code. If your invitation came with a note, you'll see it under "What came with your invitation" or "About your invitation".
- If your invitation was sent to a particular email address, the card says why you can't change it.
- Password managers can now recognize the fields, so they can fill in your details and offer to save a new password.
- If something goes wrong, screen readers now read the message out.
- When the card appears twice in a conversation, clicking a label now takes you to the field beside it, not to the one in the earlier card.

## December 25, 2026 · We suggest people for what they can do

**Where it came from.** Josh Tan asked for Sourceful to keep improving through the holidays. The new examples of who we suggest for a task, added earlier the same day, showed a mistake: we could offer someone a task only because they belonged to the same organization, even if their profile was blank.

**What we weighed.** Being at the same organization is still a good sign, so we didn't want to drop it. Making it count for less would have stopped these offers too, but it would also have weakened the good suggestions it helps with. So it now counts only when something in your profile matches the task.

**What changed.**

- If nothing in your profile matches a task, we won't offer it to you just because you're at the same organization. When nobody fits, the task waits.
- A colleague with a blank profile no longer gets in the way of someone elsewhere who fits well.
- Two new examples check this: one where being at the same organization rightly helps, and one where a blank profile shouldn't get in the way. Sourceful now gets 14 of 18 right, and the other four are still listed as known misses.

## December 25, 2026 · See where you are with the keyboard

**Where it came from.** Josh Tan asked for Sourceful to keep improving between working sessions. While checking a new page with only the keyboard, we lost our place: the line that marks the selected button was thin, black and right against the edge, so on a black button it disappeared.

**What we weighed.** A bright colour would have stood out too, but Sourceful is black and white on purpose. A gap between the button and its outline does the job without adding a colour.

**What changed.** When you move to one of our shared buttons with the Tab key, such as Sign in, it gets a thicker outline with a clear gap around it. It also shows for people who use a high-contrast mode on their computer. Nothing changes if you use a mouse or a finger.

## December 25, 2026 · Your interview is still there when you come back

**Where it came from.** Josh Tan asked us to keep improving Sourceful between working sessions, starting with the first conversation people have here. If the page reloaded partway through, everything you had told us was gone, and you had to begin again.

**What we weighed.** We could have saved unfinished interviews on our side, so you could pick them up on any device. But that means holding on to words from people who haven't decided to join yet. We chose to keep them in your own browser tab instead. That needs no account, and closing the tab forgets it. If you'd like to carry on somewhere else, creating an account is still the way.

**What changed.**

- Reload the page, or wander off and come back in the same tab, and your conversation is waiting. So are your CV summary, a link you added, and anything you had typed but not sent.
- If the page reloaded before we could answer, your message goes back in the box, ready to send again.
- Messages you've already read appear at once, instead of typing themselves out again.
- The copy is dropped after a day, when you log out, when you start over, and when you move on to your workspace. It never shows for a different account or under a different invite.
- Logging out, or starting over, now clears the conversation on screen too.

## December 25, 2026 · More ways to check who we suggest

**Where it came from.** When you share a task on Sourceful, we suggest someone who might like to take it on. Josh Tan asked for the project to keep improving through the holidays, and this was a thin spot: only three examples checked whether those suggestions made sense.

**What we weighed.** The quick way is to write down whatever Sourceful says today and call it right. That would hide its mistakes. So we wrote down what a thoughtful person would answer first, and then ran the examples.

**What changed.**

- There are now 16 examples, with invented people and organizations. They include a task whose owner is the best person for it, a first choice who already said no, two people who fit equally well, and a task written in Spanish.
- Sourceful gets 11 of them right. The other five are listed as known misses, each with the wrong answer it gives today, so a new mistake still shows up. It overlooks someone when a task describes their work in everyday words, when the notes are long, when another skill is mentioned in passing, or when a skill's name is as short as "R". It can also suggest someone only because they belong to the same organization.
- We haven't changed how suggestions are made. These examples will show whether a later change helps.
- A short guide in `benchmark/matchmaking/README.md` explains how to add an example.

## December 25, 2026 · A kinder page when a link goes nowhere

**Where it came from.** Josh Tan asked for a round of improvements to Sourceful, and looking around the site turned up a leftover. If you mistyped an address, we asked, "Did you forget to add the page to the router?" That was a note for a developer, and visitors were the ones reading it.

**What we weighed.** Invitations and task offers reach people as long links in email, and those can get cut off along the way. So the page says what to do about that, as well as pointing home. We thought about having the server itself reply "not found", but it would need its own list of our pages, and the two lists could drift apart. We ask search engines to skip the page instead.

**What changed.** An address that doesn't exist now gets a plain page in Sourceful's own style. It says we couldn't find the page, suggests opening the link from the original message again, and takes you home, or to your dashboard if you're signed in.

## December 25, 2026 · Your answer is yours to give

**Where it came from.** When we find a task that might suit you, the email has a link to accept and a link to decline. While looking after that path for Josh Tan, we noticed the page answered the moment it opened. A stray tap was enough, and some mail programs open links by themselves to check them.

**What we weighed.** We could have sent everyone to one plain page and dropped the two links. We kept them, because your choice in the email is a good place to start. We also skipped a pop-up asking "are you sure?": one clear button is enough.

**What changed.** The link now opens the task and asks you to confirm. Nothing is sent until you press the button, and you can still change your mind there. If you've already answered, or the offer has run out, the page says so.

## December 25, 2026 · Kinder errors, and steadier invites, offers and links

**Where it came from.** The first round of automatic tests on Sourceful. While adding them we read closely through sign-up, invites, task offers and email, and fixed what we found along the way.

**What we weighed.** For errors, we could have added the same few lines to every route, but the next new route could easily forget them. We chose one safety net around all of them instead. We also thought about what to say when something breaks. The exact error helps whoever is fixing it, but it can repeat what a person just typed, so we keep it out of the answer and out of our logs.

For invites, we could have checked your organization only when you press the button. Being told no after filling in a form is no fun, so the page now lists just the organizations you can invite into. For links, we chose one plain answer for every page we can't open, and a way to carry on, over a list of technical reasons.

**What changed.**

- When something goes wrong on our side, you get a short, kind answer, and everyone else carries on.
- Messages written for you, like "that task wasn't found", still reach you word for word.
- For these failures, our logs say what kind of error it was and where in the code it happened, not what anyone wrote.
- You invite people into organizations you belong to, and the invites page lists just those. Admins can invite into any of them.
- The link you share about yourself is read when it's a public web page. If we can't open it, we say so and you can carry on in the chat.
- An offered task goes to one person. If it has already found someone, we tell you and thank you for being willing to help. Saying no tells you only that it worked.
- If we can't read your CV, we say so plainly and suggest another format.
- Emails show what people typed as they typed it, line breaks included.
- The fellowship spreadsheet keeps names and stories as plain text.
- New tests cover all of this, on a practice database and without sending a single email.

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
