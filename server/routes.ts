import { registerSlackWebhook, resumeSlack } from "./slack/inbound";
import { resumeInterview } from "./email/interview-store";
import type { Express, Request, Response } from "express";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { HOME_OPENING_MESSAGE_VARIANTS } from "@shared/onboarding-opening";
import {
  channelCredentials,
  networkTasks,
  organizations,
  postTaskSurveys,
  uiExperimentVariantSchema,
  userContextEntries,
  users,
} from "@shared/schema";
import { completeOnboardingReply } from "./onboarding-chat";
import {
  getInviteByToken,
  normalizeInviteToken,
  openingMessageFromInvite,
} from "./onboarding-invite-service";
import {
  listUiExperiments,
  updateUiExperiment,
} from "./ui-experiments-service";
import { registerAuthRoutes } from "./auth-routes";
import {
  getOnboardingContextForUser,
  upsertOnboardingContextForUser,
} from "./onboarding-context-service";
import { buildProfileFromPublicUrl } from "./onboarding-link-profile";
import { getDashboardBundle } from "./dashboard-service";
import { getDb, mayWrite } from "./db";
import { logFailure } from "./errors";
import { storage } from "./storage";
import {
  createTaskFromDraft,
  graduateOnboardingToWorkspace,
  sendWorkspaceMessage,
} from "./workspace-chat-service";
import { draftFromDocument } from "./task-extraction";
import { isAdminUser, requireRole } from "./admin-access";
import { listRecentAdminEvents, recordChange, recordRead } from "./admin-events";
import { safe } from "./auth-middleware";
import {
  createInvite,
  evaluateInviteValidity,
  listInvitesForCreator,
  revokeInvite,
} from "./invite-lifecycle-service";
import { applyInviteContextToUser } from "./invite-application-service";
import { sendInviteEmail, sendOnboardingFollowUpEmail } from "./email/onboarding-email-service";
import { registerResendInboundWebhook } from "./email/resend-inbound-webhook";
import { registerAgentMailInboundWebhook } from "./email/agentmail-inbound-webhook";
import { sendTaskHandoffEmailIfNeeded } from "./email/task-handoff-email";
import { sendConnectorHandoffsIfNeeded } from "./connectors/task-handoff-service";
import { sendAdminTest } from "./connectors/connector-service";
import { registerConnectorRoutes } from "./connector-routes";
import { extractCvText } from "./onboarding-cv-service";
import { registerNetworkRoutes } from "./network-routes";
import { registerAgentOfferRoutes } from "./agent-offer-routes";
import { stopOfferIfOver } from "./agent-offer-service";
import { registerMatchmakingRoutes } from "./routes/matchmaking-routes";
import { registerRoleRoutes } from "./routes/role-routes";
import { registerFellowshipPilotRoutes } from "./routes/fellowship-pilot-routes";
import { registerAgentRoutes } from "./routes/agent-routes";
import { registerHumanCheckRoutes } from "./human-check";
import { assertUserOrganizationMember, isOrganizationMember, mayInviteInto, visibleTaskHistory } from "./task-organization";
import {
  adminSendTestEmail,
  adminSendTestWorkspaceMessage,
} from "./admin-member-notify-service";

const patchBodySchema = z.object({
  enabled: z.boolean().optional(),
  variant: uiExperimentVariantSchema.optional(),
});

const onboardingChatBodySchema = z.object({
  inviteToken: z.string().max(128).nullable().optional(),
  /** Matches hero A/B on home so the system prompt is aligned with what the user saw. */
  entryOpeningLine: z
    .enum([
      HOME_OPENING_MESSAGE_VARIANTS[0],
      HOME_OPENING_MESSAGE_VARIANTS[1],
    ])
    .optional(),
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string(),
      }),
    )
    .min(1),
});

const onboardingContextBodySchema = z.object({
  persona: z.enum(["invite_link", "invite_no_link", "general"]),
  inviteToken: z.string().max(128).nullable(),
  inviteEmail: z.string().email().nullable(),
  onboardingStep: z.string().min(1).max(120),
  summary: z.string().max(5000).nullable(),
});

