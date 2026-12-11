import type { User } from "@grounded/shared";
import type { Request, RequestHandler, Response } from "express";
import { config } from "../config";
import { HttpError } from "../errors";
import * as sessionService from "../services/session.service";

const SESSION_COOKIE = "grounded_session";
const SESSION_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

const COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: "lax",
  path: "/",
  secure: config.COOKIE_SECURE,
} as const;

function readCookie(header: string | undefined, name: string): string | undefined {
  for (const pair of header?.split(";") ?? []) {
    const eq = pair.indexOf("=");
    if (eq !== -1 && pair.slice(0, eq).trim() === name) return pair.slice(eq + 1).trim();
  }
  return undefined;
}

export function readSessionToken(req: Request): string | undefined {
  const token = readCookie(req.headers.cookie, SESSION_COOKIE);
  return token && SESSION_TOKEN_RE.test(token) ? token : undefined;
}

export function setSessionCookie(res: Response, token: string): void {
  res.cookie(SESSION_COOKIE, token, { ...COOKIE_OPTIONS, maxAge: config.SESSION_TTL_DAYS * DAY_MS });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(SESSION_COOKIE, COOKIE_OPTIONS);
}

export const requireUser: RequestHandler = async (req, res, next) => {
  const token = readSessionToken(req);
  const user = token ? await sessionService.findSessionUser(token) : null;
  if (!user) throw new HttpError(401, "unauthenticated", "Sign in to continue.");
  res.locals.user = user;
  next();
};

export function currentUser(res: Response): User {
  const user = res.locals.user as User | undefined;
  if (!user) throw new Error("currentUser called on a route that is not behind requireUser");
  return user;
}
