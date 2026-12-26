import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import type { MatchmakingCandidate, MatchmakingInput, MatchmakingTaskSnapshot } from "../shared/matchmaking";
import { listMatchmakers, getMatchmaker } from "../server/matchmaking/registry";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const FIXTURES = join(ROOT, "benchmark/matchmaking/fixtures");
const OUT_DIR = join(ROOT, "benchmark/matchmaking/out");

type Answer = {
  decision: "wait" | "propose";
  proposedUserId?: string;
};

type ExpectedLabel = Answer & {
  /** Why a thoughtful person would give this answer. */
  why?: string;
  /** By matchmaker id, the exact wrong answer it gives today. Only that answer is excused. */
  knownMisses?: Record<string, Answer>;
};

/** A task, plus the people who have already said no to it. */
type TaskFixture = MatchmakingTaskSnapshot & { declinedUserIds?: string[] };

/** One person with a profile of a few words, asked about one task, by themselves. */
type ShortProfile = {
  title: string;
  description: string;
  /** Should be asked, also with the CV added. */
  fits: string;
  /** Shouldn't be asked, also with the CV added. */
  doesNotFit: string;
  /** By matchmaker id, which of the two it gets wrong today. */
  knownMisses?: Record<string, ("fits" | "doesNotFit")[]>;
};

type BenchResult = {
  taskId: string;
  moduleId: string;
  moduleVersion: string;
  decision: string;
  proposedUserId?: string;
  confidence: number;
  reasons: string[];
  labelMatch?: boolean;
  knownMiss?: boolean;
};

function loadCandidates(): MatchmakingCandidate[] {
  return JSON.parse(readFileSync(join(FIXTURES, "candidates.json"), "utf8")) as MatchmakingCandidate[];
}

function loadTasks(): TaskFixture[] {
  const dir = join(FIXTURES, "tasks");
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as TaskFixture);
}

function loadExpected(taskId: string): ExpectedLabel | null {
  const path = join(FIXTURES, "expected", `${taskId}.json`);
  try {
    return JSON.parse(readFileSync(path, "utf8")) as ExpectedLabel;
  } catch {
    return null;
  }
}

/** A mistyped id would quietly skip a label or test the wrong thing, so stop on one. */
function checkFixtures(tasks: TaskFixture[], candidates: MatchmakingCandidate[]): void {
  const people = new Set(candidates.map((c) => c.userId));
  const modules = new Set(listMatchmakers().map((m) => m.id));
  const taskIds = new Set(tasks.map((t) => t.id));
  const problems: string[] = [];

  for (const task of tasks) {
    const label = loadExpected(task.id);
    if (!label) {
      problems.push(`${task.id}: no readable label in expected/${task.id}.json`);
      continue;
    }
    const checkAnswer = (name: string, answer: Answer) => {
      if (answer.decision !== "wait" && answer.decision !== "propose") {
        problems.push(`${task.id}: ${name} has to say wait or propose`);
      } else if (answer.decision === "propose" && !answer.proposedUserId) {
        problems.push(`${task.id}: ${name} proposes nobody`);
      } else if (answer.decision === "wait" && answer.proposedUserId) {
        problems.push(`${task.id}: ${name} says wait but names someone`);
      }
      if (answer.proposedUserId && !people.has(answer.proposedUserId)) {
        problems.push(`${task.id}: nobody has the id ${answer.proposedUserId}`);
      }
    };
    checkAnswer("the label", label);
    for (const id of task.declinedUserIds ?? []) {
      if (!people.has(id)) problems.push(`${task.id}: nobody has the id ${id}`);
    }
    for (const [id, miss] of Object.entries(label.knownMisses ?? {})) {
      if (!modules.has(id)) problems.push(`${task.id}: no matchmaker is called ${id}`);
      checkAnswer(`the known miss for ${id}`, miss);
      if (sameAnswer(miss, label)) {
        problems.push(`${task.id}: the known miss for ${id} is the right answer`);
      }
    }
  }
  for (const file of readdirSync(join(FIXTURES, "expected"))) {
    if (!taskIds.has(file.replace(/\.json$/, ""))) problems.push(`expected/${file}: no task has this id`);
  }

  if (problems.length > 0) {
    console.error(`Fix these fixtures first:\n- ${problems.join("\n- ")}`);
    process.exit(1);
  }
}

/** How many short profiles get the right answer, and what isn't as recorded. */
function checkShortProfiles(mod: ReturnType<typeof listMatchmakers>[number]) {
  const { cv, examples } = JSON.parse(readFileSync(join(FIXTURES, "short-profiles.json"), "utf8")) as {
    cv: string[];
    examples: ShortProfile[];
  };
  const counts = { examples: examples.length, fitsAsked: 0, doesNotFitAsked: 0 };
  const surprises: string[] = [];
  for (const { title, description, knownMisses, ...profiles } of examples) {
    for (const who of ["fits", "doesNotFit"] as const) {
      const asked = [profiles[who], [profiles[who], ...cv].join("\n")].map((bio) => {
        const { decision } = mod.run({
          moduleId: mod.id,
          task: { id: "short-profile", title, description, organizationId: null, ownerUserId: "owner-1" },
          candidates: [
            { userId: "short", email: "short@example.com", firstName: "Ash", lastName: "Example", bio, skillMarkdown: null, organizationIds: [] },
          ],
          excludedUserIds: [],
          context: { submittedAt: new Date().toISOString() },
        });
        return decision === "propose";
      });
      if (asked[0]) counts[who === "fits" ? "fitsAsked" : "doesNotFitAsked"]++;
      const knownMiss = knownMisses?.[mod.id]?.includes(who) ?? false;
      const expected = (who === "fits") !== knownMiss;
      asked.forEach((answer, i) => {
        if (answer === expected) return;
        const profile = `"${profiles[who]}"${i === 1 ? " with a CV" : ""}`;
        surprises.push(`${title}: ${profile} was ${answer ? "asked" : "not asked"}${knownMiss ? ", which is right now, so take it out of knownMisses" : ""}`);
      });
    }
  }
  return { counts, surprises };
}