const profileFromLinkBodySchema = z.object({
  url: z.string().min(1).max(2000).url(),
});

const graduateBodySchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string(),
      }),
    )
    .default([]),
  activeIntent: z.string().max(200).nullable().optional(),
  inviteToken: z.string().max(128).nullable().optional(),
});

const inviteCreateSchema = z.object({
  firstName: z.string().trim().min(1).max(120).nullable().optional(),
  email: z.string().email().nullable().optional(),
  description: z.string().max(2000).nullable().optional(),
  researchSummary: z.string().max(5000).nullable().optional(),
  organizationId: z.string().max(64).nullable().optional(),
  inviterRelationshipLabel: z.string().max(128).nullable().optional(),
  inviterContextSummary: z.string().max(5000).nullable().optional(),
  maxUses: z.number().int().min(1).max(100000).nullable().optional(),
  expiresAtIso: z.string().datetime().nullable().optional(),
});

const cvExtractBodySchema = z.object({
  filename: z.string().min(1).max(300),
  mimeType: z.string().min(1).max(200),
  contentBase64: z.string().min(1).max(30_000_000),
});

const workspaceChatBodySchema = z.object({
  sessionId: z.string().min(1),
  content: z.string().min(1).max(6000),
});

const taskExtractSchema = z.object({
  rawSourceDoc: z.string().min(1).max(50000),
});

const deliveryChannelEntrySchema = z.object({
  kind: z.enum(["email"]),
  address: z.string().email(),
  state: z.string().max(64).optional(),
});

const taskCreateSchema = z.object({
  title: z.string().min(1).max(200),
  description: z.string().min(1).max(10000),
  rawSourceDoc: z.string().max(50000).nullable().optional(),
  sourceSessionId: z.string().nullable().optional(),
  organizationId: z.string().min(1).max(64).nullable().optional(),
  deliveryChannels: z.array(deliveryChannelEntrySchema).max(10).optional(),
});

const taskUpdateSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  description: z.string().min(1).max(10000).optional(),
  status: z.enum(["draft", "open", "completed", "archived"]).optional(),
  organizationId: z.string().min(1).max(64).nullable().optional(),
  deliveryChannels: z.array(deliveryChannelEntrySchema).max(10).optional(),
});

const profileUpdateSchema = z.object({
  firstName: z.string().trim().min(1).max(50).optional(),
  lastName: z.string().trim().min(1).max(50).optional(),
  bio: z.string().max(6000).nullable().optional(),
  profileMarkdown: z.string().max(50000).optional(),
  relationshipMarkdown: z.string().max(50000).optional(),
  skillMarkdown: z.string().max(50000).optional(),
});

const adminMemberNotifySchema = z.object({
  channel: z.enum(["email", "workspace_message", "telegram", "slack"]),
  subject: z.string().max(200).optional(),
  body: z.string().max(8000).optional(),
});

const adminMemberContactPatchSchema = z.object({
  phoneNumber: z.string().max(40).nullable().optional(),
});

function toIsoOrNull(value: unknown): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") return value;
  return null;
}

function maskCredentialRef(ref: string | null | undefined): string {
  const s = (ref ?? "").trim();
  if (!s) return "";
  if (s.length <= 8) return "· (stored)";
  return `${s.slice(0, 3)}…${s.slice(-3)}`;
}

