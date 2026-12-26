/**
 * A pause after many sign-ins that didn't work.
 *
 * We count per email and connection, so a pause never reaches the same person somewhere else, and per
 * connection, with room for a whole school behind one. Every copy of the server shares the counts, in
 * `email_events`. Their IDs are keyed hashes: no email, address or password is kept.
 */
import { createHmac } from "node:crypto";
import type { Request } from "express";
import { and, eq, sql } from "drizzle-orm";
import { emailEvents } from "@shared/schema";
import { getDb, mayWrite } from "./db";
import { logFailure } from "./errors";
import { addressOf } from "./reading-limit";

export const TRIES_PER_EMAIL = 10;
export const TRIES_PER_CONNECTION = 100;
export const PAUSE_MINUTES = 15;

const TYPE = "sign_in_tries";
const PAUSE = sql.raw(`interval '${PAUSE_MINUTES} minutes'`);
const tries = sql`(${emailEvents.payload}->>'n')::int`;

type Db = NonNullable<ReturnType<typeof getDb>>;

/** One connection can hold a whole range of IPv6 addresses, so those count by their first 48 bits. */
export function connectionOf(address: string): string {
  const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
  if (v4 || !address.includes(":")) return v4 ?? address;
  try {
    // Written in one way, "::" stands for two or more empty groups.
    const [start] = new URL(`http://[${address.split("%")[0]}]`).hostname.slice(1, -1).split("::");
    return [...start!.split(":"), "0", "0"].slice(0, 3).map((group) => group || "0").join(":");
  } catch {
    return address;
  }
}

/** What a count is kept under: "email", an email and a connection, or "connection" and a connection. */
export function idOf(...parts: string[]): string {
  const key = createHmac("sha256", process.env.SESSION_SECRET ?? "").update("sourceful-sign-in-tries-v1").digest();
  return `${TYPE}:${createHmac("sha256", key).update(JSON.stringify(parts)).digest("hex")}`;
}

/** Adds one to a count, or starts it again when its time is over. */
const addOne = sql`
  on conflict (id) do update set
    payload = jsonb_build_object('n', case when email_events.created_at > now() - ${PAUSE}
      then (email_events.payload->>'n')::int + 1 else 1 end),
    created_at = case when email_events.created_at > now() - ${PAUSE} then email_events.created_at else now() end
  returning (payload->>'n')::int as n, created_at`;

const secondsLeft = sql.raw(`ceil(extract(epoch from created_at + interval '${PAUSE_MINUTES} minutes' - now()))::int`);

function longest(rows: Record<string, unknown>[]): number {
  return Math.max(0, ...rows.map((row) => Number(row.wait)));
}

/** Seconds until this try is welcome, or 0 when it is now. Then it is counted, before we know how it goes. */
async function count(db: Db, mine: string, everyone: string): Promise<number> {
  // Only reads, so asking again during a pause writes nothing.
  const paused = await db.execute(sql`
    select ${secondsLeft} as wait from email_events
    where id in (${mine}, ${everyone}) and created_at > now() - ${PAUSE}
      and (payload->>'n')::int >= case id when ${mine} then ${TRIES_PER_EMAIL}::int else ${TRIES_PER_CONNECTION}::int end`);
  if (paused.rows.length) return Math.max(1, longest(paused.rows));

  // One step, so tries at the same moment each get their own number.
  const over = await db.execute(sql`
    with mine as (
      insert into email_events (id, email_type, recipient, subject, status, payload)
      values (${mine}, ${TYPE}, '', '', 'counted', '{"n":1}')
      ${addOne}
    ), everyone as (
      insert into email_events (id, email_type, recipient, subject, status, payload)
      select ${everyone}, ${TYPE}, '', '', 'counted', '{"n":1}'::jsonb from mine where n <= ${TRIES_PER_EMAIL}
      ${addOne}
    )
    select ${secondsLeft} as wait from mine where n > ${TRIES_PER_EMAIL}
    union all
    select ${secondsLeft} from everyone where n > ${TRIES_PER_CONNECTION}`);
  return over.rows.length ? Math.max(1, longest(over.rows)) : 0;
}

let nextTidy = 0;

/** Takes away counts whose time is over, now and then. */
async function tidy(db: Db): Promise<void> {
  if (Date.now() < nextTidy) return;
  nextTidy = Date.now() + PAUSE_MINUTES * 60_000;
  await db.execute(sql`
    delete from email_events where id in (
      select id from email_events where email_type = ${TYPE} and created_at < now() - ${PAUSE}
      for update skip locked)`);
}

let saidSo = false;

/** The visitor's own address, or nothing where we can't be sure that it's theirs and not one they all share. */
function visitorOf(req: Request): string | undefined {
  // The built server is live, and there only Vercel tells us who is asking.
  const sure = process.env.VERCEL === "1" || process.env.NODE_ENV !== "production";
  const address = sure ? addressOf(req) : undefined;
  if (!address && !saidSo) {
    saidSo = true;
    console.error("[auth] We can't tell visitors' connections apart, so sign-in tries aren't counted. Check that VERCEL is set.");
  }
  return address;
}

const uncounted = { wait: 0, worked: async () => {} };

/**
 * Ask before looking at the password. `wait` is in seconds. Call `worked` when they're in, because only
 * sign-ins that don't work should count. If we can't count, signing in goes on without it.
 */
export async function countSignInTry(req: Request, email: string): Promise<typeof uncounted> {
  // Previews share the live database.
  if (!mayWrite()) return uncounted;
  const address = visitorOf(req);
  if (!address) return uncounted;
  try {
    const db = getDb();
    if (!db) return uncounted;
    const connection = connectionOf(address);
    const mine = idOf("email", email, connection);
    const everyone = idOf("connection", connection);
    const wait = await count(db, mine, everyone);
    if (!wait) await tidy(db).catch((e) => logFailure("auth/tidy-sign-in-tries", e));
    return {
      wait,
      worked: async () => {
        try {
          await db.delete(emailEvents).where(eq(emailEvents.id, mine));
          await db
            .update(emailEvents)
            .set({ payload: sql`jsonb_build_object('n', ${tries} - 1)` })
            .where(and(eq(emailEvents.id, everyone), sql`${tries} > 0`));
        } catch (e) {
          logFailure("auth/sign-in-worked", e);
        }
      },
    };
  } catch (e) {
    logFailure("auth/count-sign-in-tries", e);
    return uncounted;
  }
}

/** The same for every email, whether or not we know it. */
export function pausedMessage(wait: number): string {
  const minutes = Math.ceil(wait / 60);
  return `A lot of sign-ins didn't work, so we're taking a short break from them. Please try again in ${
    minutes === 1 ? "a minute" : `${minutes} minutes`
  }.`;
}
