/**
 * Keeping, changing and creating the tasks found in a document, the way the dashboard does it.
 * No database, no network, no browser: the state is plain functions, and POST /api/tasks is played
 * by a small stand-in that can refuse, or take a task and never answer.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Task } from "@shared/network-feed";
import {
  NO_CHOICES,
  createKept,
  hasWorkToLose,
  keptOnes,
  looksLikeEmail,
  sourceText,
  startingOrganization,
  taskChoices,
  type TaskChoices,
  type TaskChoicesAction,
} from "../client/src/features/dashboard/task-choices";
import { createTask, extractTaskDraft, TaskRefusedError } from "../client/src/lib/dashboard-api";
import { draftFromDocument } from "./task-extraction";

const NOTES = `# Garden meeting

## Next steps
- Amara to write to the council by Friday
- Book the hall

## Discussion
We should repaint the shed.`;

const found = (doc: string) => taskChoices(NO_CHOICES, { type: "found", draft: draftFromDocument(doc), doc });

/** The page's state, and a server that keeps what it is sent. `answer` decides what each one gets back. */
function page(doc: string, answer: (title: string) => "ok" | "refuse" | "lost before" | "lost after" = () => "ok") {
  let id = 0;
  const run = {
    choices: found(doc),
    answer,
    online: true,
    server: [] as Task[],
    sent: [] as Parameters<typeof createTask>[0][],
    listed: [] as string[],
    find: (text: string) => run.do({ type: "found", draft: draftFromDocument(text), doc: text }),
    do: (action: TaskChoicesAction) => { run.choices = taskChoices(run.choices, action); },
    create: (extra: { organizationId?: string; notifyEmail?: string } = {}) =>
      createKept(run.choices, {
        organizationId: extra.organizationId ?? null,
        notifyEmail: extra.notifyEmail ?? "",
        organizations: [{ id: "garden", name: "The Garden" }, { id: "kitchen", name: "The Kitchen" }],
        knownTaskIds: [...run.listed],
        dispatch: run.do,
        onCreated: (task) => run.listed.push(task.id),
        loadTasks: async () => {
          if (!run.online) throw new TypeError("Failed to fetch");
          return run.server;
        },
        create: async (input) => {
          run.sent.push(input);
          const result = run.answer(input.title);
          if (result === "refuse") throw new TaskRefusedError("You aren't in that organization.");
          if (result === "lost before") throw new TypeError("Failed to fetch");
          const task = { ...input, deliveryChannels: input.deliveryChannels ?? [], id: `T-${(id += 1)}` } as unknown as Task;
          run.server.push(task);
          if (result === "lost after") throw new TypeError("Failed to fetch");
          return task;
        },
      }),
    titles: () => run.server.map((task) => task.title),
    item: (start: string) => run.choices.items.find((item) => item.title.startsWith(start))!,
  };
  return run;
}

const kept = (choices: TaskChoices) => keptOnes(choices).map((item) => item.title);

test("every task is listed, and only the ones we're unsure about start left out", () => {
  const choices = found(NOTES);
  assert.deepEqual(
    choices.items.map((item) => [item.title, item.found.confidence, item.kept]),
    [
      ["Write to the council by Friday", "high", true],
      ["Book the hall", "high", true],
      ["Repaint the shed", "low", false],
    ],
  );
  assert.equal(choices.news, "We found 3 tasks. We ticked 2 and left out 1 we're not sure about. Change anything you like.");
});

test("the lines shown are the ones the task came from, whatever the line endings", () => {
  for (const ending of ["\n", "\r\n", "\r"]) {
    const choices = found(NOTES.replaceAll("\n", ending));
    assert.deepEqual(sourceText(choices.items[1]!.doc, choices.items[1]!.found.sourceLines), [{ line: 5, text: "- Book the hall" }]);
  }
});

