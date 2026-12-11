import { CSRF_HEADER, CSRF_HEADER_VALUE } from "@grounded/shared";
import type { RequestHandler } from "express";
import { HttpError } from "../errors";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

// A cross-site page cannot add a custom header without a CORS preflight, which this API never answers.
export const requireCsrfHeader: RequestHandler = (req, _res, next) => {
  if (SAFE_METHODS.has(req.method) || req.get(CSRF_HEADER) === CSRF_HEADER_VALUE) {
    next();
    return;
  }
  next(new HttpError(403, "csrf", "This request is missing the required CSRF header."));
};
