import type { ErrorRequestHandler, RequestHandler } from "express";
import { MulterError } from "multer";
import { ZodError } from "zod";
import { config } from "../config";
import { HttpError, badRequest, notFound } from "../errors";
import { errorKind, log } from "../logger";

export const notFoundHandler: RequestHandler = (_req, _res, next) => {
  next(notFound());
};

// Zod's issue messages describe the expected shape and never echo the submitted value.
function describeZodError(err: ZodError): string {
  const issue = err.issues[0];
  if (!issue) return "The request is not valid.";
  const field = issue.path.join(".");
  return field ? `${field}: ${issue.message}` : issue.message;
}

function describeMulterError(err: MulterError): HttpError {
  if (err.code === "LIMIT_FILE_SIZE") {
    return new HttpError(413, "file_too_large", `Files can be at most ${config.MAX_UPLOAD_MB} MB.`);
  }
  return badRequest("Upload exactly one file in the 'file' field.");
}

// Body-parser messages can quote the request body, so only the status is reused.
function describeBodyParserError(err: unknown): HttpError | undefined {
  const { expose, status } = err as { expose?: unknown; status?: unknown };
  if (expose !== true || typeof status !== "number" || status < 400 || status > 499) return undefined;
  return status === 413
    ? new HttpError(413, "bad_request", "The request body is too large.")
    : badRequest("The request body could not be read.");
}

function toHttpError(err: unknown): HttpError | undefined {
  if (err instanceof HttpError) return err;
  if (err instanceof MulterError) return describeMulterError(err);
  if (err instanceof ZodError) return badRequest(describeZodError(err));
  return describeBodyParserError(err);
}

export const errorHandler: ErrorRequestHandler = (err, req, res, next) => {
  // A started response (the chat stream) cannot take an error body; Express's default handler closes it.
  if (res.headersSent) {
    next(err);
    return;
  }
  const known = toHttpError(err);
  if (known) {
    res.status(known.status).json(known.toBody());
    return;
  }
  // By class only: an error message may carry document text or a provider payload.
  log.error("unhandled_error", { kind: errorKind(err), method: req.method, route: req.route?.path });
  res.status(500).json(new HttpError(500, "internal", "Something went wrong on our side.").toBody());
};
