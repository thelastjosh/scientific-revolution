/**
 * Storage for the fellowship application pilot.
 *
 * Preview deployments share the production Postgres, so the pilot only writes
 * there when someone turns it on on purpose:
 *
 * - FELLOWSHIP_PILOT_STORE=postgres → the fellowship_applications table. It is
 *   created on first use (same SQL as pilot-table.sql: RLS on, no anon access).
 * - FELLOWSHIP_PILOT_STORE=memory → in-process memory with made-up examples.
 *   Data disappears when the server restarts. Good for previews and local dev.
 * - Unset → memory everywhere except production, where the pilot is "closed"
 *   and refuses submissions.
 */
import { randomUUID } from "crypto";
import { sql } from "drizzle-orm";
import {
  FELLOWSHIP_PRIMER,
  FELLOWSHIP_REFLECTION,
  countWords,
  scorePrimer,
  type FellowshipApplication,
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

type StoredRow = Omit<FellowshipApplication, "flags">;

export type CreateResult =
  | { ok: true; id: string }
  | { ok: false; status: number; message: string };

type Patch = { status?: FellowshipReviewStatus; reviewerNote?: string | null };

interface FellowshipStore {
  /** Checks that storage works (and creates the table if needed). */
  ready(): Promise<void>;
  create(input: FellowshipSubmission, meta: { ipHash: string | null }): Promise<CreateResult>;
  list(): Promise<StoredRow[]>;
  update(id: string, patch: Patch): Promise<StoredRow | null>;
}

const DUPLICATE_MESSAGE = "We already have an application from this email.";

function toRow(input: FellowshipSubmission, id: string, createdAt: Date): StoredRow {
  return {
    id,
    createdAt: createdAt.toISOString(),
    name: input.name,
    email: input.email,
    issueAreaId: input.issueAreaId,
    presence: input.presence,
    reflection: input.reflection,
    hopes: input.hopes,
    link: input.link ? input.link : null,
    wordCount: countWords(input.reflection),
    primerScore: scorePrimer(input.primerAnswers),
    primerTotal: FELLOWSHIP_PRIMER.length,
    eventsOptIn: !!input.eventsOptIn,
    elapsedMs: input.elapsedMs ?? null,
    status: "new",
    reviewerNote: null,
    demo: false,
  };
}

// ---------- memory ----------

function demoRows(): StoredRow[] {
  const base = {
    link: null,
    primerTotal: FELLOWSHIP_PRIMER.length,
    status: "new" as const,
    reviewerNote: null,
    demo: true,
  };
  const rows: StoredRow[] = [
    {
      ...base,
      id: "demo-1",
      createdAt: "2026-12-19T09:00:00.000Z",
      name: "Demo Applicant (made up)",
      email: "demo-applicant@example.com",
      issueAreaId: "public-ai-infrastructure",
      presence: "dc_area",
      reflection:
        "I'd start with: what compute can a regional public university get today for teaching, not research? Staffers hear a lot about frontier labs and very little about the instructors who can't run a model in class. The answer is concrete, it touches constituents in almost every district, and it shows quickly where existing programs stop. It also sets up the next question, which is who should run a teaching allocation and how big it needs to be. This is a made-up example seeded into the preview so organizers can see the review page.",
      hopes:
        "I'd like to understand how a staffer actually decides what to read, and to meet people in DC working on public compute. Even if I'm not selected, I'd love to join the seminar.",
      wordCount: 0,
      primerScore: 4,
      eventsOptIn: true,
      elapsedMs: 14 * 60 * 1000,
    },
    {
      ...base,
      id: "demo-2",
      createdAt: "2026-12-19T09:05:00.000Z",
      name: "Second Demo (made up)",
      email: "second-demo@example.com",
      issueAreaId: "ai-governance",
      presence: "elsewhere",
      reflection:
        "Certainly! In today's rapidly evolving landscape, AI governance plays a pivotal role. This is a made-up example of a low-effort application, seeded so organizers can see how the review flags look.",
      hopes: "Gain valuable experience.",
      wordCount: 0,
      primerScore: 1,
      eventsOptIn: false,
      elapsedMs: 50 * 1000,
    },
  ];
  return rows.map((r) => ({ ...r, wordCount: countWords(r.reflection) }));
}

class MemoryStore implements FellowshipStore {
  private rows: StoredRow[] = demoRows();

  async ready(): Promise<void> {}

  async create(input: FellowshipSubmission): Promise<CreateResult> {
    if (this.rows.some((r) => !r.demo && r.email === input.email)) {
      return { ok: false, status: 409, message: DUPLICATE_MESSAGE };
    }
    const id = randomUUID();
    this.rows.push(toRow(input, id, new Date()));
    return { ok: true, id };
  }

  async list(): Promise<StoredRow[]> {
    return [...this.rows].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async update(id: string, patch: Patch): Promise<StoredRow | null> {
    const row = this.rows.find((r) => r.id === id);
    if (!row) return null;
    if (patch.status) row.status = patch.status;
    if (patch.reviewerNote !== undefined) row.reviewerNote = patch.reviewerNote;
    return { ...row };
  }
}

// ---------- postgres ----------

const TABLE_SQL = `
create table if not exists public.fellowship_applications (
  id             varchar(64) primary key,
  cohort_key     varchar(64) not null,
  name           text not null,
  email          text not null,
  issue_area_id  varchar(64) not null,
  presence       varchar(32) not null,
  reflection     text not null,
  hopes          text not null default '',
  link           text,
  word_count     integer not null default 0,
  primer_score   integer not null default 0,
  primer_total   integer not null default 0,
  events_opt_in  boolean not null default false,
  elapsed_ms     bigint,
  ip_hash        varchar(64),
  status         varchar(24) not null default 'new',
  reviewer_note  text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint fellowship_applications_cohort_email unique (cohort_key, email)
);
alter table public.fellowship_applications add column if not exists hopes text not null default '';
alter table public.fellowship_applications enable row level security;
alter table public.fellowship_applications force row level security;
revoke all on public.fellowship_applications from anon, authenticated;
`;

type DbRow = {
  id: string;
  created_at: Date | string;
  name: string;
  email: string;
  issue_area_id: string;
  presence: string;
  reflection: string;
  hopes: string;
  link: string | null;
  word_count: number;
  primer_score: number;
  primer_total: number;
  events_opt_in: boolean;
  elapsed_ms: number | string | null;
  status: string;
  reviewer_note: string | null;
};

const SELECT_COLUMNS = sql.raw(
  "id, created_at, name, email, issue_area_id, presence, reflection, hopes, link, word_count, primer_score, primer_total, events_opt_in, elapsed_ms, status, reviewer_note",
);

function fromDb(r: DbRow): StoredRow {
  return {
    id: r.id,
    createdAt: new Date(r.created_at).toISOString(),
    name: r.name,
    email: r.email,
    issueAreaId: r.issue_area_id,
    presence: r.presence as FellowshipPresence,
    reflection: r.reflection,
    hopes: r.hopes,
    link: r.link,
    wordCount: Number(r.word_count),
    primerScore: Number(r.primer_score),
    primerTotal: Number(r.primer_total),
    eventsOptIn: !!r.events_opt_in,
    elapsedMs: r.elapsed_ms === null ? null : Number(r.elapsed_ms),
    status: r.status as FellowshipReviewStatus,
    reviewerNote: r.reviewer_note,
    demo: false,
  };
}

class PostgresStore implements FellowshipStore {
  private tableReady: Promise<void> | null = null;

  private db() {
    const db = getDb();
    if (!db) throw Object.assign(new Error("Database is not configured"), { status: 503 });
    return db;
  }

  async ready(): Promise<void> {
    return this.ensureTable();
  }

  /** Create the table on first use. Idempotent. */
  private async ensureTable(): Promise<void> {
    if (!this.tableReady) {
      const db = this.db();
      this.tableReady = db.execute(sql.raw(TABLE_SQL)).then(
        () => undefined,
        (e: unknown) => {
          this.tableReady = null;
          throw e;
        },
      );
    }
    return this.tableReady;
  }

  async create(input: FellowshipSubmission, meta: { ipHash: string | null }): Promise<CreateResult> {
    await this.ensureTable();
    const row = toRow(input, randomUUID(), new Date());
    const result = await this.db().execute(sql`
      insert into fellowship_applications
        (id, cohort_key, name, email, issue_area_id, presence, reflection, hopes, link,
         word_count, primer_score, primer_total, events_opt_in, elapsed_ms, ip_hash)
      values
        (${row.id}, 'policy-fellowship-2027', ${row.name}, ${row.email}, ${row.issueAreaId},
         ${row.presence}, ${row.reflection}, ${row.hopes}, ${row.link}, ${row.wordCount}, ${row.primerScore},
         ${row.primerTotal}, ${row.eventsOptIn}, ${row.elapsedMs}, ${meta.ipHash})
      on conflict (cohort_key, email) do nothing
      returning id
    `);
    if (!result.rows[0]) return { ok: false, status: 409, message: DUPLICATE_MESSAGE };
    return { ok: true, id: row.id };
  }

  async list(): Promise<StoredRow[]> {
    await this.ensureTable();
    const result = await this.db().execute(sql`
      select ${SELECT_COLUMNS} from fellowship_applications
      order by created_at desc
      limit 5000
    `);
    return (result.rows as unknown as DbRow[]).map(fromDb);
  }

  async update(id: string, patch: Patch): Promise<StoredRow | null> {
    await this.ensureTable();
    const setNote = patch.reviewerNote !== undefined;
    const result = await this.db().execute(sql`
      update fellowship_applications
      set status = coalesce(${patch.status ?? null}::varchar, status),
          reviewer_note = case when ${setNote}::boolean then ${patch.reviewerNote ?? null}::text
                               else reviewer_note end,
          updated_at = now()
      where id = ${id}
      returning ${SELECT_COLUMNS}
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
  /^\s*(certainly|sure|absolutely|great question)[!,.]/i,
  /\bi hope this helps\b/i,
  /\[(insert|your name|name)[^\]]*\]/i,
  /\b(rapidly evolving landscape|pivotal role|delve into|in today's (fast-paced|digital|rapidly))\b/i,
];

function normalizeForDup(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/** Reviewer hints. They help sort; nothing is rejected because of them. */
export function withFlags(rows: StoredRow[]): FellowshipApplication[] {
  const seen = new Map<string, number>();
  for (const r of rows) {
    const k = normalizeForDup(r.reflection);
    seen.set(k, (seen.get(k) ?? 0) + 1);
  }
  return rows.map((r) => {
    const flags: string[] = [];
    if (r.presence === "elsewhere") flags.push("Not DC-based");
    if (r.presence === "relocating") flags.push("Moving to DC");
    if (r.wordCount < FELLOWSHIP_REFLECTION.minWords) flags.push(`Short (${r.wordCount} words)`);
    if (r.wordCount > FELLOWSHIP_REFLECTION.maxWords) flags.push(`Long (${r.wordCount} words)`);
    if (r.primerTotal > 0 && r.primerScore < Math.ceil(r.primerTotal / 2)) {
      flags.push(`Primer ${r.primerScore}/${r.primerTotal}`);
    }
    if (r.elapsedMs !== null && r.elapsedMs < 3 * 60 * 1000) {
      flags.push(`Done in ${Math.max(1, Math.round(r.elapsedMs / 60000))} min`);
    }
    if (CHATBOT_ARTIFACTS.some((re) => re.test(r.reflection) || re.test(r.hopes))) {
      flags.push("Chatbot phrasing");
    }
    if ((seen.get(normalizeForDup(r.reflection)) ?? 0) > 1) flags.push("Same text as another");
    return { ...r, flags };
  });
}

