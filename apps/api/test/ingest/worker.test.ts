import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { AiError, getAi, setAi, type AiProvider } from "../../src/ai";
import { disconnect, prisma, withUser } from "../../src/db/prisma";
import { NO_READABLE_TEXT } from "../../src/lib/ingest/errors";
import { processNextJob } from "../../src/workers/ingestion.worker";
import { retrieve } from "../../src/services/retrieval.service";
import { clearTenantData, seedDocument, seedQueuedVersion, seedUser } from "../fixtures/ingest";

const AGREEMENT = "# Fees\n\nThe management fee is 2% of monthly revenue.\n\nLate payment costs 40 per day.\n";

function textFile(text: string): Buffer {
  return Buffer.from(text, "utf8");
}

async function seedTextVersion(userId: string, documentId: string, text: string, versionNo = 1): Promise<string> {
  return seedQueuedVersion({
    userId,
    documentId,
    bytes: textFile(text),
    versionNo,
    mime: "text/plain",
    filename: "agreement.txt",
    pageCount: 1,
  });
}

function readVersion(id: string) {
  return prisma.documentVersion.findUniqueOrThrow({ where: { id } });
}

beforeEach(async () => {
  setAi(undefined);
  await clearTenantData();
});

afterAll(async () => {
  setAi(undefined);
  await disconnect();
});

describe("processNextJob", () => {
  it("is false when nothing is queued", async () => {
    expect(await processNextJob()).toBe(false);
  });

  it("turns a queued version into a ready, searchable one", async () => {
    const userId = await seedUser();
    const documentId = await seedDocument(userId);
    const versionId = await seedTextVersion(userId, documentId, AGREEMENT);

    expect(await processNextJob()).toBe(true);

    const version = await readVersion(versionId);
    expect(version).toMatchObject({
      status: "ready",
      error: null,
      lockedAt: null,
      pageCount: 1,
      pagesDone: 1,
      attempts: 1,
    });
    expect(version.readyAt).toBeInstanceOf(Date);
    expect(version.summary).toEqual(expect.any(String));
    expect(version.suggestedQuestions).toHaveLength(3);
    expect(await prisma.page.count({ where: { versionId } })).toBe(1);
    expect(await prisma.chunk.count({ where: { versionId } })).toBeGreaterThan(0);

    const query = "management fee monthly revenue";
    const embedding = await getAi().embedQuery(query);
    const found = await withUser(userId, (tx) => retrieve(tx, userId, { query, embedding, documentIds: [] }));
    expect(found.map((chunk) => chunk.versionId)).toContain(versionId);
    expect(found.flatMap((chunk) => chunk.lines).join(" ")).toContain("The management fee is 2% of monthly revenue.");
  });

  it("purges the file, pages and passages of the version it supersedes", async () => {
    const userId = await seedUser();
    const documentId = await seedDocument(userId);
    const v1 = await seedTextVersion(userId, documentId, AGREEMENT);
    await processNextJob();
    const v2 = await seedTextVersion(userId, documentId, `${AGREEMENT}\nThe deposit is 2,500.\n`, 2);

    expect(await processNextJob()).toBe(true);

    expect(await readVersion(v2)).toMatchObject({ status: "ready", isCurrent: true, hasContent: true });
    expect(await readVersion(v1)).toMatchObject({ status: "ready", isCurrent: false, hasContent: false });
    expect(await prisma.documentFile.count({ where: { versionId: v1 } })).toBe(0);
    expect(await prisma.page.count({ where: { versionId: v1 } })).toBe(0);
    expect(await prisma.chunk.count({ where: { versionId: v1 } })).toBe(0);
    expect(await prisma.documentFile.count({ where: { versionId: v2 } })).toBe(1);
  });

  it("fails a file with no readable text for good, with our own message", async () => {
    const userId = await seedUser();
    const documentId = await seedDocument(userId);
    const versionId = await seedTextVersion(userId, documentId, "   \n\n  ...  \n");

    expect(await processNextJob()).toBe(true);

    expect(await readVersion(versionId)).toMatchObject({ status: "failed", error: NO_READABLE_TEXT, lockedAt: null });
    expect(await processNextJob()).toBe(false);
  });

  it("requeues a retryable provider failure with a delay, and does not run it again at once", async () => {
    const fake = getAi();
    const failing: AiProvider = {
      ...fake,
      name: fake.name,
      embedDocuments: async () => {
        throw new AiError("unavailable", "provider down");
      },
    };
    setAi(failing);
    const userId = await seedUser();
    const documentId = await seedDocument(userId);
    const versionId = await seedTextVersion(userId, documentId, AGREEMENT);

    expect(await processNextJob()).toBe(true);

    const version = await readVersion(versionId);
    expect(version).toMatchObject({ status: "queued", error: null, lockedAt: null, attempts: 1 });
    const due = await prisma.$queryRaw<{ due: boolean }[]>`
      SELECT run_after > now() + interval '15 seconds' AS due FROM document_versions WHERE id = ${versionId}::uuid`;
    expect(due).toEqual([{ due: true }]);
    expect(await processNextJob()).toBe(false);
  });

  it("abandons a version that was replaced before it was processed", async () => {
    const userId = await seedUser();
    const documentId = await seedDocument(userId);
    const v1 = await seedTextVersion(userId, documentId, AGREEMENT);
    const v2 = await seedTextVersion(userId, documentId, `${AGREEMENT}\nThe deposit is 2,500.\n`, 2);

    expect(await processNextJob()).toBe(true);

    expect(await readVersion(v1)).toMatchObject({
      status: "failed",
      isCurrent: false,
      error: "Replaced by a newer version before it finished processing.",
    });
    expect(await prisma.chunk.count({ where: { versionId: v1 } })).toBe(0);
    expect(await processNextJob()).toBe(true);
    expect(await readVersion(v2)).toMatchObject({ status: "ready", isCurrent: true });
  });

  it("reclaims a job whose worker stopped renewing its lock, and leaves a live one alone", async () => {
    const userId = await seedUser();
    const documentId = await seedDocument(userId);
    const versionId = await seedTextVersion(userId, documentId, AGREEMENT);
    await prisma.$executeRaw`
      UPDATE document_versions SET status = 'processing', attempts = 1, locked_at = now() - interval '1 minute'
      WHERE id = ${versionId}::uuid`;

    expect(await processNextJob()).toBe(false);

    await prisma.$executeRaw`
      UPDATE document_versions SET locked_at = now() - interval '16 minutes' WHERE id = ${versionId}::uuid`;
    expect(await processNextJob()).toBe(true);
    expect(await readVersion(versionId)).toMatchObject({ status: "ready", attempts: 2 });
  });

  it("fails for good a job that has been reclaimed from dead workers too often", async () => {
    const userId = await seedUser();
    const documentId = await seedDocument(userId);
    const versionId = await seedTextVersion(userId, documentId, AGREEMENT);
    await prisma.$executeRaw`
      UPDATE document_versions SET status = 'processing', attempts = 3, locked_at = now() - interval '16 minutes'
      WHERE id = ${versionId}::uuid`;

    expect(await processNextJob()).toBe(true);

    expect(await readVersion(versionId)).toMatchObject({
      status: "failed",
      attempts: 4,
      error: "Processing this file failed repeatedly.",
      lockedAt: null,
    });
    expect(await prisma.chunk.count({ where: { versionId } })).toBe(0);
    expect(await processNextJob()).toBe(false);
  });
});
