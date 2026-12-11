import type { Prisma, Tx } from "../db/prisma";

export interface NewCitation {
  idx: number;
  kind: string;
  documentId: string;
  versionId: string;
  documentTitle: string;
  versionNo: number;
  pageStart: number | null;
  pageEnd: number | null;
  headingPath: string;
  pageSource: string;
  quote: string;
}

const CITATION_SELECT = {
  messageId: true,
  idx: true,
  kind: true,
  documentId: true,
  documentTitle: true,
  versionNo: true,
  pageStart: true,
  pageEnd: true,
  headingPath: true,
  pageSource: true,
  quote: true,
  version: { select: { isCurrent: true } },
} satisfies Prisma.CitationSelect;

export type CitationRecord = Prisma.CitationGetPayload<{ select: typeof CITATION_SELECT }>;

export async function insertCitations(
  tx: Tx,
  userId: string,
  messageId: string,
  citations: NewCitation[],
): Promise<void> {
  await tx.citation.createMany({ data: citations.map((citation) => ({ ...citation, messageId, userId })) });
}

export async function deleteCitationsOfMessages(tx: Tx, userId: string, messageIds: string[]): Promise<void> {
  await tx.citation.deleteMany({ where: { userId, messageId: { in: messageIds } } });
}

export function listCitationsOfConversation(
  tx: Tx,
  userId: string,
  conversationId: string,
): Promise<CitationRecord[]> {
  return tx.citation.findMany({
    where: { userId, message: { conversationId } },
    orderBy: { idx: "asc" },
    select: CITATION_SELECT,
  });
}
