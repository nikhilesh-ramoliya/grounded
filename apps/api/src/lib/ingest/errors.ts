import { AiError } from "../../ai/provider";

// The message is stored in document_versions.error as-is, so it must never hold document or provider text.
export class IngestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IngestError";
  }
}

export type UploadRejectionCode = "unsupported_file" | "unreadable_file" | "too_many_pages";

export class UploadRejected extends Error {
  constructor(
    readonly code: UploadRejectionCode,
    message: string,
  ) {
    super(message);
    this.name = "UploadRejected";
  }
}

export const NO_READABLE_TEXT = "No readable text was found in this file.";

interface IngestFailure {
  message: string;
  isRetryable: boolean;
}

export function describeFailure(err: unknown): IngestFailure {
  if (err instanceof IngestError) return { message: err.message, isRetryable: false };
  if (err instanceof AiError) {
    switch (err.kind) {
      case "rate_limited":
        return err.isDaily
          ? { message: "The AI provider's daily limit has been reached. Try again tomorrow.", isRetryable: false }
          : { message: "The AI provider is rate-limited. Try again later.", isRetryable: true };
      case "unavailable":
        return { message: "The AI provider is unavailable. Try again later.", isRetryable: true };
      case "blocked":
        return { message: "The AI provider declined to process this document.", isRetryable: false };
      case "bad_output":
        return { message: "The AI provider returned an unusable reply. Try again.", isRetryable: true };
    }
  }
  return { message: "Processing failed unexpectedly. Try again.", isRetryable: true };
}
