import type { ApiErrorBody, ErrorCode } from "@grounded/shared";

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
    readonly extra?: Pick<ApiErrorBody["error"], "document">,
  ) {
    super(message);
    this.name = "HttpError";
  }

  toBody(): ApiErrorBody {
    return { error: { code: this.code, message: this.message, ...this.extra } };
  }
}

export function notFound(what = "Not found"): HttpError {
  return new HttpError(404, "not_found", what);
}

export function badRequest(message: string): HttpError {
  return new HttpError(400, "bad_request", message);
}
