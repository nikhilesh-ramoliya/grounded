import {
  uploadFieldsSchema,
  type DeleteDocumentResponse,
  type DocumentListResponse,
  type DocumentResponse,
  type UploadFields,
} from "@grounded/shared";
import type { Request, Response } from "express";
import { z } from "zod";
import { badRequest, notFound } from "../errors";
import { currentUser } from "../middleware/auth";
import * as documentService from "../services/document.service";

const documentIdSchema = z.uuid();

const positiveIntSchema = z
  .string()
  .regex(/^[1-9]\d{0,5}$/)
  .transform(Number);

function parseDocumentId(req: Request): string {
  const documentId = documentIdSchema.safeParse(req.params.id);
  if (!documentId.success) throw notFound("Document not found.");
  return documentId.data;
}

function parseUploadFields(req: Request): UploadFields {
  const { documentId, ...fields } = uploadFieldsSchema.extend({ documentId: z.unknown().optional() }).parse(req.body ?? {});
  if (documentId === undefined) return fields;
  const parsed = documentIdSchema.safeParse(documentId);
  if (!parsed.success) throw notFound("Document not found.");
  return { ...fields, documentId: parsed.data };
}

function encodeRfc5987Value(value: string): string {
  return encodeURIComponent(value).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

export async function listDocuments(_req: Request, res: Response): Promise<void> {
  const documents = await documentService.listDocuments(currentUser(res).id);
  res.json({ documents } satisfies DocumentListResponse);
}

export async function uploadDocument(req: Request, res: Response): Promise<void> {
  const user = currentUser(res);
  if (!req.file) throw badRequest("Attach the file to upload in the 'file' field.");
  const fields = parseUploadFields(req);
  const file = { originalName: req.file.originalname, bytes: req.file.buffer };
  const document = await documentService.uploadDocument(user.id, file, fields);
  res.status(201).json({ document } satisfies DocumentResponse);
}

export async function getDocument(req: Request, res: Response): Promise<void> {
  const document = await documentService.getDocument(currentUser(res).id, parseDocumentId(req));
  res.json({ document } satisfies DocumentResponse);
}

export async function deleteDocument(req: Request, res: Response): Promise<void> {
  const deleted = await documentService.deleteDocument(currentUser(res).id, parseDocumentId(req));
  res.json({ deleted } satisfies DeleteDocumentResponse);
}

export async function retryDocument(req: Request, res: Response): Promise<void> {
  const document = await documentService.retryCurrentVersion(currentUser(res).id, parseDocumentId(req));
  res.json({ document } satisfies DocumentResponse);
}

export async function restoreDocument(req: Request, res: Response): Promise<void> {
  const document = await documentService.restorePreviousVersion(currentUser(res).id, parseDocumentId(req));
  res.json({ document } satisfies DocumentResponse);
}

export async function downloadFile(req: Request, res: Response): Promise<void> {
  const file = await documentService.readOriginalFile(currentUser(res).id, parseDocumentId(req));
  // The content is untrusted: only a PDF goes out as a PDF, the rest as nosniff plain text, so it never runs as HTML.
  res.set({
    "Content-Type": file.mime === "application/pdf" ? "application/pdf" : "text/plain; charset=utf-8",
    "Content-Disposition": `inline; filename*=UTF-8''${encodeRfc5987Value(file.filename)}`,
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, no-store",
  });
  res.send(file.bytes);
}

export async function getPage(req: Request, res: Response): Promise<void> {
  const documentId = parseDocumentId(req);
  const pageNo = positiveIntSchema.safeParse(req.params.pageNo);
  if (!pageNo.success) throw notFound("Page not found.");
  const versionNo = positiveIntSchema.optional().safeParse(req.query.version);
  if (!versionNo.success) throw badRequest("version must be a positive whole number.");
  const page = await documentService.readPage(currentUser(res).id, documentId, pageNo.data, versionNo.data ?? null);
  res.json(page);
}