export async function registerRoutes(app: Express): Promise<void> {
  // First, so the human check runs before the routes it guards.
  registerHumanCheckRoutes(app);
  registerAgentRoutes(app);
  registerAuthRoutes(app);

  app.get("/api/dashboard", async (req: Request, res: Response) => {
    if (!req.userId) {
      return res.status(401).json({ message: "Sign in required" });
    }
    if (!getDb()) {
      return res.status(503).json({
        message:
          "Database not configured. Set DATABASE_URL, run npm run db:migrate, then npm run db:seed.",
      });
    }
    const user = await storage.getUser(req.userId);
    if (!user) {
      return res.status(401).json({ message: "User not found" });
    }
    const data = await getDashboardBundle(user);
    // Admins get everyone's address and bio here. Members get names.
    if (data.isAdmin) await recordRead(req.userId, "dashboard_people_read");
    res.setHeader("Cache-Control", "private, no-store");
    res.json(data);
  });

  app.post("/api/onboarding/graduate", async (req: Request, res: Response) => {
    if (!req.userId) return res.status(401).json({ message: "Sign in required" });
    const parsed = graduateBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: parsed.error.flatten() });
    }
    const out = await graduateOnboardingToWorkspace({
      userId: req.userId,
      onboardingMessages: parsed.data.messages,
      activeIntent: parsed.data.activeIntent ?? null,
    });
    const user = await storage.getUser(req.userId);
    if (parsed.data.inviteToken && user) {
      await applyInviteContextToUser({
        inviteToken: parsed.data.inviteToken,
        userId: user.id,
        userEmail: user.email,
        onboardingStep: "workspace_ready",
        sessionId: out.workspaceSessionId,
      });
    }
    if (user) {
      await sendOnboardingFollowUpEmail({
        userId: user.id,
        recipientEmail: user.email,
        recipientFirstName: user.firstName,
      });
    }
    res.json(out);
  });

  app.get("/api/onboarding/bootstrap", async (req: Request, res: Response) => {
    try {
      const raw =
        typeof req.query.invite === "string" ? req.query.invite : undefined;
      const token = normalizeInviteToken(raw);
      const invite = await getInviteByToken(token);
      const inviteValidity = evaluateInviteValidity(invite);
      const resumeToken = req.get("X-Interview-Token");
      // Must not cache: openingMessage is A/B random; cached responses always repeat one line.
      res.setHeader("Cache-Control", "private, no-store, no-cache, must-revalidate");
      res.json({
        interview: !token || inviteValidity === "valid"
          ? resumeToken?.startsWith("slack-")
            ? await resumeSlack(resumeToken, token)
            : await resumeInterview(resumeToken, token)
          : undefined,
        openingMessage: openingMessageFromInvite(invite),
        inviteValidity,
        inviteFirstName: invite?.firstName?.trim() ?? null,
        inviteProfile: invite
          ? {
              token: invite.token,
              creatorUserId: invite.creatorUserId ?? null,
              organizationId: invite.organizationId ?? null,
              inviterRelationshipLabel: invite.inviterRelationshipLabel ?? null,
              inviterContextSummary: invite.inviterContextSummary ?? null,
              maxUses: invite.maxUses ?? null,
              useCount: invite.useCount ?? 0,
              expiresAt: invite.expiresAt?.toISOString() ?? null,
              revokedAt: invite.revokedAt?.toISOString() ?? null,
              firstName: invite.firstName ?? null,
              email: invite.email ?? null,
              description: invite.description ?? null,
              researchSummary: invite.researchSummary ?? null,
            }
          : null,
      });
    } catch (e: unknown) {
      console.error("[onboarding/bootstrap] failed");
      res.status(500).json({ message: "Failed to load onboarding" });
    }
  });

  app.post("/api/onboarding/profile-from-link", async (req: Request, res: Response) => {
    const parsed = profileFromLinkBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "Valid url is required" });
    }
    const profile = await buildProfileFromPublicUrl(parsed.data.url);
    res.json({ profile });
  });

  app.post("/api/onboarding/cv/extract", async (req: Request, res: Response) => {
    const parsed = cvExtractBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: parsed.error.flatten() });
    }
    const out = await extractCvText(parsed.data);
    res.json(out);
  });

  app.get("/api/invites/:token/validate", async (req: Request, res: Response) => {
    const token = normalizeInviteToken(req.params.token);
    const invite = await getInviteByToken(token);
    const validity = evaluateInviteValidity(invite);
    res.json({ validity });
  });

  app.post("/api/invites", async (req: Request, res: Response) => {
    if (!req.userId) return res.status(401).json({ message: "Sign in required" });
    if (!mayWrite()) return res.status(403).json({ message: "Invites are disabled on previews" });
    const parsed = inviteCreateSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: parsed.error.flatten() });
    const inviter = await storage.getUser(req.userId);
    if (!inviter) return res.status(401).json({ message: "User not found" });
    const organizationId = parsed.data.organizationId || null;
    if (organizationId && !(await mayInviteInto(inviter, organizationId))) {
      return res.status(403).json({ message: "You can invite people into organizations you belong to." });
    }

    const creatorUserId = req.userId;
    const create = () => createInvite({
      creatorUserId,
      organizationId,
      inviterRelationshipLabel: parsed.data.inviterRelationshipLabel ?? null,
      inviterContextSummary: parsed.data.inviterContextSummary ?? null,
      firstName: parsed.data.firstName ?? null,
      email: parsed.data.email ?? null,
      description: parsed.data.description ?? null,
      researchSummary: parsed.data.researchSummary ?? null,
      maxUses: parsed.data.maxUses ?? null,
      expiresAt: parsed.data.expiresAtIso ? new Date(parsed.data.expiresAtIso) : null,
    });
    // Only an admin can invite people into an organization they aren't in themselves.
    const invite = organizationId && !(await isOrganizationMember(creatorUserId, organizationId))
      ? await recordChange(
          { actorUserId: creatorUserId, eventType: "invite_create", targetType: "organization", targetId: organizationId },
          create,
        )
      : await create();

    let organizationName: string | null = null;
    if (invite.organizationId) {
      const db = getDb();
      if (db) {
        const rows = await db
          .select()
          .from(organizations)
          .where(eq(organizations.id, invite.organizationId))
          .limit(1);
        organizationName = rows[0]?.name ?? null;
      }
    }
    const emailResult =
      invite.email
        ? await sendInviteEmail({
            inviteToken: invite.token,
            recipientEmail: invite.email,
            inviterName: `${inviter.firstName} ${inviter.lastName}`.trim(),
            organizationName,
            contextSummary: invite.inviterContextSummary ?? invite.description ?? null,
            creatorUserId: req.userId,
          })
        : null;

    res.status(201).json({
      invite: {
        ...invite,
        expiresAt: toIsoOrNull(invite.expiresAt),
        revokedAt: toIsoOrNull(invite.revokedAt),
        lastUsedAt: toIsoOrNull(invite.lastUsedAt),
        createdAt: toIsoOrNull(invite.createdAt),
      },
      emailResult,
    });
  });

  app.get("/api/invites/me", async (req: Request, res: Response) => {
    if (!req.userId) return res.status(401).json({ message: "Sign in required" });
    const invites = await listInvitesForCreator(req.userId);
    res.json({
      invites: invites.map((invite) => ({
        ...invite,
        validity: evaluateInviteValidity(invite),
        expiresAt: toIsoOrNull(invite.expiresAt),
        revokedAt: toIsoOrNull(invite.revokedAt),
        lastUsedAt: toIsoOrNull(invite.lastUsedAt),
        createdAt: toIsoOrNull(invite.createdAt),
      })),
    });
  });

  app.post("/api/invites/:token/revoke", async (req: Request, res: Response) => {
    if (!req.userId) return res.status(401).json({ message: "Sign in required" });
    const token = normalizeInviteToken(req.params.token);
    if (!token) return res.status(400).json({ message: "Invalid invite token" });
    const actorUserId = req.userId;
    const isAdmin = Boolean(req.user && isAdminUser(req.user));
    const revoke = () => revokeInvite(token, actorUserId, isAdmin);
    // Closing your own invite is yours to do. Closing a shared one, which has no creator, is an admin's work.
    const invite = isAdmin ? await getInviteByToken(token) : null;
    const revoked = invite && !invite.creatorUserId
      ? await recordChange(
          {
            actorUserId,
            eventType: "shared_invite_close",
            targetType: "invite",
            // The whole token is a private link, so the record gets enough of it to tell which one.
            targetId: `${token.slice(0, 8)}…`,
            payload: { organizationId: invite.organizationId ?? undefined },
          },
          revoke,
        )
      : await revoke();
    if (!revoked) return res.status(404).json({ message: "Invite not found" });
    res.json({ ok: true });
  });

  app.post("/api/onboarding/invite/apply", async (req: Request, res: Response) => {
    if (!req.userId) return res.status(401).json({ message: "Sign in required" });
    const parsed = z
      .object({
        inviteToken: z.string().max(128),
        onboardingStep: z.string().max(120).default("invite_applied"),
        sessionId: z.string().nullable().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: parsed.error.flatten() });
    const user = await storage.getUser(req.userId);
    if (!user) return res.status(401).json({ message: "User not found" });
    const out = await applyInviteContextToUser({
      inviteToken: parsed.data.inviteToken,
      userId: user.id,
      userEmail: user.email,
      onboardingStep: parsed.data.onboardingStep,
      sessionId: parsed.data.sessionId ?? null,
    });
    res.json(out);
  });

  app.post("/api/onboarding/chat", async (req: Request, res: Response) => {
    const parsed = onboardingChatBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: parsed.error.flatten() });
    }
    const token = normalizeInviteToken(parsed.data.inviteToken ?? null);
    const invite = await getInviteByToken(token);
    const message = await completeOnboardingReply(
      invite,
      parsed.data.messages,
      parsed.data.entryOpeningLine,
    );
    res.json({ message });
  });

  app.get("/api/onboarding/context", async (req: Request, res: Response) => {
    if (!req.userId) {
      return res.status(401).json({ message: "Sign in required" });
    }
    const context = await getOnboardingContextForUser(req.userId);
    res.json({ context });
  });

  app.put("/api/onboarding/context", async (req: Request, res: Response) => {
    if (!req.userId) {
      return res.status(401).json({ message: "Sign in required" });
    }
    const parsed = onboardingContextBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: parsed.error.flatten() });
    }
    const context = await upsertOnboardingContextForUser(req.userId, parsed.data);
    res.json({ context });
  });

  app.put("/api/profile/me", async (req: Request, res: Response) => {
    if (!req.userId) return res.status(401).json({ message: "Sign in required" });
    const parsed = profileUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: parsed.error.flatten() });
    }
    const db = getDb();
    if (!db) return res.status(503).json({ message: "Database is not configured" });
    const rows = await db
      .update(users)
      .set({
        firstName: parsed.data.firstName,
        lastName: parsed.data.lastName,
        bio: parsed.data.bio,
        profileMarkdown: parsed.data.profileMarkdown,
        relationshipMarkdown: parsed.data.relationshipMarkdown,
        skillMarkdown: parsed.data.skillMarkdown,
        updatedAt: new Date(),
      })
      .where(eq(users.id, req.userId))
      .returning();
    const user = rows[0];
    if (!user) return res.status(404).json({ message: "User not found" });
    res.json({
      profile: {
        id: user.id,
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
        bio: user.bio ?? null,
        profileMarkdown: user.profileMarkdown ?? "",
        relationshipMarkdown: user.relationshipMarkdown ?? "",
        skillMarkdown: user.skillMarkdown ?? "",
      },
    });
  });

  app.get("/api/profiles", requireRole("admin"), async (req: Request, res: Response) => {
    const q = typeof req.query.q === "string" ? req.query.q.trim().toLowerCase() : "";
    const db = getDb();
    if (!db) return res.status(503).json({ message: "Database is not configured" });
    const rows = await db.select().from(users).orderBy(asc(users.firstName), asc(users.lastName));
    const people = rows
      .filter((u) => {
        if (!q) return true;
        return (
          `${u.firstName} ${u.lastName}`.toLowerCase().includes(q) ||
          u.email.toLowerCase().includes(q)
        );
      })
      .map((u) => ({
        id: u.id,
        firstName: u.firstName,
        lastName: u.lastName,
        email: u.email,
        bio: u.bio ?? null,
      }));
    await recordRead(req.userId, "profile_list_read");
    res.json({ profiles: people });
  });

  app.post("/api/workspace/chat", async (req: Request, res: Response) => {
    if (!req.userId) return res.status(401).json({ message: "Sign in required" });
    const parsed = workspaceChatBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: parsed.error.flatten() });
    }
    const out = await sendWorkspaceMessage({
      userId: req.userId,
      sessionId: parsed.data.sessionId,
      content: parsed.data.content,
    });
    res.json(out);
  });

  app.post("/api/tasks/extract", async (req: Request, res: Response) => {
    if (!req.userId) return res.status(401).json({ message: "Sign in required" });
    const parsed = taskExtractSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: parsed.error.flatten() });
    }
    res.json({ draft: draftFromDocument(parsed.data.rawSourceDoc) });
  });

  app.get("/api/tasks", async (req: Request, res: Response) => {
    if (!req.userId) return res.status(401).json({ message: "Sign in required" });
    const db = getDb();
    if (!db) return res.status(503).json({ message: "Database is not configured" });
    const rows = await db
      .select()
      .from(networkTasks)
      .where(eq(networkTasks.ownerUserId, req.userId))
      .orderBy(asc(networkTasks.createdAt));
    res.json({
      tasks: rows.map((t) => ({
        id: t.id,
        title: t.title,
        description: t.description,
        status: t.status,
        organizationId: t.organizationId ?? null,
        ownerUserId: t.ownerUserId,
        assigneeUserId: t.assigneeUserId ?? null,
        sourceSessionId: t.sourceSessionId ?? null,
        rawSourceDoc: t.rawSourceDoc ?? null,
        extractedBy: t.extractedBy ?? null,
        deliveryChannels: t.deliveryChannels ?? [],
        externalRefs: t.externalRefs ?? [],
        history: visibleTaskHistory(t.history),
        createdAt: t.createdAt.toISOString(),
        updatedAt: t.updatedAt.toISOString(),
      })),
    });
  });

  app.post("/api/tasks", async (req: Request, res: Response) => {
    if (!req.userId) return res.status(401).json({ message: "Sign in required" });
    const parsed = taskCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: parsed.error.flatten() });
    }
    const row = await createTaskFromDraft({
      ownerUserId: req.userId,
      title: parsed.data.title,
      description: parsed.data.description,
      rawSourceDoc: parsed.data.rawSourceDoc ?? null,
      sourceSessionId: parsed.data.sourceSessionId ?? null,
      organizationId: parsed.data.organizationId ?? null,
      deliveryChannels: parsed.data.deliveryChannels,
    });
    res.status(201).json({
      task: {
        id: row.id,
        title: row.title,
        description: row.description,
        status: row.status,
        organizationId: row.organizationId ?? null,
        ownerUserId: row.ownerUserId,
        assigneeUserId: row.assigneeUserId ?? null,
        sourceSessionId: row.sourceSessionId ?? null,
        rawSourceDoc: row.rawSourceDoc ?? null,
        extractedBy: row.extractedBy ?? null,
        deliveryChannels: row.deliveryChannels ?? [],
        externalRefs: row.externalRefs ?? [],
        history: visibleTaskHistory(row.history),
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      },
    });
  });

  app.put("/api/tasks/:id", async (req: Request, res: Response) => {
    if (!req.userId) return res.status(401).json({ message: "Sign in required" });
    const parsed = taskUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: parsed.error.flatten() });
    }
    const db = getDb();
    if (!db) return res.status(503).json({ message: "Database is not configured" });

    const existingRows = await db
      .select()
      .from(networkTasks)
      .where(and(eq(networkTasks.id, req.params.id), eq(networkTasks.ownerUserId, req.userId)))
      .limit(1);
    const existing = existingRows[0];
    if (!existing) return res.status(404).json({ message: "Task not found" });

    if (parsed.data.organizationId) {
      await assertUserOrganizationMember(req.userId, parsed.data.organizationId);
    }

    const setPayload: {
      updatedAt: Date;
      title?: string;
      description?: string;
      status?: (typeof networkTasks.$inferSelect)["status"];
      organizationId?: string | null;
      deliveryChannels?: { kind: string; address: string; state?: string }[];
    } = { updatedAt: new Date() };
    if (parsed.data.title !== undefined) setPayload.title = parsed.data.title;
    if (parsed.data.description !== undefined) setPayload.description = parsed.data.description;
    if (parsed.data.status !== undefined) setPayload.status = parsed.data.status;
    if (parsed.data.organizationId !== undefined) setPayload.organizationId = parsed.data.organizationId;
    if (parsed.data.deliveryChannels !== undefined) setPayload.deliveryChannels = parsed.data.deliveryChannels;

    const ownTask = and(eq(networkTasks.id, req.params.id), eq(networkTasks.ownerUserId, req.userId));
    const [row] = await db.transaction(async (tx) => {
      await stopOfferIfOver(tx, req.params.id, setPayload);
      return tx.update(networkTasks).set(setPayload).where(ownTask).returning();
    });
    if (!row) return res.status(404).json({ message: "Task not found" });

    try {
      await sendTaskHandoffEmailIfNeeded({ task: row, previousStatus: existing.status });
      await sendConnectorHandoffsIfNeeded({ task: row, previousStatus: existing.status });
    } catch (e) {
      logFailure("task-handoff", e);
    }

    res.json({
      task: {
        id: row.id,
        title: row.title,
        description: row.description,
        status: row.status,
        organizationId: row.organizationId ?? null,
        ownerUserId: row.ownerUserId,
        assigneeUserId: row.assigneeUserId ?? null,
        sourceSessionId: row.sourceSessionId ?? null,
        rawSourceDoc: row.rawSourceDoc ?? null,
        extractedBy: row.extractedBy ?? null,
        deliveryChannels: row.deliveryChannels ?? [],
        externalRefs: row.externalRefs ?? [],
        history: visibleTaskHistory(row.history),
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      },
    });
  });

  app.get("/api/admin/summary", requireRole("admin"), async (req: Request, res: Response) => {
    const db = getDb();
    if (!db) return res.status(503).json({ message: "Database is not configured" });
    const [usersRows, taskRows, surveyRows, credsRows, ctxRows, eventRows] = await Promise.all([
      db.select().from(users).orderBy(asc(users.createdAt)),
      db.select().from(networkTasks).orderBy(asc(networkTasks.createdAt)),
      db.select().from(postTaskSurveys).orderBy(asc(postTaskSurveys.createdAt)),
      db.select().from(channelCredentials).orderBy(asc(channelCredentials.createdAt)),
      db.select().from(userContextEntries).orderBy(asc(userContextEntries.createdAt)),
      listRecentAdminEvents(),
    ]);
    await recordRead(req.userId, "member_summary_read");
    const credsSafe = credsRows.map((c) => ({
      id: c.id,
      userId: c.userId,
      provider: c.provider,
      accountLabel: c.accountLabel,
      status: c.status,
      credentialRefPreview: maskCredentialRef(c.credentialRef),
      createdAt: c.createdAt.toISOString(),
      updatedAt: c.updatedAt.toISOString(),
    }));
    res.json({
      accounts: usersRows.map((u) => ({
        id: u.id,
        email: u.email,
        firstName: u.firstName,
        lastName: u.lastName,
        role: u.role,
        bio: u.bio ?? null,
        profileMarkdown: u.profileMarkdown ?? null,
        relationshipMarkdown: u.relationshipMarkdown ?? null,
        skillMarkdown: u.skillMarkdown ?? null,
        phoneNumber: u.phoneNumber ?? null,
        integrations: credsRows
          .filter((c) => c.userId === u.id)
          .map((c) => ({
            id: c.id,
            provider: c.provider,
            accountLabel: c.accountLabel,
            status: c.status,
            credentialRefPreview: maskCredentialRef(c.credentialRef),
            updatedAt: c.updatedAt.toISOString(),
          })),
      })),
      tasks: taskRows.map((t) => ({
        id: t.id,
        title: t.title,
        status: t.status,
        ownerUserId: t.ownerUserId,
        assigneeUserId: t.assigneeUserId ?? null,
        createdAt: t.createdAt.toISOString(),
        updatedAt: t.updatedAt.toISOString(),
      })),
      surveys: surveyRows,
      channelCredentials: credsSafe,
      contextEntries: ctxRows,
      adminEvents: eventRows,
    });
  });

  app.post("/api/admin/members/:userId/notify-test", requireRole("admin"), safe(async (req, res) => {
    if (!req.userId) return res.status(401).json({ message: "Sign in required" });
    const parsed = adminMemberNotifySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: parsed.error.flatten() });
    }
    const targetId = req.params.userId;
    if (parsed.data.channel === "email") {
      const out = await adminSendTestEmail({
        targetUserId: targetId,
        actorUserId: req.userId,
        subject: parsed.data.subject,
        body: parsed.data.body,
      });
      if (!out.ok) {
        return res.status(out.status ?? 502).json({ message: out.reason });
      }
      return res.json({ ok: true as const, channel: "email", detail: out.detail });
    }
    if (parsed.data.channel === "telegram" || parsed.data.channel === "slack") {
      const out = await sendAdminTest({
        targetUserId: targetId,
        actorUserId: req.userId,
        provider: parsed.data.channel,
        body: parsed.data.body,
      });
      if (!out.ok) {
        return res.status(out.status ?? 502).json({ message: out.reason });
      }
      return res.json({ ok: true as const, channel: parsed.data.channel, detail: out.detail });
    }
    const out = await adminSendTestWorkspaceMessage({
      targetUserId: targetId,
      actorUserId: req.userId,
      body: parsed.data.body,
    });
    if (!out.ok) {
      return res.status(out.status ?? 502).json({ message: out.reason });
    }
    return res.json({ ok: true as const, channel: "workspace_message", detail: out.detail });
  }));

  app.patch("/api/admin/members/:userId/contact", requireRole("admin"), safe(async (req, res) => {
    const parsed = adminMemberContactPatchSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: parsed.error.flatten() });
    }
    if (parsed.data.phoneNumber === undefined) {
      return res.status(400).json({ message: "phoneNumber is required (use null to clear)" });
    }
    const db = getDb();
    if (!db) return res.status(503).json({ message: "Database is not configured" });
    const { phoneNumber } = parsed.data;
    const row = await recordChange(
      {
        actorUserId: req.userId,
        eventType: "member_phone_change",
        targetType: "user",
        targetId: req.params.userId,
        payload: { cleared: phoneNumber === null },
      },
      async () => {
        const rows = await db
          .update(users)
          .set({ phoneNumber, updatedAt: new Date() })
          .where(eq(users.id, req.params.userId))
          .returning({ id: users.id, phoneNumber: users.phoneNumber });
        return rows[0];
      },
    );
    if (!row) return res.status(404).json({ message: "User not found" });
    res.json({ user: row });
  }));

  app.get("/api/ui-experiments", async (_req: Request, res: Response) => {
    const experiments = await listUiExperiments();
    res.json({ experiments });
  });

  app.put("/api/ui-experiments/:key", requireRole("admin"), safe(async (req, res) => {
    const key = decodeURIComponent(req.params.key);
    const parsed = patchBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: parsed.error.flatten() });
    }
    const updated = await recordChange(
      {
        actorUserId: req.userId,
        eventType: "experiment_change",
        targetType: "experiment",
        targetId: key,
        payload: parsed.data,
      },
      () => updateUiExperiment(key, parsed.data),
    );
    if (!updated) {
      return res.status(404).json({ message: "Unknown experiment key" });
    }
    res.json({ experiment: updated });
  }));

  registerRoleRoutes(app);
  registerConnectorRoutes(app);
  registerNetworkRoutes(app);
  registerAgentOfferRoutes(app);
  registerMatchmakingRoutes(app);
  registerFellowshipPilotRoutes(app);
  registerSlackWebhook(app);
  registerResendInboundWebhook(app);
  registerAgentMailInboundWebhook(app);
}
