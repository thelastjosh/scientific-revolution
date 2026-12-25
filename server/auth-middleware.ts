import type { NextFunction, Request, Response } from "express";
import { readSessionCookie, verifySessionToken } from "./auth";
import { isDisabledAccount } from "./admin-access";
import { storage } from "./storage";

export async function sessionMiddleware(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const token = readSessionCookie(req);
    const userId = await verifySessionToken(token);
    req.userId = userId ?? undefined;
    if (userId) {
      const u = await storage.getUser(userId);
      if (u && isDisabledAccount(u.email)) {
        req.userId = undefined;
      } else if (u) {
        const { passwordHash: _, ...pub } = u;
        req.user = pub;
      }
    }
    next();
  } catch (e) {
    next(e);
  }
}

/** Express 4 doesn't notice when an async handler fails. This passes the failure on. */
export function safe(fn: (req: Request, res: Response) => Promise<unknown>) {
  return (req: Request, res: Response, next: NextFunction) => {
    fn(req, res).catch(next);
  };
}
