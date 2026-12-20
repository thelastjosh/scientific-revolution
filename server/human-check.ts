/**
 * Server side of the human check (see shared/human-check.ts).
 *
 * A solved check sets a short-lived signed cookie, so a person solves it once
 * per visit. Signed-in members skip it. Set HUMAN_CHECK=off to turn the check
 * off without a deploy of new code (for example if it ever gets in someone's way).
 */
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "crypto";
import type { Express, NextFunction, Request, Response } from "express";
import { SignJWT, jwtVerify } from "jose";
import {
  HUMAN_CHECK_ALGORITHM,
  HUMAN_CHECK_MAX_NUMBER,
  HUMAN_CHECK_REQUIRED_CODE,
  type HumanCheckChallenge,
  type HumanCheckSolution,
} from "@shared/human-check";

const COOKIE = "sr_hc";
const CHALLENGE_TTL_SECONDS = 10 * 60;
const PASS_TTL_SECONDS = 12 * 60 * 60;

/** POST routes that run a model, parse files or create accounts. */
export const HUMAN_CHECKED_PATHS = [
  "/api/onboarding/chat",
  "/api/onboarding/profile-from-link",
  "/api/onboarding/cv/extract",
  "/api/auth/register",
];

let cachedKey: Buffer | null = null;

/** Derived from SESSION_SECRET, so there's no new secret to configure. */
function checkKey(): Buffer {
  if (cachedKey) return cachedKey;
  const raw = process.env.SESSION_SECRET?.trim();
  const base =
    raw && raw.length >= 16 ? raw : "dev-insecure-session-secret-min-32-chars!";
  cachedKey = createHmac("sha256", base).update("sourceful-human-check-v1").digest();
  return cachedKey;
}

function sha256Hex(s: string): string {
  return createHash("sha256").update(s).digest("hex");
}

function sign(challenge: string): string {
  return createHmac("sha256", checkKey()).update(challenge).digest("hex");
}

function safeEqualHex(a: string, b: string): boolean {
  const ab = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export function humanCheckEnabled(): boolean {
  return process.env.HUMAN_CHECK?.trim().toLowerCase() !== "off";
}

export function createHumanCheckChallenge(): HumanCheckChallenge {
  const expires = Math.floor(Date.now() / 1000) + CHALLENGE_TTL_SECONDS;
  const salt = `${randomBytes(12).toString("hex")}?expires=${expires}`;
  const number = randomInt(0, HUMAN_CHECK_MAX_NUMBER + 1);
  const challenge = sha256Hex(salt + number);
  return {
    algorithm: HUMAN_CHECK_ALGORITHM,
    challenge,
    salt,
    maxnumber: HUMAN_CHECK_MAX_NUMBER,
    signature: sign(challenge),
  };
}

/** Challenges already used on this instance, so one solution can't be replayed in bulk. */
const used = new Map<string, number>();

function rememberUsed(challenge: string, expires: number): boolean {
  const now = Math.floor(Date.now() / 1000);
  if (used.size > 5000) {
    used.forEach((exp, k) => { if (exp < now) used.delete(k); });
  }
  if (used.has(challenge)) return false;
  used.set(challenge, expires);
  return true;
}

/** Checks a base64 payload from solveHumanCheck. */
export function verifyHumanCheckPayload(payload: unknown): boolean {
  if (typeof payload !== "string" || payload.length > 2000) return false;
  let s: Partial<HumanCheckSolution>;
  try {
    s = JSON.parse(Buffer.from(payload, "base64").toString("utf8")) as Partial<HumanCheckSolution>;
  } catch {
    return false;
  }
  if (
    s.algorithm !== HUMAN_CHECK_ALGORITHM ||
    typeof s.challenge !== "string" ||
    typeof s.salt !== "string" ||
    typeof s.signature !== "string" ||
    typeof s.number !== "number" ||
    !Number.isInteger(s.number) ||
    s.number < 0 ||
    s.number > HUMAN_CHECK_MAX_NUMBER
  ) {
    return false;
  }
  const m = /[?&]expires=(\d+)/.exec(s.salt);
  const expires = m ? Number(m[1]) : 0;
  if (!expires || expires < Math.floor(Date.now() / 1000)) return false;
  if (!safeEqualHex(sha256Hex(s.salt + s.number), s.challenge)) return false;
  if (!safeEqualHex(sign(s.challenge), s.signature)) return false;
  return rememberUsed(s.challenge, expires);
}

async function issuePass(res: Response): Promise<void> {
  const token = await new SignJWT({ hc: 1 })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${PASS_TTL_SECONDS}s`)
    .sign(checkKey());
  res.cookie(COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: PASS_TTL_SECONDS * 1000,
  });
}

async function hasPass(req: Request): Promise<boolean> {
  const raw = req.cookies?.[COOKIE];
  if (typeof raw !== "string" || !raw) return false;
  try {
    await jwtVerify(raw, checkKey());
    return true;
  } catch {
    return false;
  }
}

export const HUMAN_CHECK_REQUIRED_MESSAGE =
  "Just a moment: we check that a person is here before the interview starts. Please reload the page. If you're an AI agent helping someone, you're welcome too: please use sourceful.org/agents.";

export function registerHumanCheckRoutes(app: Express): void {
  app.get("/api/human-check/challenge", (_req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    res.json({ enabled: humanCheckEnabled(), ...createHumanCheckChallenge() });
  });

  app.post("/api/human-check", async (req: Request, res: Response) => {
    const payload = (req.body as { payload?: unknown } | undefined)?.payload;
    if (!verifyHumanCheckPayload(payload)) {
      return res.status(400).json({
        ok: false,
        message: "That check didn't go through. Please try again.",
      });
    }
    await issuePass(res);
    res.json({ ok: true });
  });

  app.use(HUMAN_CHECKED_PATHS, (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== "POST" || !humanCheckEnabled() || req.userId) return next();
    hasPass(req)
      .then((ok) => {
        if (ok) return next();
        res.status(403).json({
          code: HUMAN_CHECK_REQUIRED_CODE,
          message: HUMAN_CHECK_REQUIRED_MESSAGE,
          agents: "https://sourceful.org/agents",
        });
      })
      .catch(next);
  });
}