function parseArgs(): { moduleFilter?: string } {
  const idx = process.argv.indexOf("--module");
  if (idx === -1) return {};
  return { moduleFilter: process.argv[idx + 1] };
}

function sameAnswer(a: { decision: string; proposedUserId?: string }, b: Answer): boolean {
  if (a.decision !== b.decision) return false;
  return b.decision === "wait" || a.proposedUserId === b.proposedUserId;
}

function main() {
  const { moduleFilter } = parseArgs();
  const candidates = loadCandidates();
  const tasks = loadTasks();
  checkFixtures(tasks, candidates);
  const modules = moduleFilter
    ? [getMatchmaker(moduleFilter)].filter(Boolean)
    : listMatchmakers();

  if (modules.length === 0) {
    console.error("No matchmaker modules found");
    process.exit(1);
  }

  const results: BenchResult[] = [];
  const nowRight: string[] = [];
  const moduleStats = new Map<
    string,
    { runs: number; propose: number; wait: number; labeled: number; correct: number; knownMisses: number }
  >();

  for (const mod of modules) {
    if (!mod) continue;
    const stats = { runs: 0, propose: 0, wait: 0, labeled: 0, correct: 0, knownMisses: 0 };
    moduleStats.set(mod.id, stats);

    for (const { declinedUserIds = [], ...task } of tasks) {
      const input: MatchmakingInput = {
        moduleId: mod.id,
        task,
        candidates,
        excludedUserIds: [task.ownerUserId, ...declinedUserIds],
        context: { submittedAt: new Date().toISOString() },
      };
      const output = mod.run(input);
      const label = loadExpected(task.id);
      const row: BenchResult = {
        taskId: task.id,
        moduleId: output.moduleId,
        moduleVersion: output.moduleVersion,
        decision: output.decision,
        proposedUserId: output.proposedUserId,
        confidence: output.confidence,
        reasons: output.reasons,
      };
      if (label) {
        row.labelMatch = sameAnswer(row, label);
        stats.labeled++;
        const miss = label.knownMisses?.[mod.id];
        if (row.labelMatch) {
          stats.correct++;
          if (miss) nowRight.push(`${task.id} (${mod.id})`);
        } else if (miss && sameAnswer(row, miss)) {
          row.knownMiss = true;
          stats.knownMisses++;
        }
      }
      stats.runs++;
      if (output.decision === "propose") stats.propose++;
      else stats.wait++;
      results.push(row);
    }
  }

  const disagreement: string[] = [];
  if (modules.length > 1) {
    for (const task of tasks) {
      const taskResults = results.filter((r) => r.taskId === task.id);
      const decisions = new Set(taskResults.map((r) => `${r.decision}:${r.proposedUserId ?? ""}`));
      if (decisions.size > 1) {
        disagreement.push(task.id);
      }
    }
  }

  const shortProfiles = modules.flatMap((mod) => (mod ? [{ moduleId: mod.id, ...checkShortProfiles(mod) }] : []));

  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  mkdirSync(OUT_DIR, { recursive: true });
  const outPath = join(OUT_DIR, `${timestamp}.json`);
  const payload = {
    generatedAt: new Date().toISOString(),
    moduleFilter: moduleFilter ?? null,
    results,
    moduleStats: Object.fromEntries(moduleStats),
    disagreementTasks: disagreement,
    shortProfiles,
  };
  writeFileSync(outPath, JSON.stringify(payload, null, 2));

  console.log(`\nMatchmaking benchmark — ${results.length} runs\n`);
  console.log("| Module | Runs | Propose | Wait | Labeled | Correct | Known misses |");
  console.log("|--------|------|---------|------|---------|---------|--------------|");
  for (const [id, s] of moduleStats) {
    console.log(
      `| ${id} | ${s.runs} | ${s.propose} | ${s.wait} | ${s.labeled} | ${s.correct} | ${s.knownMisses} |`,
    );
  }
  if (disagreement.length > 0) {
    console.log(`\nModule disagreement on tasks: ${disagreement.join(", ")}`);
  }
  for (const r of results.filter((r) => r.knownMiss)) {
    console.log(`Known miss: ${r.taskId} (${r.moduleId}) said ${r.decision} ${r.proposedUserId ?? ""}`.trimEnd());
  }
  for (const { moduleId, counts } of shortProfiles) {
    console.log(
      `Short profiles (${moduleId}), of ${counts.examples}: asks ${counts.fitsAsked} who fit and ${counts.doesNotFitAsked} who don't`,
    );
  }
  console.log(`\nWrote ${outPath}\n`);

  for (const { moduleId, surprises } of shortProfiles) {
    if (surprises.length === 0) continue;
    console.error(`Short profiles (${moduleId}) that aren't as recorded:\n- ${surprises.join("\n- ")}`);
    process.exitCode = 1;
  }

  const wrong = results.filter((r) => r.labelMatch === false && !r.knownMiss);
  if (wrong.length > 0) {
    console.error("Wrong answers:");
    for (const r of wrong) {
      console.error(`- ${r.taskId} (${r.moduleId}) said ${r.decision} ${r.proposedUserId ?? ""}`.trimEnd());
    }
    process.exitCode = 1;
  }
  if (nowRight.length > 0) {
    console.error(`Right now, so take them out of knownMisses: ${nowRight.join(", ")}`);
    process.exitCode = 1;
  }
}

main();
