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
  keptOnes,
  looksLikeEmail,
  sourceText,
  taskChoices,
  type TaskChoices,
  type TaskChoicesAction,
} from "../client/src/features/dashboard/task-choices";
import { createTask, TaskRefusedError } from "../client/src/lib/dashboard-api";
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
    do: (action: TaskChoicesAction) => { run.choices = taskChoices(run.choices, action); },
    create: (extra: { organizationId?: string; notifyEmail?: string } = {}) =>
      createKept(run.choices, {
        organizationId: extra.organizationId ?? null,
        notifyEmail: extra.notifyEmail ?? "",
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
          const task = { ...input, id: `T-${(id += 1)}` } as unknown as Task;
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
    assert.deepEqual(sourceText(choices.doc, choices.items[1]!.found.sourceLines), [{ line: 5, text: "- Book the hall" }]);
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
  run.do({ type: "edit", id: run.item("Write").id, title: "Something else" });
  assert.ok(run.item("Write"), "its text stays as it was sent, so we can find it");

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
  const run = page(NOTES);
  await run.create();
  run.do({ type: "found", draft: draftFromDocument(NOTES), doc: NOTES });
  run.answer = () => "lost before";
  await run.create();
  run.answer = () => "ok";
  await run.create();
  assert.equal(run.server.length, 4);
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
