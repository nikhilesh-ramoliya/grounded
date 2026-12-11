import type { Tx } from "../db/prisma";

interface StoredFile {
  filename: string;
  mime: string;
  bytes: Uint8Array;
}

export async function insertFile(tx: Tx, userId: string, versionId: string, bytes: Uint8Array): Promise<void> {
  await tx.documentFile.create({ data: { versionId, userId, bytes: new Uint8Array(bytes) } });
}

export async function findCurrentFile(tx: Tx, userId: string, documentId: string): Promise<StoredFile | null> {
  const file = await tx.documentFile.findFirst({
    where: { userId, version: { documentId, userId, isCurrent: true } },
    select: { bytes: true, version: { select: { filename: true, mime: true } } },
  });
  return file && { filename: file.version.filename, mime: file.version.mime, bytes: file.bytes };
}

export async function deleteSupersededFiles(tx: Tx, userId: string, documentId: string): Promise<void> {
  await tx.documentFile.deleteMany({ where: { userId, version: { documentId, userId, isCurrent: false } } });
}
