/** How many files and links one person may ask us to read. */
import type { NextFunction, Request, Response } from "express";
import { CV_BUSY, CV_TOO_MANY } from "@shared/cv-file";

/** Enough for a room full of people who share one connection. */
const MAX_READS = 40;
/** Two files are read at a time, so with more than this, others would wait too long for their turn. */
const MAX_OPEN = 4;
const WINDOW_MS = 10 * 60_000;

/** The address someone comes from. */
export function addressOf(req: Request): string | undefined {
  // Vercel sets this one itself. Anywhere else, anyone could.
  return process.env.VERCEL === "1" ? req.get("x-vercel-forwarded-for") : req.socket.remoteAddress;
}

/** The member, or the address someone comes from. */
function readerOf(req: Request): string | undefined {
  if (req.userId) return `member ${req.userId}`;
  const address = addressOf(req);
  return address && `address ${address}`;
}

/** Counted in memory, so each running copy of the server keeps its own count. */
export function limitReading(now = Date.now) {
  let since = now();
  const reads = new Map<string, number>();
  const open = new Map<string, number>();
  return (req: Request, res: Response, next: NextFunction): void => {
    if (req.method !== "POST") return next();
    if (now() - since >= WINDOW_MS) {
      since = now();
      reads.clear();
    }
    const reader = readerOf(req);
    if (!reader) return next();
    const count = (reads.get(reader) ?? 0) + 1;
    if (count > MAX_READS) return void res.status(429).json({ message: CV_TOO_MANY });
    const alsoOpen = open.get(reader) ?? 0;
    if (alsoOpen >= MAX_OPEN) return void res.status(429).json({ message: CV_BUSY });
    reads.set(reader, count);
    open.set(reader, alsoOpen + 1);
    // Not the "close" event: when someone hangs up, their file is still being read.
    const end = res.end;
    res.end = ((...args: Parameters<typeof end>) => {
      res.end = end;
      const left = open.get(reader)! - 1;
      if (left) open.set(reader, left);
      else open.delete(reader);
      return end.apply(res, args);
    }) as typeof end;
    next();
  };
}