test("a document with nothing in it, and one with too much, keep their kind messages", () => {
  const nothing = found("The garden did well this year.");
  assert.equal(nothing.items.length, 0);
  assert.match(nothing.news, /didn't spot anything to do/);

  const lots = found(["Next steps", ...Array.from({ length: 60 }, (_, i) => `- Book hall number ${i + 1}`)].join("\n"));
  assert.equal(lots.items.length, 50);
  assert.match(lots.news, /^We found 60 tasks and kept the 50 clearest\./);
});

test("the kept ones are created together, as edited, with the same organization and email", async () => {
  const run = page(NOTES);
  run.do({ type: "keep", id: run.item("Repaint").id, kept: true });
  run.do({ type: "keep", id: run.item("Book").id, kept: false });
  run.do({ type: "keep", id: run.item("Book").id, kept: true });
  run.do({ type: "keep", id: run.item("Write").id, kept: false });
  run.do({ type: "edit", id: run.item("Book").id, title: "  Book the big hall ", description: "Ask for the piano too." });
  assert.deepEqual(kept(run.choices), ["  Book the big hall ", "Repaint the shed"]);

  const made = await run.create({ organizationId: "garden", notifyEmail: "hall@example.org" });
  assert.equal(made.length, 2);
  assert.deepEqual(run.titles(), ["Book the big hall", "Repaint the shed"]);
  assert.equal(run.sent[0]!.description, "Ask for the piano too.");
  for (const input of run.sent) {
    assert.equal(input.organizationId, "garden");
    assert.deepEqual(input.deliveryChannels, [{ kind: "email", address: "hall@example.org" }]);
    assert.equal(input.rawSourceDoc, NOTES);
  }
  assert.deepEqual(run.choices.items.map((item) => item.title), ["Write to the council by Friday"], "the one left out can still be picked");
  assert.equal(run.choices.news, "Created 2 tasks: “Book the big hall”, “Repaint the shed”.");
});

test("one that is refused stays with the reason, and pressing again makes only that one", async () => {
  const run = page(NOTES, (title) => (title.startsWith("Write") ? "refuse" : "ok"));
  await run.create();
  assert.deepEqual(run.titles(), ["Book the hall"], "the others are still created");
  assert.equal(run.item("Write").problem, "You aren't in that organization.");
  assert.equal(run.choices.creating, false);
  assert.match(run.choices.news, /^Created 1 task: “Book the hall”\. 1 task didn't go through\. It's still on the list/);

  run.answer = () => "ok";
  await run.create();
  assert.deepEqual(run.titles(), ["Book the hall", "Write to the council by Friday"]);
});

test("a second press while the first is still going does nothing", async () => {
  const run = page(NOTES);
  const first = run.create();
  assert.equal(run.choices.creating, true);
  assert.deepEqual(await run.create(), []);
  await first;
  assert.equal(run.server.length, 2);
});

test("when the answer gets lost, we look before making it again", async () => {
  const run = page(NOTES, (title) => (title.startsWith("Write") ? "lost after" : "lost before"));
  await run.create();
  assert.deepEqual(run.titles(), ["Write to the council by Friday"], "it arrived, but the page doesn't know");
  assert.match(run.item("Write").problem!, /may already exist/);

  run.answer = () => "ok";
  run.online = false;
  await run.create();
  assert.equal(run.server.length, 1, "nothing is sent while we can't check");

  run.online = true;
  const made = await run.create();
  assert.equal(made.length, 2);
  assert.deepEqual(run.titles(), ["Write to the council by Friday", "Book the hall"]);
  assert.deepEqual(run.listed, ["T-1", "T-2"]);
});

test("an older task with the same words doesn't count as this one", async () => {
  const before = page(NOTES);
  await before.create();
  const run = page(NOTES, () => "lost before"); // The page was opened again since.
  run.server = before.server.map((task) => ({ ...task, id: `${task.id}-before` }));
  run.listed = run.server.map((task) => task.id);
  await run.create();
  run.answer = () => "ok";
  await run.create();
  assert.equal(run.server.length, 4);
});

test("finding tasks again keeps the ones that may already exist, and never makes them twice", async () => {
  const run = page(NOTES, () => "lost after");
  run.do({ type: "keep", id: run.item("Repaint").id, kept: true });
  await run.create();
  assert.equal(run.server.length, 3);

  run.answer = () => "ok";
  run.find(NOTES);
  assert.equal(run.choices.items.length, 3, "the same notes don't list them again");
  assert.equal(run.choices.news, "We found 3 tasks. 3 tasks from before are still on the list, because they may already exist.");

  const other = `${NOTES}\n- Buy paint`;
  run.find(other);
  assert.deepEqual(
    run.choices.items.slice(3).map((item) => [item.title, item.kept, item.problem !== null]),
    [["Write to the council by Friday", false, true], ["Book the hall", false, true], ["Repaint the shed", false, true], ["Buy paint", true, false]],
    "in changed notes, the ones that look the same wait for a tick",
  );
  await run.create();
  assert.deepEqual(run.titles().sort(), ["Book the hall", "Buy paint", "Repaint the shed", "Write to the council by Friday"]);
  assert.equal(run.server[0]!.rawSourceDoc, NOTES, "each one belongs to its own notes");
  assert.equal(run.server[3]!.rawSourceDoc, other);
});

test("notes that changed anywhere don't make the same tasks twice", async () => {
  for (const changed of [`Garden, 12 May\n${NOTES}`, NOTES.replace("## Next steps", "## Actions"), NOTES.replace("- Book", "- Buy paint\n- Book")]) {
    for (const answer of ["lost after", "ok"] as const) {
      const run = page(NOTES, () => answer);
      await run.create();
      const before = run.titles().sort();
      run.answer = () => "ok";
      run.find(changed);
      const again = run.choices.items.filter((item) => !item.unsure && before.includes(item.title));
      assert.deepEqual(again.map((item) => [item.kept, item.problem !== null]), before.map(() => [false, true]), changed);
      await run.create();
      assert.deepEqual(run.titles().filter((title) => title !== "Buy paint").sort(), before, changed);
    }
  }
});

test("a task we already know is recognized when the notes give it another title", async () => {
  const notes = "Next steps\n- Ana: chairs\n- Bo: leaflets\n- Book the hall";
  for (const answer of ["lost after", "ok"] as const) {
    const run = page(notes, () => answer);
    await run.create();
    assert.equal(run.server.length, 3);
    run.answer = () => "ok";
    run.find(`Attendees: Ana, Bo\n\n${notes}`);
    const again = run.choices.items.filter((item) => !item.unsure);
    assert.deepEqual(again.map((item) => [item.title, item.kept]), [["Chairs", false], ["Leaflets", false], ["Book the hall", false]]);
    await run.create();
    assert.equal(run.server.length, 3, answer);
  }
});

test("one created under another title says so, and stays known after clearing the list", async () => {
  const run = page(NOTES);
  run.do({ type: "edit", id: run.item("Book").id, title: "Reserve the village room" });
  await run.create();
  run.do({ type: "clear" });
  run.find(NOTES);
  const again = run.item("Book");
  assert.equal(again.kept, false);
  assert.match(again.problem!, /looks like “Reserve the village room”, which you already created/);
  assert.equal(hasWorkToLose(run.choices), false, "nothing touched yet");
  run.find(NOTES.replace("Book the hall", "Reserve the village room"));
  assert.match(run.item("Reserve").problem!, /looks like one you already created/);

  const lost = page(NOTES, () => "lost after");
  await lost.create();
  lost.do({ type: "clear" });
  lost.find(NOTES);
  assert.equal(lost.item("Book").kept, false, "it may exist");
});

test("tasks that share a title or a line are told apart as well as we can, and can all be created", async () => {
  const shared = "Next steps\n- Ana: chairs\n- Bo: chairs\n\nPresent: Ana, Bo";
  const run = page(shared);
  assert.deepEqual(run.choices.items.map((item) => item.title), ["Chairs", "Chairs"]);
  const [ana, bo] = run.choices.items;
  run.do({ type: "edit", id: ana!.id, title: "Ana's chairs" });
  run.do({ type: "edit", id: bo!.id, title: "Bo's chairs" });
  await run.create();
  run.find(shared.replace(/- /g, "* "));
  assert.match(run.choices.items[0]!.problem!, /“Ana's chairs”/);
  assert.match(run.choices.items[1]!.problem!, /“Bo's chairs”/);

  const oneLine = "Can you book the hall? Can you order the flowers?";
  const two = page(oneLine);
  two.do({ type: "keep", id: two.item("Order").id, kept: false });
  two.do({ type: "keep", id: two.item("Book").id, kept: true });
  await two.create();
  two.find(oneLine);
  assert.equal(two.item("Order").problem, null, "another task on the same line is just another task");
  two.do({ type: "keep", id: two.item("Book").id, kept: true });
  await two.create();
  assert.deepEqual(two.titles().filter((title) => title.startsWith("Book")).length, 2, "a tick is all it takes");
});

test("we know what a new list would throw away", async () => {
  const run = page(NOTES);
  const { id, title, kept: ticked } = run.item("Book");
  assert.equal(hasWorkToLose(NO_CHOICES), false);
  assert.equal(hasWorkToLose(run.choices), false, "untouched");
  run.do({ type: "keep", id, kept: !ticked });
  assert.equal(hasWorkToLose(run.choices), true, "a changed choice");
  run.do({ type: "keep", id, kept: ticked });
  run.do({ type: "edit", id, title: "Book the big hall" });
  assert.equal(hasWorkToLose(run.choices), true, "a changed title");
  run.do({ type: "edit", id, title, description: "Ask for the piano." });
  assert.equal(hasWorkToLose(run.choices), true, "a changed description");

  const refused = page(NOTES, () => "refuse");
  await refused.create();
  assert.equal(hasWorkToLose(refused.choices), true, "one that still has to be created");
  const lost = page(NOTES, () => "lost after");
  await lost.create();
  assert.equal(hasWorkToLose(lost.choices), false, "these stay on the list anyway");
});

test("a task that got through earlier is reported where it really is", async () => {
  const run = page(NOTES, () => "lost after");
  run.do({ type: "keep", id: run.item("Write").id, kept: false });
  await run.create({ organizationId: "garden", notifyEmail: "hall@example.org" });
  run.answer = () => "ok";
  run.do({ type: "keep", id: run.item("Write").id, kept: true });
  const made = await run.create({ organizationId: "kitchen", notifyEmail: "hall@example.org" });
  assert.equal(made.length, 2);
  assert.equal(
    run.choices.news,
    "Created 1 task: “Write to the council by Friday”. “Book the hall” had already been created, in The Garden and with hall@example.org as notify email. You can change that under “Your tasks”.",
  );

  const email = page(NOTES, () => "lost after");
  await email.create();
  await email.create({ notifyEmail: "hall@example.org" });
  assert.equal(
    email.choices.news,
    "“Write to the council by Friday”, “Book the hall” had already been created, without an organization and without a notify email. You can change that under “Your tasks”.",
  );

  const same = page(NOTES, () => "lost after");
  await same.create({ organizationId: "garden", notifyEmail: "hall@example.org" });
  await same.create({ organizationId: "garden", notifyEmail: "hall@example.org" });
  assert.equal(same.choices.news, "Created 2 tasks: “Write to the council by Friday”, “Book the hall”.");
});

test("a new task that differs in title, description or document isn't taken for this one", async () => {
  const [write] = found(NOTES).items;
  const sent = { title: write!.title, description: write!.description, rawSourceDoc: NOTES };
  for (const different of [{ title: "Write to the mayor" }, { description: "Something else." }, { rawSourceDoc: "Other notes" }]) {
    const run = page(NOTES, () => "lost before");
    run.do({ type: "keep", id: run.item("Book").id, kept: false });
    await run.create();
    run.server.push({ ...sent, ...different, id: "T-elsewhere", deliveryChannels: [] } as unknown as Task);
    run.answer = () => "ok";
    await run.create();
    assert.equal(run.server.length, 2, `${Object.keys(different)[0]} counts`);
    assert.deepEqual(run.listed, ["T-1"]);
  }
});

test("of two identical tasks, one that got through doesn't stand in for the other", async () => {
  for (const [first, second] of [["lost after", "lost before"], ["lost before", "lost after"], ["lost before", "ok"]] as const) {
    for (const findAgain of [false, true]) {
      const run = page(NOTES);
      const { title, description } = run.item("Write");
      run.do({ type: "edit", id: run.item("Book").id, title, description });
      const answers = [first, second];
      run.answer = () => answers.shift()!;
      await run.create();
      assert.equal(run.server.length, 1);

      run.answer = () => "ok";
      if (findAgain) {
        run.find(NOTES);
        for (const item of run.choices.items) run.do({ type: "keep", id: item.id, kept: item.unsure !== null });
      }
      await run.create();
      assert.deepEqual(run.titles(), [title, title], `${first}, ${second}`);
      assert.deepEqual([...run.listed].sort(), ["T-1", "T-2"]);
    }
  }
});

test("one the server keeps failing on can still be changed", async () => {
  const run = page(NOTES, (title) => (title.startsWith("Write") ? "lost before" : "ok"));
  await run.create();
  await run.create();
  assert.match(run.item("Write").problem!, /^It wasn't there when we checked/);
  run.do({ type: "edit", id: run.item("Write").id, title: "Ring the council" });
  run.answer = () => "ok";
  await run.create();
  assert.deepEqual(run.titles(), ["Book the hall", "Ring the council"]);
});

test("changing one that already exists doesn't make it twice, or lose the change", async () => {
  const run = page(NOTES, () => "lost after");
  run.do({ type: "keep", id: run.item("Book").id, kept: false });
  await run.create();
  const { id } = run.item("Write");
  run.do({ type: "edit", id, title: "Ring the council" });
  assert.match(run.item("Ring").problem!, /may already exist/, "changing it doesn't change that");

  run.answer = () => "ok";
  await run.create();
  assert.deepEqual(run.titles(), ["Write to the council by Friday"]);
  assert.deepEqual(run.listed, ["T-1"], "it shows with the other tasks");
  assert.equal(run.item("Ring").kept, false);
  assert.match(run.item("Ring").problem!, /already created as “Write to the council by Friday”/);
  assert.match(run.choices.news, /^“Write to the council by Friday” had already been created/);

  run.do({ type: "keep", id, kept: true });
  await run.create();
  assert.deepEqual(run.titles(), ["Write to the council by Friday", "Ring the council"], "a separate task, once it's asked for");
});

test("the reason one was refused goes away once it's changed", async () => {
  const run = page(NOTES, () => "refuse");
  await run.create();
  run.do({ type: "edit", id: run.item("Write").id, description: "Ask about the gate." });
  assert.equal(run.item("Write").problem, null);
  assert.equal(run.item("Book").problem, "You aren't in that organization.", "the others keep theirs");
});

test("people start with an organization they belong to, or none", () => {
  const organization = (id: string, canInvite: boolean) => ({ id, name: id, description: null, canInvite });
  assert.equal(startingOrganization([organization("alder", false), organization("birch", true)], false), "birch");
  assert.equal(startingOrganization([organization("alder", false)], false), "");
  assert.equal(startingOrganization([organization("alder", true)], true), "", "admins can invite anywhere, which doesn't make them members");
});

test("a document that is too long gets a plain sentence", async (t) => {
  const asked = t.mock.method(globalThis, "fetch", async () =>
    new Response(JSON.stringify({ message: { formErrors: [], fieldErrors: {} } }), { status: 400 }));
  await assert.rejects(extractTaskDraft("a".repeat(50_001)), {
    message: "This document is 50,001 characters long, and we can read 50,000 at a time. Paste it in smaller parts.",
  });
  assert.equal(asked.mock.callCount(), 0);
  await assert.rejects(extractTaskDraft("a".repeat(50_000)), { message: "We couldn't read this document. Please try again in a moment." });
});

test("a task without a title or description waits on the list while the rest go ahead", async () => {
  const run = page(NOTES);
  const { id } = run.item("Write");
  run.do({ type: "edit", id, title: "   " });
  await run.create();
  assert.deepEqual(run.titles(), ["Book the hall"]);
  assert.equal(run.choices.items.find((item) => item.id === id)!.problem, "It needs a title.");
  run.do({ type: "edit", id, title: "Write to the council", description: "" });
  await run.create();
  assert.equal(run.choices.items.find((item) => item.id === id)!.problem, "It needs a description, even a short one.");
  assert.equal(run.sent.length, 1);
});

test("only a clear no from the server counts as not created", async (t) => {
  const answers = (status: number, body: unknown) =>
    t.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify(body), { status }));
  const input = { title: "Book the hall", description: "Soon" };

  answers(403, { message: "Not yours" });
  await assert.rejects(createTask(input), (e: Error) => e instanceof TaskRefusedError && e.message === "Not yours");
  answers(400, { message: { formErrors: [], fieldErrors: { deliveryChannels: ["Invalid email"] } } });
  await assert.rejects(createTask(input), (e: Error) => e instanceof TaskRefusedError && /notify email/.test(e.message));
  answers(500, { message: "Failed to create task" });
  await assert.rejects(createTask(input), (e: Error) => !(e instanceof TaskRefusedError));
});

test("spots a mistyped email before anything is sent", () => {
  assert.ok(looksLikeEmail("partner@example.org"));
  for (const typo of ["partner", "partner@example", "partner@@example.org", "a b@example.org"]) assert.ok(!looksLikeEmail(typo), typo);
});
