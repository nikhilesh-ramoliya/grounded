import type { DocumentWarning } from "@grounded/shared";
import type { Prisma, Tx } from "../db/prisma";

export const VERSION_SELECT = {
  id: true,
  versionNo: true,
  filename: true,
  mime: true,
  sizeBytes: true,
  status: true,
  isCurrent: true,
  pageCount: true,
  pagesDone: true,
  error: true,
  hasContent: true,
  createdAt: true,
  readyAt: true,
} satisfies Prisma.DocumentVersionSelect;

export type VersionRecord = Prisma.DocumentVersionGetPayload<{ select: typeof VERSION_SELECT }>;

interface NewVersion {
  documentId: string;
  userId: string;
  filename: string;
  mime: string;
  sizeBytes: number;
  sha256: string;
  pageCount: number;
}

interface ClaimedVersion {
  versionId: string;
  userId: string;
  documentId: string;
  attempts: number;
}

interface JobInputRecord {
  title: string;
  mime: string;
  isCurrent: boolean;
  bytes: Uint8Array | null;
}

interface AttemptOutcome {
  userId: string;
  versionId: string;
  status: "queued" | "failed";
  error: string | null;
  retryAfterSeconds: number;
}

interface ReadyVersion {
  userId: string;
  versionId: string;
  pageCount: number;
  summary: string | null;
  suggestedQuestions: string[];
  warnings: DocumentWarning[];
}

export function listVersions(tx: Tx, userId: string, documentId: string): Promise<VersionRecord[]> {
  return tx.documentVersion.findMany({
    where: { documentId, userId },
    orderBy: { versionNo: "desc" },
    select: VERSION_SELECT,
  });
}

export async function findCurrentSha256(tx: Tx, userId: string, documentId: string): Promise<string | null> {
  const version = await tx.documentVersion.findFirst({
    where: { documentId, userId, isCurrent: true },
    select: { sha256: true },
  });
  return version?.sha256 ?? null;
}

export async function retireCurrentVersion(tx: Tx, userId: string, documentId: string): Promise<void> {
  await tx.documentVersion.updateMany({
    where: { documentId, userId, isCurrent: true },
    data: { isCurrent: false },
  });
}

export async function insertQueuedVersion(tx: Tx, version: NewVersion): Promise<string> {
  const latest = await tx.documentVersion.aggregate({
    where: { documentId: version.documentId, userId: version.userId },
    _max: { versionNo: true },
  });
  const created = await tx.documentVersion.create({
    data: {
      ...version,
      versionNo: (latest._max.versionNo ?? 0) + 1,
      status: "queued",
      isCurrent: true,
    },
    select: { id: true },
  });
  return created.id;
}

export function requeueFailedCurrentVersion(tx: Tx, userId: string, documentId: string): Promise<number> {
  // Raw because run_after must be the database clock that the worker's claim compares against.
  return tx.$executeRaw`
    UPDATE document_versions
    SET status = 'queued', attempts = 0, error = NULL, run_after = now(), locked_at = NULL, pages_done = 0
    WHERE document_id = ${documentId}::uuid AND user_id = ${userId}::uuid AND is_current AND status = 'failed'`;
}

export async function deleteVersion(tx: Tx, userId: string, versionId: string): Promise<void> {
  await tx.documentVersion.deleteMany({ where: { id: versionId, userId } });
}

export async function makeVersionCurrent(tx: Tx, userId: string, versionId: string): Promise<void> {
  await tx.documentVersion.updateMany({ where: { id: versionId, userId }, data: { isCurrent: true } });
}

export async function lockVersionsOfDocument(tx: Tx, userId: string, documentId: string): Promise<number> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM document_versions
    WHERE document_id = ${documentId}::uuid AND user_id = ${userId}::uuid
    FOR UPDATE`;
  return rows.length;
}

export async function hasCurrentReadyVersion(tx: Tx, userId: string): Promise<boolean> {
  const version = await tx.documentVersion.findFirst({
    where: { userId, isCurrent: true, status: "ready" },
    select: { id: true },
  });
  return version !== null;
}

export async function lockCurrentReadyVersionIds(tx: Tx, userId: string, versionIds: string[]): Promise<string[]> {
  // Documents first, in id order, then versions: the order upload, restore, delete and the worker lock in, so no deadlock.
  await tx.$queryRaw`
    SELECT id FROM documents
    WHERE user_id = ${userId}::uuid
      AND id IN (SELECT document_id FROM document_versions WHERE id = ANY(${versionIds}::uuid[]) AND user_id = ${userId}::uuid)
    ORDER BY id
    FOR SHARE`;
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM document_versions
    WHERE id = ANY(${versionIds}::uuid[]) AND user_id = ${userId}::uuid AND is_current AND status = 'ready'
    FOR SHARE`;
  return rows.map((row) => row.id);
}

