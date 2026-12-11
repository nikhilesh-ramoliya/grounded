import type { Tx } from "../db/prisma";

interface NewPage {
  pageNo: number;
  source: string;
  content: string;
}

interface PageRecord {
  versionNo: number;
  pageCount: number;
  source: string;
  content: string;
}

export async function insertPages(tx: Tx, userId: string, versionId: string, pages: NewPage[]): Promise<void> {
  await tx.page.createMany({
    data: pages.map(({ pageNo, source, content }) => ({ versionId, userId, pageNo, source, content })),
  });
}

export async function findPage(
  tx: Tx,
  userId: string,
  documentId: string,
  pageNo: number,
  versionNo: number | null,
): Promise<PageRecord | null> {
  const page = await tx.page.findFirst({
    where: {
      userId,
      pageNo,
      version: {
        documentId,
        userId,
        hasContent: true,
        ...(versionNo === null ? { isCurrent: true } : { versionNo }),
      },
    },
    select: { source: true, content: true, version: { select: { versionNo: true, pageCount: true } } },
  });
  return page && { ...page.version, source: page.source, content: page.content };
}

export async function deleteSupersededPages(tx: Tx, userId: string, documentId: string): Promise<void> {
  await tx.page.deleteMany({ where: { userId, version: { documentId, userId, isCurrent: false } } });
}
