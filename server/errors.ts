/** One failed request gets an answer, and everyone else's carry on. */
import { APIError } from "@anthropic-ai/sdk";
import type { Express, NextFunction, Request, Response } from "express";

const SORRY = "Something went wrong on our side. Please try again in a moment.";

/** Trouble on our side, with a message written for the person asking. Never put another error's text in it. */
export class ForThePerson extends Error {
  readonly name = "ForThePerson";
  readonly status = 503;
}

type Listener = (...args: unknown[]) => unknown;

function withCatch(fn: Listener): Listener {
  // Routers and mounted apps bring their own handling, and Express needs to recognize them.
  if ("handle" in fn) return fn;
  const run = async (args: unknown[]) => {
    const next = args[args.length - 1] as NextFunction;
    try {
      await fn(...args);
    } catch (e) {
      // Express reads an empty error, or the word "route", as "carry on".
      next(e && typeof e === "object" ? e : new Error("Failed without an error"));
    }
  };
  // Express tells error handlers apart by their four arguments.
  return fn.length === 4
    ? (err, req, res, next) => run([err, req, res, next])
    : (req, res, next) => run([req, res, next]);
}

function covered(arg: unknown): unknown {
  if (Array.isArray(arg)) return arg.map(covered);
  return typeof arg === "function" ? withCatch(arg as Listener) : arg;
}

/**
 * Express 4 doesn't notice when an async handler fails: the request hangs and Node may stop.
 * Call this before registering anything, and those failures reach `answerError` too.
 * It covers handlers registered on `app` itself, not on a separate `express.Router()`.
 */
export function catchFailures(app: Express): void {
  const methods = ["use", "all", "get", "head", "post", "put", "patch", "delete", "options"] as const;
  for (const method of methods) {
    const register = app[method] as Listener;
    Object.assign(app, { [method]: (...args: unknown[]) => register.apply(app, args.map(covered)) });
  }
}

type Failure = {
  name?: unknown;
  message?: unknown;
  stack?: unknown;
  code?: unknown;
  status?: unknown;
  statusCode?: unknown;
  cause?: { code?: unknown } | null;
};

function statusOf(err: Failure): number {
  // The model provider's status is about our request to them, not the caller's to us.
  if (err instanceof APIError) return 500;
  const status = typeof err.status === "number" ? err.status : err.statusCode;
  return Number.isInteger(status) && Number(status) >= 400 && Number(status) < 600 ? Number(status) : 500;
}

/**
 * What failed and where, never the message or the error itself: a database error's text,
 * detail and parameters can hold an address or a whole profile, and so can a body we couldn't read.
 */
function describe(err: Failure, status: number): string {
  const words = [err.name, err.code ?? err.cause?.code].filter(
    (v) => typeof v === "string" && /^\w{1,40}$/.test(v),
  );
  const what = words.join(" ") || "unknown error";
  if (status < 500 || typeof err.stack !== "string") return what;
  const message = String(err.message ?? "");
  const frames = err.stack
    .slice(err.stack.indexOf(message) + message.length)
    .split("\n")
    .filter((line) => /^ {4}at .*:\d+:\d+\)?$/.test(line));
  return [what, ...frames].join("\n");
}

/** For a failure that doesn't stop the request: the same careful line in the log, and nothing to the person. */
export function logFailure(place: string, thrown: unknown): void {
  console.error(`[${place}] ${describe(thrown && typeof thrown === "object" ? thrown : {}, 500)}`);
}

/** The route's own pattern, or the start of the address: the rest can hold a private link. */
function placeOf(req: Request): string {
  return String(req.route?.path ?? /^\/(api|internal)\/[\w-]+/.exec(req.path)?.[0] ?? "/");
}

/** The last error handler. Register it after every route. */
export function answerError(thrown: unknown, req: Request, res: Response, _next: NextFunction): void {
  const err: Failure = thrown && typeof thrown === "object" ? thrown : {};
  const status = statusOf(err);
  console.error(`[express] ${req.method} ${placeOf(req)} ${status} ${describe(err, status)}`);

  if (res.headersSent) {
    // Too late for a new answer. Cut off a half-sent one, so nobody waits for the rest.
    if (!res.writableEnded) res.destroy();
    return;
  }
  if (/^\/(api|internal)\/webhooks\//i.test(req.path)) {
    res.status(status).json({ message: "Webhook request failed" });
    return;
  }
  // Below 500, the message was written for the person asking. Above, only when it says so.
  const forThem = (status < 500 || err instanceof ForThePerson) && typeof err.message === "string" && err.message;
  res.status(status).json({ message: forThem || SORRY });
}
