import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { getDatabaseUrl } from "@shared/database-url";
import { poolConfigFromUrl } from "@shared/pg-pool";
import * as schema from "@shared/schema";
import { logFailure } from "./errors";

let pool: pg.Pool | undefined;

export function getDb() {
  const url = getDatabaseUrl();
  if (!url) {
    return undefined;
  }
  if (!pool) {
    pool = new pg.Pool(poolConfigFromUrl(url));
    // The database may close a connection nobody is using. The pool opens a new one when it's needed.
    pool.on("error", (e) => logFailure("db/idle-connection", { code: (e as { code?: unknown }).code }));
    // The same can happen between two steps of a transaction. The next step then fails with an answer.
    pool.on("connect", (client) => client.on("error", () => {}));
  }
  return drizzle(pool, { schema });
}

// Vercel previews share the production database.
export function mayWrite(): boolean {
  if (process.env.VERCEL === "1") return process.env.VERCEL_ENV === "production";
  return true;
}
