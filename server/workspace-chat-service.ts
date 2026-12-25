import { and, asc, eq, sql } from "drizzle-orm";
import { chatMessages, chatSessions, networkTasks, users } from "@shared/schema";
import type { WorkspaceChatMessage } from "@shared/network-feed";
import { getDb } from "./db";
import { assertUserOrganizationMember } from "./task-organization";
import { completeWorkspaceReply } from "./workspace-chat-reply";

export async function graduateOnboardingToWorkspace(input: {
  userId: string;
  onboardingMessages: Array<{ role: "assistant" | "user"; content: string }>;
  activeIntent?: string | null;
}) {
  const db = getDb();
  if (!db) throw new Error("Database is not configured");

  const onboardingSessionRows = await db
    .insert(chatSessions)
    .values({
      userId: input.userId,
      type: "onboarding",
      title: "Onboarding",
      activeIntent: input.activeIntent ?? null,
      archived: true,
    })
    .returning();
  const onboardingSession = onboardingSessionRows[0]!;

  if (input.onboardingMessages.length > 0) {
    await db.insert(chatMessages).values(
      input.onboardingMessages.map((m) => ({
        sessionId: onboardingSession.id,
        role: m.role,
        content: m.content,
      })),
    );
  }

  const workspaceRows = await db
    .select()
    .from(chatSessions)
    .where(and(eq(chatSessions.userId, input.userId), eq(chatSessions.type, "workspace")))
    .orderBy(asc(chatSessions.createdAt))
    .limit(1);
  let workspace = workspaceRows[0];
  if (!workspace) {
    const created = await db
      .insert(chatSessions)
      .values({
        userId: input.userId,
        type: "workspace",
        title: "Workspace",
        graduatedFromSessionId: onboardingSession.id,
        activeIntent: input.activeIntent ?? null,
      })
      .returning();
    workspace = created[0]!;
  } else {
    await db
      .update(chatSessions)
      .set({
        graduatedFromSessionId: onboardingSession.id,
        activeIntent: input.activeIntent ?? workspace.activeIntent ?? null,
        updatedAt: new Date(),
      })
      .where(eq(chatSessions.id, workspace.id));
  }
  return {
    onboardingSessionId: onboardingSession.id,
    workspaceSessionId: workspace.id,
  };
}

export async function sendWorkspaceMessage(input: {
  userId: string;
  sessionId: string;
  content: string;
}) {
  const db = getDb();
  if (!db) throw new Error("Database is not configured");
  const rows = await db
    .select()
    .from(chatSessions)
    .where(and(eq(chatSessions.id, input.sessionId), eq(chatSessions.userId, input.userId)))
    .limit(1);
  if (!rows[0]) {
    const err = new Error("Workspace session not found");
    (err as { status?: number }).status = 404;
    throw err;
  }

  const session = rows[0]!;

  const [userRows, taskRows] = await Promise.all([
    db.select().from(users).where(eq(users.id, input.userId)).limit(1),
    db
      .select({ title: networkTasks.title })
      .from(networkTasks)
      .where(eq(networkTasks.ownerUserId, input.userId))
      .orderBy(asc(networkTasks.createdAt))
      .limit(20),
  ]);
  const user = userRows[0];
  const userName = user ? `${user.firstName} ${user.lastName}`.trim() : "the user";

  const historyRows = await db
    .select()
    .from(chatMessages)
    .where(eq(chatMessages.sessionId, input.sessionId))
    .orderBy(asc(chatMessages.createdAt));

  const assistantText = await completeWorkspaceReply(
    [
      ...historyRows.map((m) => ({
        role: m.role as "user" | "assistant",
        content: m.content,
      })),
      { role: "user", content: input.content },
    ],
    {
      userName,
      activeIntent: session.activeIntent,
      taskTitles: taskRows.map((t) => t.title),
    },
  );

  // Both are saved only once there is a reply. Until then the words are still in the person's box,
  // and a copy kept here would be there twice after they try again.
  const [savedUser, savedAssistant] = await db.transaction(async (tx) => {
    const save = async (role: "user" | "assistant", content: string) => {
      const [row] = await tx
        .insert(chatMessages)
        // The default, now(), stands still inside a transaction, and messages are read in order of time.
        .values({ sessionId: input.sessionId, role, content, createdAt: sql`clock_timestamp()` })
        .returning();
      return row!;
    };
    return [await save("user", input.content), await save("assistant", assistantText)];
  });

  return {
    userMessage: {
      id: savedUser.id,
      role: "user",
      content: savedUser.content,
      createdAt: savedUser.createdAt.toISOString(),
    } satisfies WorkspaceChatMessage,
    assistantMessage: {
      id: savedAssistant.id,
      role: "assistant",
      content: savedAssistant.content,
      createdAt: savedAssistant.createdAt.toISOString(),
    } satisfies WorkspaceChatMessage,
  };
}

export async function createTaskFromDraft(input: {
  ownerUserId: string;
  title: string;
  description: string;
  rawSourceDoc?: string | null;
  sourceSessionId?: string | null;
  organizationId?: string | null;
  deliveryChannels?: { kind: string; address: string; state?: string }[];
}) {
  const db = getDb();
  if (!db) throw new Error("Database is not configured");
  if (input.organizationId) {
    await assertUserOrganizationMember(input.ownerUserId, input.organizationId);
  }
  const taskId = `T-${Math.floor(Math.random() * 900000 + 100000)}`;
  const deliveryChannels = input.deliveryChannels?.length ? input.deliveryChannels : [];
  const rows = await db
    .insert(networkTasks)
    .values({
      id: taskId,
      organizationId: input.organizationId ?? null,
      ownerUserId: input.ownerUserId,
      title: input.title,
      description: input.description,
      rawSourceDoc: input.rawSourceDoc ?? null,
      sourceSessionId: input.sourceSessionId ?? null,
      status: "draft",
      deliveryChannels,
    })
    .returning();
  return rows[0]!;
}
