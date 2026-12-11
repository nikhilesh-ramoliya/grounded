import { createHash } from "node:crypto";
import path from "node:path";
import {
  LIMITS,
  type DeleteDocumentResponse,
  type DocumentDetail,
  type DocumentSummary,
  type DocumentWarning,
  type PageResponse,
  type PageSource,
  type UploadFields,
  type VersionInfo,
  type VersionStatus,
} from "@grounded/shared";
import { withUser, type Tx } from "../db/prisma";
import { HttpError, notFound } from "../errors";
import { UploadRejected, type UploadRejectionCode } from "../lib/ingest/errors";
import { inspectUpload } from "../lib/ingest/inspect";
import * as chunkRepository from "../repositories/chunk.repository";
import * as citationRepository from "../repositories/citation.repository";
import * as documentRepository from "../repositories/document.repository";
import * as fileRepository from "../repositories/file.repository";
import * as messageRepository from "../repositories/message.repository";
import * as pageRepository from "../repositories/page.repository";
import * as versionRepository from "../repositories/version.repository";
import * as usageService from "./usage.service";

interface ReceivedFile {
  originalName: string;
  bytes: Buffer;
}

interface OriginalFile {
  filename: string;
  mime: string;
  bytes: Buffer;
}

interface InspectedUpload {
  filename: string;
  bytes: Buffer;
  mime: string;
  pageCount: number;
  sha256: string;
}

const REJECTION_STATUS: Record<UploadRejectionCode, number> = {
  unsupported_file: 415,
  unreadable_file: 422,
  too_many_pages: 413,
};

const FILENAME_MAX = 255;
// Postgres rejects a NUL in text, and no control character belongs in a file name.
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;

function toVersionInfo(row: versionRepository.VersionRecord): VersionInfo {
  return {
    id: row.id,
    versionNo: row.versionNo,
    filename: row.filename,
    mime: row.mime,
    sizeBytes: row.sizeBytes,
    status: row.status as VersionStatus,
    isCurrent: row.isCurrent,
    pageCount: row.pageCount,
    pagesDone: row.pagesDone,
    error: row.error,
    hasContent: row.hasContent,
    createdAt: row.createdAt.toISOString(),
    readyAt: row.readyAt?.toISOString() ?? null,
  };
}

function isRestorable(version: Pick<versionRepository.VersionRecord, "isCurrent" | "hasContent" | "status">): boolean {
  return !version.isCurrent && version.hasContent && version.status === "ready";
}

function toDocumentSummary(row: documentRepository.DocumentSummaryRecord): DocumentSummary {
  return {
    id: row.id,
    title: row.title,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    current: toVersionInfo(row.current),
    versionCount: row.versions.length,
    canRestorePrevious: row.current.status === "failed" && row.versions.some(isRestorable),
    summary: row.current.summary,
    suggestedQuestions: row.current.suggestedQuestions as string[],
    warnings: row.current.warnings as unknown as DocumentWarning[],
  };
}

async function lockOwnDocument(tx: Tx, userId: string, documentId: string): Promise<void> {
  if (!(await documentRepository.lockDocument(tx, userId, documentId))) throw notFound("Document not found.");
}

async function findDocumentDetail(tx: Tx, userId: string, documentId: string): Promise<DocumentDetail> {
  const [summary] = await documentRepository.findDocumentSummaries(tx, userId, documentId);
  if (!summary) throw notFound("Document not found.");
  const versions = await versionRepository.listVersions(tx, userId, documentId);
  return { ...toDocumentSummary(summary), versions: versions.map(toVersionInfo) };
}

export function listDocuments(userId: string): Promise<DocumentSummary[]> {
  return withUser(userId, async (tx) => {
    const rows = await documentRepository.findDocumentSummaries(tx, userId, null);
    return rows.map(toDocumentSummary);
  });
}

export function getDocument(userId: string, documentId: string): Promise<DocumentDetail> {
  return withUser(userId, (tx) => findDocumentDetail(tx, userId, documentId));
}

function cleanFilename(original: string): string {
  return original.replace(CONTROL_CHARS, "").trim().slice(0, FILENAME_MAX) || "upload";
}

function titleFromFilename(filename: string): string {
  return path.parse(filename).name.trim().slice(0, LIMITS.titleMax).trim() || "Untitled";
}

async function retireCurrentVersion(tx: Tx, userId: string, documentId: string, sha256: string): Promise<void> {
  await lockOwnDocument(tx, userId, documentId);
  if ((await versionRepository.findCurrentSha256(tx, userId, documentId)) === sha256) {
    throw new HttpError(409, "duplicate_version", "This file is identical to the document's current version.");
  }
  await versionRepository.retireCurrentVersion(tx, userId, documentId);
  await documentRepository.touchDocument(tx, userId, documentId);
}

async function createDocument(tx: Tx, userId: string, title: string, shouldKeepSeparate: boolean): Promise<string> {
  if (!shouldKeepSeparate) {
    const existing = await documentRepository.findDocumentByTitle(tx, userId, title);
    if (existing) {
      throw new HttpError(
        409,
        "possible_version",
        `You already have a document named "${existing.title}". Is this a new version of it?`,
        { document: existing },
      );
    }
  }
  return documentRepository.insertDocument(tx, userId, title);
}

