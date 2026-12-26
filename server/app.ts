import cookieParser from "cookie-parser";
import express, { type Express } from "express";
import { sessionMiddleware } from "./auth-middleware";
import { interviewConfig } from "./email/interview-message";
import { answerError, catchFailures } from "./errors";
import { warnAboutModelBackups } from "./model-reply";
import { getAnthropicModel } from "./onboarding-chat";
import { registerRoutes } from "./routes";

declare module "http" {
  interface IncomingMessage {
    rawBody: unknown;
  }
}

export function log(message: string, source = "express") {
  const formattedTime = new Date().toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });

  console.log(`${formattedTime} [${source}] ${message}`);
}

/**
 * Express app with API routes (and error handler). No static files or Vite —
 * used by the standalone server and by Vercel serverless.
 */
export async function createApp(): Promise<Express> {
  interviewConfig({ warnIfDisabled: true });
  warnAboutModelBackups(getAnthropicModel());
  const app = express();
  catchFailures(app);

  // Vercel rewrites `/api/*` → `/api/index`; restore the browser URL for Express routing.
  app.use((req, _res, next) => {
    if (process.env.VERCEL !== "1") {
      next();
      return;
    }
    const forwarded = req.headers["x-vercel-forwarded-url"];
    if (typeof forwarded === "string" && forwarded.length > 0) {
      try {
        const u = new URL(forwarded);
        if (u.pathname.startsWith("/api/")) req.url = `${u.pathname}${u.search}`;
      } catch {
        /* ignore */
      }
      next();
      return;
    }
    const invokePath = req.headers["x-invoke-path"];
    if (typeof invokePath === "string" && invokePath.startsWith("/api/")) {
      req.url = invokePath + (req.url.includes("?") ? req.url.slice(req.url.indexOf("?")) : "");
    }
    next();
  });

  app.use(
    express.json({
      limit: "8mb",
      verify: (req, _res, buf) => {
        req.rawBody = buf;
      },
    }),
  );

  app.use(express.urlencoded({ extended: false, limit: "8mb" }));

  app.use(cookieParser());
  app.use(sessionMiddleware);

  app.use((req, res, next) => {
    const start = Date.now();
    const path = req.path;
    let capturedJsonResponse: Record<string, unknown> | undefined;

    const originalResJson = res.json;
    res.json = function (bodyJson, ...args) {
      capturedJsonResponse = bodyJson as Record<string, unknown>;
      return originalResJson.apply(res, [bodyJson, ...args]);
    };

    res.on("finish", () => {
      const duration = Date.now() - start;
      if (path.startsWith("/api")) {
        // These links are private to the person they were sent to.
        const shown = path.replace(/^(\/api\/(?:invites|matchmaking\/offer)\/)[^/]+/i, "$1…");
        let logLine = `${req.method} ${shown} ${res.statusCode} in ${duration}ms`;
        // Most responses can contain personal information, so only the rest are logged in full.
        if (
          capturedJsonResponse &&
          !/^\/api\/(onboarding|invites|webhooks|auth|profiles?|users|dashboard|workspace|tasks|matchmaking|connectors|graph|org|admin|fellowship|agents)(?:\/|$)/i.test(path)
        ) {
          logLine += ` :: ${JSON.stringify(capturedJsonResponse)}`;
        }
        log(logLine);
      }
    });

    next();
  });

  await registerRoutes(app);

  app.use(answerError);

  return app;
}