export async function claimNextVersion(tx: Tx, staleAfter: string): Promise<ClaimedVersion | null> {
  const rows = await tx.$queryRaw<ClaimedVersion[]>`
    UPDATE document_versions
    SET status = 'processing', locked_at = now(), attempts = attempts + 1
    WHERE id = (
      SELECT id FROM document_versions
      WHERE (status = 'queued' AND run_after <= now())
         OR (status = 'processing' AND locked_at < now() - ${staleAfter}::interval)
      ORDER BY created_at
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    )
    RETURNING id AS "versionId", user_id AS "userId", document_id AS "documentId", attempts`;
  return rows[0] ?? null;
}

export async function settleAttempt(tx: Tx, outcome: AttemptOutcome): Promise<void> {
  await tx.$executeRaw`
    UPDATE document_versions
    SET status = ${outcome.status},
        error = ${outcome.error},
        locked_at = NULL,
        run_after = now() + make_interval(secs => ${outcome.retryAfterSeconds}::int)
    WHERE id = ${outcome.versionId}::uuid AND user_id = ${outcome.userId}::uuid AND status = 'processing'`;
}

export function recordProgress(tx: Tx, userId: string, versionId: string, pagesDone: number | null): Promise<number> {
  // locked_at is compared with the database clock when stale jobs are reclaimed.
  return tx.$executeRaw`
    UPDATE document_versions
    SET locked_at = now(), pages_done = coalesce(${pagesDone}::int, pages_done)
    WHERE id = ${versionId}::uuid AND user_id = ${userId}::uuid AND is_current AND status = 'processing'`;
}

export async function findJobInput(tx: Tx, userId: string, versionId: string): Promise<JobInputRecord | null> {
  const version = await tx.documentVersion.findFirst({
    where: { id: versionId, userId },
    select: {
      mime: true,
      isCurrent: true,
      document: { select: { title: true } },
      files: { select: { bytes: true }, take: 1 },
    },
  });
  if (!version) return null;
  return {
    title: version.document.title,
    mime: version.mime,
    isCurrent: version.isCurrent,
    bytes: version.files[0]?.bytes ?? null,
  };
}

export async function lockVersion(
  tx: Tx,
  userId: string,
  versionId: string,
): Promise<{ isCurrent: boolean; status: string } | null> {
  const rows = await tx.$queryRaw<{ isCurrent: boolean; status: string }[]>`
    SELECT is_current AS "isCurrent", status FROM document_versions
    WHERE id = ${versionId}::uuid AND user_id = ${userId}::uuid
    FOR UPDATE`;
  return rows[0] ?? null;
}

export async function markVersionReady(tx: Tx, version: ReadyVersion): Promise<void> {
  // Raw so that ready_at comes from the database clock like every other timestamp.
  await tx.$executeRaw`
    UPDATE document_versions
    SET status = 'ready', ready_at = now(), locked_at = NULL, error = NULL,
        page_count = ${version.pageCount}::int, pages_done = ${version.pageCount}::int,
        summary = ${version.summary}, suggested_questions = ${JSON.stringify(version.suggestedQuestions)}::jsonb,
        warnings = ${JSON.stringify(version.warnings)}::jsonb
    WHERE id = ${version.versionId}::uuid AND user_id = ${version.userId}::uuid`;
}

export async function markSupersededVersionsPurged(tx: Tx, userId: string, documentId: string): Promise<void> {
  await tx.documentVersion.updateMany({
    where: { documentId, userId, isCurrent: false, hasContent: true },
    data: { hasContent: false },
  });
}

export async function failSupersededVersion(tx: Tx, userId: string, versionId: string, error: string): Promise<void> {
  await tx.documentVersion.updateMany({
    where: { id: versionId, userId, status: "processing", isCurrent: false },
    data: { status: "failed", error, lockedAt: null },
  });
}
