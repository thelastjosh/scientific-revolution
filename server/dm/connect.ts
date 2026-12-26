import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { and, eq, gt, isNull, like } from "drizzle-orm";
import { channelCredentials, dmConnectTokens, dmEvents } from "@shared/schema";
import { telegramAdapter } from "../connectors/adapters/telegram-adapter";
import { upsertUserConnector } from "../connectors/connector-service";
import { getDb, mayWrite } from "../db";

const provider = "telegram";
const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex");

// Keep the whole /start payload within Telegram's 64 characters, without exposing a user ID.
function sign(nonce: string, secret: string) {
  const tag = createHmac("sha256", secret).update("telegram-connect:" + nonce)
    .digest().subarray(0, 16).toString("base64url");
  return nonce + tag;
}

export async function createConnectToken(userId: string, secret: string) {
  if (!mayWrite()) return;
  const token = sign(randomBytes(16).toString("base64url"), secret);
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
  const fields = { tokenHash: tokenHash(token), expiresAt, consumedAt: null, createdAt: new Date() };
  await getDb()!.insert(dmConnectTokens).values({ userId, provider, ...fields })
    .onConflictDoUpdate({ target: [dmConnectTokens.userId, dmConnectTokens.provider], set: fields });
  return { token, expiresAt };
}

export async function revokeTelegramLink(userId: string) {
  if (!mayWrite()) return;
  try {
    await getDb()!.delete(dmConnectTokens).where(and(
      eq(dmConnectTokens.userId, userId), eq(dmConnectTokens.provider, provider),
    ));
  } catch (error) {
    // Before migration 0015 there are no pending links to revoke. Members can still opt out.
    if ((error as { code?: string }).code !== "42P01") throw error;
  }
}

export async function isTelegramConnected(chatId: string) {
  // Narrow the candidates in Postgres, then compare the complete ID using the adapter's parser.
  const rows = await getDb()!.select({ ref: channelCredentials.credentialRef })
    .from(channelCredentials).where(and(
      eq(channelCredentials.provider, provider), eq(channelCredentials.status, "active"),
      like(channelCredentials.credentialRef, `%${chatId}%`),
    ));
  return rows.some(({ ref }) => {
    const credential = telegramAdapter.parseCredentialRef(ref);
    return credential && "chatId" in credential && credential.chatId === chatId;
  });
}

export async function connectTelegram(
  token: string, secret: string, eventId: string, chatId: string, accountLabel: string,
) {
  if (!mayWrite()) return;
  // Save the credential and spend the link together. A failed write can be retried by Telegram.
  return getDb()!.transaction(async tx => {
    const [event] = await tx.insert(dmEvents).values({
      channel: provider, externalEventId: eventId, senderId: chatId, eventType: "connect",
    }).onConflictDoNothing().returning({ id: dmEvents.id });
    if (!event) return;

    const valid = /^[\w-]{44}$/.test(token) &&
      timingSafeEqual(Buffer.from(token), Buffer.from(sign(token.slice(0, 22), secret)));
    const now = new Date();
    const [claimed] = valid ? await tx.update(dmConnectTokens).set({ consumedAt: now }).where(and(
      eq(dmConnectTokens.provider, provider), eq(dmConnectTokens.tokenHash, tokenHash(token)),
      isNull(dmConnectTokens.consumedAt), gt(dmConnectTokens.expiresAt, now),
    )).returning({ userId: dmConnectTokens.userId }) : [];

    if (claimed) {
      const saved = await upsertUserConnector({
        userId: claimed.userId, provider, accountLabel, credential: { chatId },
      }, tx);
      if (!saved.ok) throw new Error("Could not save Telegram connection");
    }
    await tx.update(dmEvents).set({ status: claimed ? "connected" : "ignored" })
      .where(eq(dmEvents.id, event.id));
    return Boolean(claimed);
  });
}
