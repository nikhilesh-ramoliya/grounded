import type { RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import { HttpError } from "../errors";

function limiter(windowMs: number, limit: number): RequestHandler {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, _res, next) => {
      next(new HttpError(429, "rate_limited", "Too many requests. Wait a moment and try again."));
    },
  });
}

export function generalRateLimit(): RequestHandler {
  return limiter(60 * 1000, 300);
}

export function credentialRateLimit(): RequestHandler {
  return limiter(10 * 60 * 1000, 20);
}
