import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { channelCredentials, users } from "@shared/schema";
import { SESSION_COOKIE_NAME, signSessionToken } from "./auth";
import { getDb } from "./db";

test("Members can disable and disconnect Telegram before migration 0015", async (t) => {
  const host = new URL(process.env.POSTGRES_URL ?? "postgres://unset").hostname;
  assert.ok(["localhost", "127.0.0.1"].includes(host), "Use a throwaway local database.");

  // Give this test process only the two older tables. Other tests keep using the migrated schema.
  const schema = "telegram_" + randomBytes(8).toString("hex");
  process.env.PGOPTIONS = "-c search_path=" + schema;
  process.env.SESSION_SECRET = randomBytes(32).toString("hex");
  process.env.TELEGRAM_BOT_TOKEN = "123456:TEST_BOT_TOKEN";
  delete process.env.TELEGRAM_WEBHOOK_SECRET;
  delete process.env.TELEGRAM_BOT_USERNAME;
  delete process.env.VERCEL;
  const db = getDb()!;
  const pool = db.$client;
  await pool.query(`create schema ${schema}`);
  t.after(async () => {
    await pool.query(`drop schema ${schema} cascade`);
    await pool.end();
  });
  assert.equal((await pool.query("select current_schema()")).rows[0].current_schema, schema);
  await pool.query("create table users (like public.users including defaults)");
  await pool.query("create table channel_credentials (like public.channel_credentials including defaults)");
  const [member] = await db.insert(users).values({
    firstName: "Test", lastName: "Member", email: "member@example.org", passwordHash: "unused",
  }).returning();
  await db.insert(channelCredentials).values({
    userId: member.id, provider: "telegram", accountLabel: "Test", credentialRef: '{"chatId":"12345678"}',
  });

  const { createApp } = await import("./app");
  const app = await createApp();
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  t.after(() => { server.close(); });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/connectors/mine/telegram`;
  const cookie = SESSION_COOKIE_NAME + "=" + await signSessionToken(member.id);
  const headers = { cookie, "Content-Type": "application/json" };
  const disable = await fetch(url, { method: "PATCH", headers, body: '{"status":"disabled"}' });
  const [row] = await db.select().from(channelCredentials);
  const disconnect = await fetch(url, { method: "DELETE", headers });
  assert.deepEqual([disable.status, row.status, disconnect.status], [200, "disabled", 200]);
  assert.deepEqual(await db.select().from(channelCredentials), []);
});
