import type { RequestHandler } from "express";
import multer, { MulterError } from "multer";
import { config } from "../config";
import { badRequest } from "../errors";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.MAX_UPLOAD_MB * 1024 * 1024, files: 1, fields: 10, fieldSize: 1024 },
  // Browsers send file names as UTF-8; the parser's default would read them as Latin-1.
  defParamCharset: "utf8",
});

export const receiveFile: RequestHandler = (req, res, next) => {
  upload.single("file")(req, res, (err: unknown) => {
    // Any other parser error is a malformed body, the client's mistake, so 400 rather than 500.
    next(err === undefined || err instanceof MulterError ? err : badRequest("The upload could not be read."));
  });
};
