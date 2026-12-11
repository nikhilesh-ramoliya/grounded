import {
  CSRF_HEADER,
  CSRF_HEADER_VALUE,
  type ApiErrorBody,
  type AuthResponse,
  type ConversationListResponse,
  type ConversationResponse,
  type Credentials,
  type DeleteDocumentResponse,
  type DocumentListResponse,
  type DocumentResponse,
  type ErrorCode,
  type PageResponse,
  type UploadFields,
  type UsageResponse,
} from "@grounded/shared";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
    readonly document?: ApiErrorBody["error"]["document"],
  ) {
    super(message);
    this.name = "ApiError";
  }
}

// Only ApiError messages are shown: the server writes them, and any other error text may not be safe.
export function describeError(error: unknown): string {
  return error instanceof ApiError ? error.message : "Something went wrong. Try again.";
}

const AUTH_PAGES = ["/login", "/signup"];

function isErrorBody(body: unknown): body is ApiErrorBody {
  if (typeof body !== "object" || body === null || !("error" in body)) return false;
  const { error } = body;
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string" &&
    "message" in error &&
    typeof error.message === "string"
  );
}

async function toApiError(response: Response): Promise<ApiError> {
  const body: unknown = await response.json().catch(() => null);
  if (isErrorBody(body)) {
    return new ApiError(response.status, body.error.code, body.error.message, body.error.document);
  }
  // Not the API's error shape, so the Next proxy answered for it: the API is down or restarting.
  return new ApiError(response.status, "internal", "The server is not responding. Try again in a moment.");
}

export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const method = init.method ?? "GET";
  const headers = new Headers(init.headers);
  if (method !== "GET") headers.set(CSRF_HEADER, CSRF_HEADER_VALUE);

  let response: Response;
  try {
    response = await fetch(path, { ...init, method, headers, credentials: "same-origin" });
  } catch (cause) {
    if (init.signal?.aborted) throw cause;
    throw new ApiError(0, "internal", "Could not reach the server. Check your connection and try again.");
  }
  if (response.ok) return response;

  const error = await toApiError(response);
  // A session can expire under any request; wherever it happens, the only way forward is to sign in.
  if (error.code === "unauthenticated" && !AUTH_PAGES.includes(window.location.pathname)) {
    window.location.replace("/login");
  }
  throw error;
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await apiFetch(path, init);
  return (await response.json()) as T;
}

function postJson<T>(path: string, body?: unknown): Promise<T> {
  if (body === undefined) return requestJson<T>(path, { method: "POST" });
  return requestJson<T>(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function sendEmpty(path: string, method: "POST" | "DELETE"): Promise<void> {
  await apiFetch(path, { method });
}

const buildDocumentPath = (documentId: string) => `/api/documents/${encodeURIComponent(documentId)}`;
const buildConversationPath = (conversationId: string) => `/api/conversations/${encodeURIComponent(conversationId)}`;

export const buildMessagesPath = (conversationId: string) => `${buildConversationPath(conversationId)}/messages`;

// The only link built from data, and it holds nothing but a server-issued id and a page number.
export function buildOriginalFileUrl(documentId: string, pageNo?: number): string {
  const anchor = pageNo === undefined ? "" : `#page=${pageNo}`;
  return `${buildDocumentPath(documentId)}/file${anchor}`;
}

export const api = {
  getMe: () => requestJson<AuthResponse>("/api/auth/me"),
  signup: (credentials: Credentials) => postJson<AuthResponse>("/api/auth/signup", credentials),
  login: (credentials: Credentials) => postJson<AuthResponse>("/api/auth/login", credentials),
  logout: () => sendEmpty("/api/auth/logout", "POST"),
  deleteAccount: () => sendEmpty("/api/auth/account", "DELETE"),

  getUsage: () => requestJson<UsageResponse>("/api/usage"),

  listDocuments: () => requestJson<DocumentListResponse>("/api/documents"),
  uploadDocument(file: File, fields: UploadFields): Promise<DocumentResponse> {
    const form = new FormData();
    form.set("file", file);
    if (fields.documentId) form.set("documentId", fields.documentId);
    if (fields.intent) form.set("intent", fields.intent);
    // No content-type header: the browser sets the multipart boundary itself.
    return requestJson<DocumentResponse>("/api/documents", { method: "POST", body: form });
  },
  deleteDocument: (documentId: string) =>
    requestJson<DeleteDocumentResponse>(buildDocumentPath(documentId), { method: "DELETE" }),
  retryDocument: (documentId: string) => postJson<DocumentResponse>(`${buildDocumentPath(documentId)}/retry`),
  restoreDocument: (documentId: string) => postJson<DocumentResponse>(`${buildDocumentPath(documentId)}/restore`),
  getPage: (documentId: string, pageNo: number, versionNo: number, signal: AbortSignal) =>
    requestJson<PageResponse>(`${buildDocumentPath(documentId)}/pages/${pageNo}?version=${versionNo}`, { signal }),

  listConversations: () => requestJson<ConversationListResponse>("/api/conversations"),
  createConversation: () => postJson<ConversationResponse>("/api/conversations", {}),
  getConversation: (conversationId: string) => requestJson<ConversationResponse>(buildConversationPath(conversationId)),
  deleteConversation: (conversationId: string) => sendEmpty(buildConversationPath(conversationId), "DELETE"),
};