async function insertCurrentVersion(tx: Tx, userId: string, documentId: string, upload: InspectedUpload): Promise<void> {
  const versionId = await versionRepository.insertQueuedVersion(tx, {
    documentId,
    userId,
    filename: upload.filename,
    mime: upload.mime,
    sizeBytes: upload.bytes.length,
    sha256: upload.sha256,
    pageCount: upload.pageCount,
  });
  await fileRepository.insertFile(tx, userId, versionId, upload.bytes);
}

async function storeUpload(tx: Tx, userId: string, upload: InspectedUpload, fields: UploadFields): Promise<string> {
  let documentId = fields.documentId;
  if (documentId) {
    await retireCurrentVersion(tx, userId, documentId, upload.sha256);
  } else {
    documentId = await createDocument(tx, userId, titleFromFilename(upload.filename), fields.intent === "new");
  }
  await insertCurrentVersion(tx, userId, documentId, upload);
  await usageService.consumeQuota(tx, userId, "pages", upload.pageCount);
  return documentId;
}

async function inspect(bytes: Buffer, filename: string): Promise<{ mime: string; pageCount: number }> {
  try {
    return await inspectUpload(bytes, filename);
  } catch (err) {
    if (err instanceof UploadRejected) throw new HttpError(REJECTION_STATUS[err.code], err.code, err.message);
    throw err;
  }
}

export async function uploadDocument(userId: string, file: ReceivedFile, fields: UploadFields): Promise<DocumentDetail> {
  const filename = cleanFilename(file.originalName);
  const { mime, pageCount } = await inspect(file.bytes, filename);
  const sha256 = createHash("sha256").update(file.bytes).digest("hex");
  const upload = { filename, bytes: file.bytes, mime, pageCount, sha256 };
  return withUser(userId, async (tx) => {
    const documentId = await storeUpload(tx, userId, upload, fields);
    return findDocumentDetail(tx, userId, documentId);
  });
}

export function retryCurrentVersion(userId: string, documentId: string): Promise<DocumentDetail> {
  return withUser(userId, async (tx) => {
    await lockOwnDocument(tx, userId, documentId);
    const requeued = await versionRepository.requeueFailedCurrentVersion(tx, userId, documentId);
    if (requeued === 0) {
      throw new HttpError(409, "conflict", "Only a version that failed to process can be retried.");
    }
    return findDocumentDetail(tx, userId, documentId);
  });
}

export function restorePreviousVersion(userId: string, documentId: string): Promise<DocumentDetail> {
  return withUser(userId, async (tx) => {
    await lockOwnDocument(tx, userId, documentId);
    const versions = await versionRepository.listVersions(tx, userId, documentId);
    const failed = versions.find((version) => version.isCurrent && version.status === "failed");
    const previous = versions.find(isRestorable);
    if (!failed || !previous) {
      throw new HttpError(409, "conflict", "There is no earlier version of this document to restore.");
    }
    // Delete before promoting: the database allows one current version per document.
    await versionRepository.deleteVersion(tx, userId, failed.id);
    await versionRepository.makeVersionCurrent(tx, userId, previous.id);
    await documentRepository.touchDocument(tx, userId, documentId);
    return findDocumentDetail(tx, userId, documentId);
  });
}

async function redactAnswersQuoting(tx: Tx, userId: string, documentId: string): Promise<number> {
  const messageIds = await messageRepository.redactMessagesCitingDocument(tx, userId, documentId);
  await citationRepository.deleteCitationsOfMessages(tx, userId, messageIds);
  return messageIds.length;
}

export async function deleteDocumentInTransaction(
  tx: Tx,
  userId: string,
  documentId: string,
): Promise<DeleteDocumentResponse["deleted"]> {
  await lockOwnDocument(tx, userId, documentId);
  // Locked before redacting, so an answer still being saved either commits first and is redacted, or fails after.
  const versions = await versionRepository.lockVersionsOfDocument(tx, userId, documentId);
  const answersRedacted = await redactAnswersQuoting(tx, userId, documentId);
  const passages = await chunkRepository.countChunksOfDocument(tx, userId, documentId);
  await documentRepository.deleteDocument(tx, userId, documentId);
  return { versions, passages, answersRedacted };
}

export function deleteDocument(userId: string, documentId: string): Promise<DeleteDocumentResponse["deleted"]> {
  return withUser(userId, (tx) => deleteDocumentInTransaction(tx, userId, documentId));
}

export function readOriginalFile(userId: string, documentId: string): Promise<OriginalFile> {
  return withUser(userId, async (tx) => {
    const file = await fileRepository.findCurrentFile(tx, userId, documentId);
    if (!file) throw notFound("Document not found.");
    return { filename: file.filename, mime: file.mime, bytes: Buffer.from(file.bytes) };
  });
}

export function readPage(
  userId: string,
  documentId: string,
  pageNo: number,
  versionNo: number | null,
): Promise<PageResponse> {
  return withUser(userId, async (tx) => {
    const page = await pageRepository.findPage(tx, userId, documentId, pageNo, versionNo);
    if (!page) throw notFound("Page not found.");
    return {
      documentId,
      versionNo: page.versionNo,
      pageNo,
      pageCount: page.pageCount,
      source: page.source as PageSource,
      content: page.content,
    };
  });
}
