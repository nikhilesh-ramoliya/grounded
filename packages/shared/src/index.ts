import { z } from "zod";

/** Required on every state-changing request. */
export const CSRF_HEADER = "x-grounded-csrf";
export const CSRF_HEADER_VALUE = "1";

export const LIMITS = {
  passwordMin: 8,
  passwordMax: 200,
  questionMax: 2000,
  titleMax: 200,
  scopeDocumentsMax: 50,
} as const;

export const ACCEPTED_UPLOADS = {
  extensions: [".pdf", ".txt", ".md"],
  mimeTypes: ["application/pdf", "text/plain", "text/markdown"],
} as const;

export type ErrorCode =
  | "bad_request"
  | "unauthenticated"
  | "not_found"
  | "conflict"
  | "email_taken"
  | "invalid_credentials"
  | "csrf"
  /** The upload may be a new version of an existing document; nothing was stored and the client must choose. */
  | "possible_version"
  | "duplicate_version"
  | "file_too_large"
  | "too_many_pages"
  | "unsupported_file"
  | "unreadable_file"
  | "quota_exceeded"
  | "rate_limited"
  /** The AI provider failed; never show this as "not found". */
  | "ai_unavailable"
  | "internal";

export interface ApiErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    /** Present for `possible_version`: the document the upload may replace. */
    document?: { id: string; title: string };
  };
}

export const credentialsSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  password: z.string().min(LIMITS.passwordMin).max(LIMITS.passwordMax),
});
export type Credentials = z.infer<typeof credentialsSchema>;

export interface User {
  id: string;
  email: string;
}
export interface AuthResponse {
  user: User;
}

export type VersionStatus = "queued" | "processing" | "ready" | "failed";

/** vision_unverified is a model transcription of a scanned page that nothing could check. */
export type PageSource = "text_layer" | "vision" | "vision_unverified" | "plain";

export type DocumentWarningCode =
  | "instruction_like_text"
  | "unreadable_pages"
  | "scanned_pages"
  | "degraded_tables";

export interface DocumentWarning {
  code: DocumentWarningCode;
  message: string;
  pages?: number[];
}

export interface VersionInfo {
  id: string;
  versionNo: number;
  filename: string;
  mime: string;
  sizeBytes: number;
  status: VersionStatus;
  isCurrent: boolean;
  pageCount: number;
  pagesDone: number;
  /** Written by the server and safe to show; never contains document text. */
  error: string | null;
  /** False once a superseded version's file, pages and passages have been purged. */
  hasContent: boolean;
  createdAt: string;
  readyAt: string | null;
}

export interface DocumentSummary {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  current: VersionInfo;
  versionCount: number;
  canRestorePrevious: boolean;
  summary: string | null;
  suggestedQuestions: string[];
  warnings: DocumentWarning[];
}

export interface DocumentDetail extends DocumentSummary {
  versions: VersionInfo[];
}

export interface DocumentListResponse {
  documents: DocumentSummary[];
}
export interface DocumentResponse {
  document: DocumentDetail;
}

/** Multipart fields besides `file`; without either, a name that matches an existing document is a 409 `possible_version`. */
export const uploadFieldsSchema = z.object({
  documentId: z.uuid().optional(),
  intent: z.enum(["new"]).optional(),
});
export type UploadFields = z.infer<typeof uploadFieldsSchema>;

export interface DeleteDocumentResponse {
  deleted: {
    versions: number;
    passages: number;
    answersRedacted: number;
  };
}

export interface PageResponse {
  documentId: string;
  versionNo: number;
  pageNo: number;
  pageCount: number;
  source: PageSource;
  /** Untrusted document text as markdown; never render it as HTML. */
  content: string;
}

export type MessageRole = "user" | "assistant";

/** ok: a user message. answered: every sentence is cited. not_found: no document supports an answer. error: the pipeline failed. redacted: it quoted a deleted document. */
export type MessageStatus = "ok" | "answered" | "not_found" | "error" | "redacted";

export interface Citation {
  /** Sentences refer to citations by this value, not by array position. */
  index: number;
  /** related is a closest passage shown with a not-found reply, not evidence for an answer. */
  kind: "support" | "related";
  documentId: string;
  documentTitle: string;
  versionNo: number;
  pageStart: number | null;
  pageEnd: number | null;
  headingPath: string;
  /** Copied by the server from the stored passage, never written by the model. */
  quote: string;
  pageSource: PageSource;
  /** The cited version is no longer the document's current version. */
  stale: boolean;
}

export interface AnswerSentence {
  text: string;
  /** Values of `Citation.index`; never empty for an answered message. */
  citations: number[];
}

export type MessageNote =
  | "sentences_withheld"
  | "sources_conflict";

export interface ChatMessage {
  id: string;
  role: MessageRole;
  status: MessageStatus;
  /** For an assistant message, render `sentences` when present; this is only their plain-text join. */
  content: string;
  sentences: AnswerSentence[];
  citations: Citation[];
  notes: MessageNote[];
  createdAt: string;
}

export interface ConversationSummary {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}
export interface ConversationDetail extends ConversationSummary {
  messages: ChatMessage[];
}
export interface ConversationListResponse {
  conversations: ConversationSummary[];
}
export interface ConversationResponse {
  conversation: ConversationDetail;
}

export const createConversationSchema = z.object({
  title: z.string().trim().min(1).max(LIMITS.titleMax).optional(),
});

export const askSchema = z.object({
  content: z.string().trim().min(1).max(LIMITS.questionMax),
  /** Omitted or empty means all of the user's documents. */
  documentIds: z.array(z.uuid()).max(LIMITS.scopeDocumentsMax).optional(),
});
export type AskBody = z.infer<typeof askSchema>;

/** Sent as server-sent `data:` lines; lines starting with `:` are heartbeats to ignore. */
export type ChatStreamEvent =
  | { type: "user_message"; message: ChatMessage }
  | { type: "status"; stage: "understanding" | "searching" | "reading" | "verifying"; detail?: string }
  | { type: "assistant_message"; message: ChatMessage }
  | { type: "error"; code: ErrorCode; message: string }
  | { type: "done" };

export interface HealthResponse {
  ok: boolean;
  aiProvider: "gemini" | "fake";
}

export interface UsageResponse {
  day: string;
  pages: { used: number; limit: number };
  questions: { used: number; limit: number };
}
