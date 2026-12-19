/**
 * Storage for the fellowship "contribute to apply" pilot.
 *
 * Preview deployments share the production Postgres, so the pilot never writes
 * there unless someone turns it on on purpose:
 *
 * - FELLOWSHIP_PILOT_STORE=postgres → the fellowship_contributions table
 *   (create it by hand from pilot-table.sql first).
 * - FELLOWSHIP_PILOT_STORE=memory → in-process memory with made-up examples.
 *   Data disappears when the server restarts. Good for previews and local dev.
 * - Unset → memory everywhere except production, where the pilot is "closed"
 *   and refuses submissions.
 */
import { randomUUID } from "crypto";
import { sql } from "drizzle-orm";
import {
  countWords,
  findStarterTask,
  type FellowshipContribution,
  type FellowshipPilotMode,
  type FellowshipPresence,
  type FellowshipReviewStatus,
  type FellowshipSubmission,
} from "@shared/fellowship-pilot";
import { getDb } from "../db";

export function fellowshipPilotMode(): FellowshipPilotMode {
  const raw = process.env.FELLOWSHIP_PILOT_STORE?.trim().toLowerCase();
  if (raw === "postgres") return "postgres";
  if (raw === "memory") return "memory";
  if (raw === "closed") return "closed";
  const isProduction =
    process.env.VERCEL_ENV === "production" ||
    (process.env.VERCEL !== "1" && process.env.NODE_ENV === "production");
  return isProduction ? "closed" : "memory";
}

type StoredRow = Omit<FellowshipContribution, "flags">;

export type CreateResult =
  | { ok: true; id: string }
  | { ok: false; status: number; message: string };

interface FellowshipStore {
  create(input: FellowshipSubmission, meta: { ipHash: string | null }): Promise<CreateResult>;
  list(): Promise<StoredRow[]>;
  update(
    id: string,
    patch: { status?: FellowshipReviewStatus; reviewerNote?: string | null },
  ): Promise<StoredRow | null>;
}

function toRow(input: FellowshipSubmission, id: string, createdAt: Date): StoredRow {
  return {
    id,
    createdAt: createdAt.toISOString(),
    name: input.name,
    email: input.email,
    issueAreaId: input.issueAreaId,
    taskId: input.taskId,
    presence: input.presence,
    contribution: input.contribution,
    link: input.link ? input.link : null,
    process: input.process ? input.process : null,
    wordCount: countWords(input.contribution),
    elapsedMs: input.elapsedMs ?? null,
    status: "new",
    reviewerNote: null,
    demo: false,
  };
}

// ---------- memory ----------

const DEMO_ROWS: StoredRow[] = [
  {
    id: "demo-1",
    createdAt: "2026-12-19T09:00:00.000Z",
    name: "Demo Applicant (made up)",
    email: "demo-applicant@example.com",
    issueAreaId: "public-ai-infrastructure",
    taskId: "gap-map-entry",
    presence: "dc_area",
    contribution:
      "Gap: public universities outside the top research tier have no reliable way to get GPU time for teaching.\n\nWho it affects: instructors and students at regional public universities and community colleges, who end up teaching AI from slides instead of running models.\n\nWhat exists nearby: the NAIRR pilot (https://nairrpilot.org) allocates compute for research projects, and NSF's ACCESS program does the same for traditional HPC. Both are built around research proposals, not semester-long courses.\n\nWhat public AI needs: a standing teaching allocation that an instructor can request with a syllabus, sized for a class of 30 to 60 students, renewed each term. This is an example contribution seeded into the preview so organizers can see the review page. It is not a real application.",
    link: null,
    process: "Example only. Written by the Sourceful team to show the review page.",
    wordCount: 0,
    elapsedMs: 52 * 60 * 1000,
    status: "new",
    reviewerNote: null,
    demo: true,
  },
  {
    id: "demo-2",
    createdAt: "2026-12-19T09:05:00.000Z",
    name: "Second Demo (made up)",
    email: "second-demo@example.com",
    issueAreaId: "ai-governance",
    taskId: "staffer-explainer",
    presence: "elsewhere",
    contribution:
      "Certainly! Here is an explainer about open-weight models. Open-weight models are AI models whose parameters are publicly released. In today's rapidly evolving landscape, they play a pivotal role. This is a made-up example of a low-effort submission, seeded so organizers can see how the review flags look.",
    link: null,
    process: null,
    wordCount: 0,
    elapsedMs: 40 * 1000,
    status: "new",
    reviewerNote: null,
    demo: true,
  },
].map((r) => ({ ...r, wordCount: countWords(r.contribution) }));

class MemoryStore implements FellowshipStore {
  private rows: StoredRow[] = DEMO_ROWS.map((r) => ({ ...r }));

  async create(input: FellowshipSubmission): Promise<CreateResult> {
    const dup = this.rows.find(
      (r) => !r.demo && r.email === input.email && r.taskId === input.taskId,
    );
    if (dup) {
      return {
        ok: false,
        status: 409,
        message: "We already have a contribution from this email for this task.",
      };
    }
    const id = randomUUID();
    this.rows.push(toRow(input, id, new Date()));
    return { ok: true, id };
  }

