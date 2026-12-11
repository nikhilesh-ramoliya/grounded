import type { Prisma, Tx } from "../db/prisma";
import { VERSION_SELECT } from "./version.repository";

const SUMMARY_VERSION_SELECT = {
  ...VERSION_SELECT,
  summary: true,
  suggestedQuestions: true,
  warnings: true,
} satisfies Prisma.DocumentVersionSelect;

type SummaryVersionRecord = Prisma.DocumentVersionGetPayload<{ select: typeof SUMMARY_VERSION_SELECT }>;

export interface DocumentSummaryRecord {
  id: string;
  title: string;
  createdAt: Date;
  updatedAt: Date;
  current: SummaryVersionRecord;
  versions: SummaryVersionRecord[];
}

export async function lockDocument(tx: Tx, userId: string, documentId: string): Promise<boolean> {
  // FOR NO KEY UPDATE: exclusive with other version changes, but not with inserts that only reference the row.
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM documents WHERE id = ${documentId}::uuid AND user_id = ${userId}::uuid FOR NO KEY UPDATE`;
  return rows.length > 0;
}

export async function findDocumentSummaries(
  tx: Tx,
  userId: string,
  documentId: string | null,
): Promise<DocumentSummaryRecord[]> {
  const documents = await tx.document.findMany({
    where: { userId, ...(documentId === null ? {} : { id: documentId }) },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    select: {
      id: true,
      title: true,
      createdAt: true,
      updatedAt: true,
      versions: { select: SUMMARY_VERSION_SELECT },
    },
  });
  return documents.flatMap(({ versions, ...document }) => {
    const current = versions.find((version) => version.isCurrent);
    return current ? [{ ...document, current, versions }] : [];
  });
}

export async function findDocumentByTitle(
  tx: Tx,
  userId: string,
  title: string,
): Promise<{ id: string; title: string } | null> {
  // lower() on both sides: Prisma's case-insensitive equals is an unescaped ILIKE, so "_" and "%" would match anything.
  const rows = await tx.$queryRaw<{ id: string; title: string }[]>`
    SELECT id, title FROM documents
    WHERE user_id = ${userId}::uuid AND lower(title) = lower(${title})
    ORDER BY created_at DESC
    LIMIT 1`;
  return rows[0] ?? null;
}

export async function insertDocument(tx: Tx, userId: string, title: string): Promise<string> {
  const document = await tx.document.create({ data: { userId, title }, select: { id: true } });
  return document.id;
}

export async function touchDocument(tx: Tx, userId: string, documentId: string): Promise<void> {
  // Raw so that updated_at comes from the database clock like every other timestamp.
  await tx.$executeRaw`
    UPDATE documents SET updated_at = now() WHERE id = ${documentId}::uuid AND user_id = ${userId}::uuid`;
}

export async function deleteDocument(tx: Tx, userId: string, documentId: string): Promise<number> {
  const { count } = await tx.document.deleteMany({ where: { id: documentId, userId } });
  return count;
}
