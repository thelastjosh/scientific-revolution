import type { Express, NextFunction, Request, Response } from "express";
import { z } from "zod";
import {
  clearSessionCookie,
  hashPassword,
  setSessionCookie,
  signSessionToken,
  verifyPassword,
} from "./auth";
import { isDisabledAccount, isReservedEmail, requireRole } from "./admin-access";
import { recordRead } from "./admin-events";
import { createUserEdge, listEdgesForUser } from "./graph-service";
import { storage } from "./storage";
import { applyInviteContextToUser, hasUsedInvite } from "./invite-application-service";
import { normalizeInviteToken } from "./onboarding-invite-service";
import { countSignInTry, pausedMessage } from "./sign-in-tries";

const nameField = z
  .string()
  .trim()
  .min(1, "Required")
  .max(50, "Too long")
  .refine((s) => !/^\d+$/.test(s), "Invalid name");

const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(128),
  firstName: nameField,
  lastName: nameField,
  inviteToken: z.string().max(128).nullable().optional(),
  toldWhoReads: z.boolean().optional(),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  inviteToken: z.string().max(128).nullable().optional(),
  toldWhoReads: z.boolean().optional(),
});

/** One answer for every sign-in that doesn't work, whether or not we know the address. */
const CANNOT_SIGN_IN =
  "That email and password don't go together. Check both for typing mistakes, then try again. If you don't have an account yet, you can create one.";

/** Stands in when there is no stored password to check. Keep it in step with `hashPassword`. */
export const NOBODYS_HASH = "$2b$11$NobodysPasswordHashAtAOaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

/** What `hashPassword` makes. Anything else in its place opens nothing. */
const REAL_HASH = /^\$2[aby]\$\d\d\$[./A-Za-z0-9]{53}$/;

const edgeSchema = z.object({
  targetUserId: z.string().min(1),
  kind: z.string().max(32).optional().default("peer"),
  label: z.string().max(256).optional().nullable(),
});

function publicUser(u: Awaited<ReturnType<typeof storage.getUser>>) {
  if (!u) return null;
  const { passwordHash: _, ...pub } = u;
  return pub;
}

/** An invite that can't be applied never costs someone their account. They can use it again later. Returns what to tell them, if anything. */
async function applyInvite(
  user: { id: string; email: string },
  came: { inviteToken?: string | null; toldWhoReads?: boolean },
  onboardingStep: "authenticated_register" | "authenticated_login",
): Promise<string | undefined> {
  const inviteToken = normalizeInviteToken(came.inviteToken);
  if (!inviteToken) return;
  try {
    const { message } = await applyInviteContextToUser({
      inviteToken,
      userId: user.id,
      userEmail: user.email,
      onboardingStep,
      toldWhoReads: came.toldWhoReads,
    });
    return message;
  } catch (e) {
    // Only the code: a database error can quote the person's row.
    const { code } = e as { code?: string };
    console.error(`[auth] ${onboardingStep}: the invite wasn't applied`, code ?? "no code");
  }
}

export function registerAuthRoutes(app: Express): void {
  app.post(
    "/api/auth/register",
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = registerSchema.safeParse(req.body);
        if (!parsed.success) {
          return res.status(400).json({ message: parsed.error.flatten() });
        }
        const { email, password, firstName, lastName } = parsed.data;
        const emailNorm = email.trim().toLowerCase();
        const existingEmail = await storage.getUserByEmail(emailNorm);
        // Same answer either way, so it doesn't say which addresses are reserved.
        if (existingEmail || isReservedEmail(emailNorm)) {
          return res.status(409).json({
            message:
              "We can't create a new account with that email. If you already have one, sign in instead, or use a different email.",
          });
        }
        const passwordHash = await hashPassword(password);
        const user = await storage.createUser({
          email: emailNorm,
          passwordHash,
          firstName,
          lastName,
        });
        const token = await signSessionToken(user.id);
        setSessionCookie(res, token);
        const inviteNotice = await applyInvite(user, parsed.data, "authenticated_register");
        res.status(201).json({ user: publicUser(user), inviteNotice });
      } catch (e) {
        next(e);
      }
    },
  );

  app.post(
    "/api/auth/login",
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = loginSchema.safeParse(req.body);
        if (!parsed.success) {
          return res.status(400).json({ message: parsed.error.flatten() });
        }
        const { email, password } = parsed.data;
        const emailNorm = email.trim().toLowerCase();
        const tried = await countSignInTry(req, emailNorm);
        if (tried.wait) {
          res.setHeader("Retry-After", String(tried.wait));
          return res.status(429).json({ message: pausedMessage(tried.wait) });
        }
        const user = await storage.getUserByEmail(emailNorm);
        const account =
          user && !isDisabledAccount(user.email) && REAL_HASH.test(user.passwordHash) ? user : null;
        const matches = await verifyPassword(password, account?.passwordHash ?? NOBODYS_HASH);
        if (!account || !matches) {
          return res.status(401).json({ message: CANNOT_SIGN_IN });
        }
        await tried.worked();
        const token = await signSessionToken(account.id);
        setSessionCookie(res, token);
        const inviteNotice = await applyInvite(account, parsed.data, "authenticated_login");
        res.json({ user: publicUser(account), inviteNotice });
      } catch (e) {
        next(e);
      }
    },
  );

  app.post("/api/auth/logout", (_req: Request, res: Response) => {
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  app.get("/api/auth/me", (req: Request, res: Response) => {
    if (!req.user) {
      return res.status(401).json({ message: "Not signed in" });
    }
    res.json({ user: req.user });
  });

  /** Only ever about the person asking, so it can't be used to find out who else came in. */
  app.get("/api/invites/:token/used", async (req: Request, res: Response) => {
    if (!req.userId) return res.status(401).json({ message: "Sign in required" });
    const token = normalizeInviteToken(req.params.token as string);
    res.json({ used: token ? await hasUsedInvite(token, req.userId) : false });
  });

  app.get("/api/users", requireRole("admin"), async (req: Request, res: Response) => {
    const usersList = await storage.listUsersPublic();
    await recordRead(req.userId, "user_list_read");
    res.json({ users: usersList });
  });

  app.post("/api/graph/edges", async (req: Request, res: Response) => {
    if (!req.userId) {
      return res.status(401).json({ message: "Sign in required" });
    }
    const parsed = edgeSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: parsed.error.flatten() });
    }
    const { targetUserId, kind, label } = parsed.data;
    const target = await storage.getUser(targetUserId);
    if (!target) {
      return res.status(404).json({ message: "User not found" });
    }
    const { id } = await createUserEdge(
      req.userId,
      targetUserId,
      kind,
      label ?? null,
    );
    res.status(201).json({ id });
  });

  app.get("/api/graph/edges", async (req: Request, res: Response) => {
    if (!req.userId) {
      return res.status(401).json({ message: "Sign in required" });
    }
    const edges = await listEdgesForUser(req.userId);
    res.json({ edges });
  });
}