  async list(): Promise<StoredRow[]> {
    return [...this.rows].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async update(
    id: string,
    patch: { status?: FellowshipReviewStatus; reviewerNote?: string | null },
  ): Promise<StoredRow | null> {
    const row = this.rows.find((r) => r.id === id);
    if (!row) return null;
    if (patch.status) row.status = patch.status;
    if (patch.reviewerNote !== undefined) row.reviewerNote = patch.reviewerNote;
    return { ...row };
  }
}

// ---------- postgres ----------

type DbRow = {
  id: string;
  created_at: Date | string;
  name: string;
  email: string;
  issue_area_id: string;
  task_id: string;
  presence: string;
  contribution: string;
  link: string | null;
  process: string | null;
  word_count: number;
  elapsed_ms: number | null;
  status: string;
  reviewer_note: string | null;
};

function fromDb(r: DbRow): StoredRow {
  return {
    id: r.id,
    createdAt: new Date(r.created_at).toISOString(),
    name: r.name,
    email: r.email,
    issueAreaId: r.issue_area_id,
    taskId: r.task_id,
    presence: r.presence as FellowshipPresence,
    contribution: r.contribution,
    link: r.link,
    process: r.process,
    wordCount: Number(r.word_count),
    elapsedMs: r.elapsed_ms === null ? null : Number(r.elapsed_ms),
    status: r.status as FellowshipReviewStatus,
    reviewerNote: r.reviewer_note,
    demo: false,
  };
}

class PostgresStore implements FellowshipStore {
  private db() {
    const db = getDb();
    if (!db) throw Object.assign(new Error("Database is not configured"), { status: 503 });
    return db;
  }

  async create(input: FellowshipSubmission, meta: { ipHash: string | null }): Promise<CreateResult> {
    const row = toRow(input, randomUUID(), new Date());
    const result = await this.db().execute(sql`
      insert into fellowship_contributions
        (id, cohort_key, name, email, issue_area_id, task_id, presence, contribution,
         link, process, word_count, elapsed_ms, ip_hash)
      values
        (${row.id}, 'policy-fellowship-2027', ${row.name}, ${row.email}, ${row.issueAreaId},
         ${row.taskId}, ${row.presence}, ${row.contribution}, ${row.link}, ${row.process},
         ${row.wordCount}, ${row.elapsedMs}, ${meta.ipHash})
      on conflict (email, task_id) do nothing
      returning id
    `);
    if (!result.rows[0]) {
      return {
        ok: false,
        status: 409,
        message: "We already have a contribution from this email for this task.",
      };
    }
    return { ok: true, id: row.id };
  }

  async list(): Promise<StoredRow[]> {
    const result = await this.db().execute(sql`
      select id, created_at, name, email, issue_area_id, task_id, presence, contribution,
             link, process, word_count, elapsed_ms, status, reviewer_note
      from fellowship_contributions
      order by created_at desc
      limit 2000
    `);
    return (result.rows as unknown as DbRow[]).map(fromDb);
  }

  async update(
    id: string,
    patch: { status?: FellowshipReviewStatus; reviewerNote?: string | null },
  ): Promise<StoredRow | null> {
    const result = await this.db().execute(sql`
      update fellowship_contributions
      set status = coalesce(${patch.status ?? null}, status),
          reviewer_note = case when ${patch.reviewerNote !== undefined}
                               then ${patch.reviewerNote ?? null} else reviewer_note end,
          updated_at = now()
      where id = ${id}
      returning id, created_at, name, email, issue_area_id, task_id, presence, contribution,
                link, process, word_count, elapsed_ms, status, reviewer_note
    `);
    const r = (result.rows as unknown as DbRow[])[0];
    return r ? fromDb(r) : null;
  }
}

// ---------- shared ----------

let memoryStore: MemoryStore | undefined;
let postgresStore: PostgresStore | undefined;

export function getFellowshipStore(): FellowshipStore | null {
  const mode = fellowshipPilotMode();
  if (mode === "postgres") return (postgresStore ??= new PostgresStore());
  if (mode === "memory") return (memoryStore ??= new MemoryStore());
  return null;
}

const CHATBOT_ARTIFACTS = [
  /\bas an ai (language )?model\b/i,
  /^\s*(certainly|sure|absolutely)[!,.]/i,
  /\bhere is (an?|the) (explainer|entry|draft|recommendation|summary)\b/i,
  /\bi hope this helps\b/i,
  /\[(insert|your name|name)[^\]]*\]/i,
  /\b(rapidly evolving landscape|pivotal role|delve into|in today's (fast-paced|digital))\b/i,
];

function normalizeForDup(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/** Reviewer hints. They help sort; nothing is rejected because of them. */
export function withFlags(rows: StoredRow[]): FellowshipContribution[] {
  const seen = new Map<string, number>();
  for (const r of rows) {
    const k = normalizeForDup(r.contribution);
    seen.set(k, (seen.get(k) ?? 0) + 1);
  }
  return rows.map((r) => {
    const flags: string[] = [];
    if (r.presence === "elsewhere") flags.push("Not DC-based");
    if (r.presence === "relocating") flags.push("Moving to DC");
    const task = findStarterTask(r.taskId);
    if (task && r.wordCount < task.minWords) flags.push(`Short (${r.wordCount} words)`);
    if (task && r.wordCount > task.maxWords) flags.push(`Long (${r.wordCount} words)`);
    if (r.elapsedMs !== null && r.elapsedMs < 5 * 60 * 1000) {
      flags.push(`Submitted ${Math.max(1, Math.round(r.elapsedMs / 60000))} min after opening`);
    }
    if (CHATBOT_ARTIFACTS.some((re) => re.test(r.contribution))) flags.push("Chatbot phrasing");
    if ((seen.get(normalizeForDup(r.contribution)) ?? 0) > 1) flags.push("Same text as another");
    const links = r.contribution.match(/https?:\/\/\S+/g) ?? [];
    if (r.taskId === "source-pack" && links.length < 5) flags.push(`${links.length} links`);
    return { ...r, flags };
  });
}
