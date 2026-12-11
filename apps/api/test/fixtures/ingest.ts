import { createHash, randomUUID } from "node:crypto";
import { prisma } from "../../src/db/prisma";

export async function seedUser(): Promise<string> {
  const user = await prisma.user.create({
    data: { email: `ingest-${randomUUID()}@example.test`, passwordHash: "not-a-real-hash" },
    select: { id: true },
  });
  return user.id;
}

export async function seedDocument(userId: string, title = "Master Agreement"): Promise<string> {
  const document = await prisma.document.create({ data: { userId, title }, select: { id: true } });
  return document.id;
}

export interface SeedVersion {
  userId: string;
  documentId: string;
  bytes: Buffer;
  versionNo?: number;
  mime?: string;
  filename?: string;
  pageCount?: number;
}

export async function seedQueuedVersion(seed: SeedVersion): Promise<string> {
  await prisma.documentVersion.updateMany({
    where: { documentId: seed.documentId, isCurrent: true },
    data: { isCurrent: false },
  });
  const { id: versionId } = await prisma.documentVersion.create({
    data: {
      documentId: seed.documentId,
      userId: seed.userId,
      versionNo: seed.versionNo ?? 1,
      filename: seed.filename ?? "agreement.pdf",
      mime: seed.mime ?? "application/pdf",
      sizeBytes: seed.bytes.length,
      sha256: createHash("sha256").update(seed.bytes).digest("hex"),
      pageCount: seed.pageCount ?? 2,
      status: "queued",
      isCurrent: true,
    },
    select: { id: true },
  });
  await prisma.documentFile.create({ data: { versionId, userId: seed.userId, bytes: new Uint8Array(seed.bytes) } });
  return versionId;
}

// Deletes every user, which is safe only because test files run one at a time.
export async function clearTenantData(): Promise<void> {
  await prisma.user.deleteMany();
}
