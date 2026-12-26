import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, or, sql } from "drizzle-orm";
import { slackConnectorCodes as codes } from "@shared/schema";
import { slackAdapter } from "../connectors/adapters/slack-adapter";
import { getDb, mayWrite } from "../db";

const digest = (code: string) => createHash("sha256").update(code).digest("hex");
const recent = () => gt(codes.createdAt, sql`now() - interval '10 minutes'`);

export async function requestSlackCode(userId: string, credential: unknown) {
  if (!mayWrite() || !slackAdapter.isPlatformConfigured()) return "Slack is unavailable.";
  const setup = slackAdapter.validateSetup(credential);
  if (!setup.ok) return setup.message;
  const { address } = setup;
  const code = randomBytes(8).toString("hex");
  const allowed = await getDb()!.transaction(async tx => {
    // One request per account and destination in ten minutes, even after a successful setup.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('slack-connector-code'))`);
    const [existing] = await tx.select().from(codes).where(and(recent(),
      or(eq(codes.userId, userId), eq(codes.address, address)))).limit(1);
    if (existing) return false;
    const values = { address, digest: digest(code), createdAt: new Date() };
    await tx.insert(codes).values({ userId, ...values }).onConflictDoUpdate({ target: codes.userId, set: values });
    return true;
  });
  if (!allowed) return "Please wait ten minutes before requesting another code.";
  const sent = await slackAdapter.sendText({
    address, text: "Your Sourceful connection code is " + code +
      ". Enter it in your dashboard within ten minutes. Never share this code. If you didn’t request it, ignore this message.",
  });
  if (!sent.ok) return "We couldn’t send the code. Check the ID and try again in ten minutes.";
}

export async function consumeSlackCode(userId: string, address: string, code?: string) {
  if (!mayWrite() || !code) return false;
  const [used] = await getDb()!.update(codes).set({ digest: null }).where(and(
    eq(codes.userId, userId), eq(codes.address, address), eq(codes.digest, digest(code.trim())), recent(),
  )).returning({ userId: codes.userId });
  return Boolean(used);
}
