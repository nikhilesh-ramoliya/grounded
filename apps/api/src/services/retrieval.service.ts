import type { PageSource } from "@grounded/shared";
import { z } from "zod";
import type { Tx } from "../db/prisma";
import type { RetrievedChunk } from "../lib/answer/prompt";
import * as chunkRepository from "../repositories/chunk.repository";
import * as versionRepository from "../repositories/version.repository";

const ARM_SIZE = 40;
const RRF_K = 60;
const TOP_CHUNKS = 12;
const MAX_CHUNKS_PER_DOCUMENT = 4;
const MAX_KEYWORD_TERMS = 64;

interface RetrievalRequest {
  query: string;
  embedding: number[];
  documentIds: string[];
}

const linesSchema = z.array(z.string());

// Decimal parts stay attached so "3.5" is one term, which is how the Postgres parser indexed it.
const TERM = /[\p{L}\p{N}]+(?:\.\p{N}+)*/gu;

// Only letters, digits and decimal points survive, so no tsquery operator can come from the question.
export function buildKeywordQuery(question: string): string | null {
  const terms = new Set((question.toLowerCase().match(TERM) ?? []).slice(0, MAX_KEYWORD_TERMS));
  return terms.size > 0 ? [...terms].join(" | ") : null;
}

export function hasReadyDocuments(tx: Tx, userId: string): Promise<boolean> {
  return versionRepository.hasCurrentReadyVersion(tx, userId);
}

export async function retrieve(tx: Tx, userId: string, request: RetrievalRequest): Promise<RetrievedChunk[]> {
  const isSingleDocument = request.documentIds.length === 1;
  const rows = await chunkRepository.searchChunks(tx, userId, {
    query: buildKeywordQuery(request.query),
    embedding: request.embedding,
    documentIds: request.documentIds.length > 0 ? request.documentIds : null,
    armSize: ARM_SIZE,
    rrfK: RRF_K,
    perDocument: isSingleDocument ? TOP_CHUNKS : MAX_CHUNKS_PER_DOCUMENT,
    limit: TOP_CHUNKS,
  });
  return rows.map(toRetrievedChunk);
}

export async function filterStillCurrent<T extends Pick<RetrievedChunk, "versionId">>(
  tx: Tx,
  userId: string,
  passages: readonly T[],
): Promise<T[]> {
  if (passages.length === 0) return [];
  const versionIds = [...new Set(passages.map((passage) => passage.versionId))];
  // Share-locked until commit, so an upload or delete cannot land between this check and the citation insert.
  const current = new Set(await versionRepository.lockCurrentReadyVersionIds(tx, userId, versionIds));
  return passages.filter((passage) => current.has(passage.versionId));
}

function toRetrievedChunk(row: chunkRepository.FoundChunk): RetrievedChunk {
  return {
    chunkId: row.chunkId,
    documentId: row.documentId,
    versionId: row.versionId,
    documentTitle: row.documentTitle,
    versionNo: row.versionNo,
    kind: row.kind as RetrievedChunk["kind"],
    headingPath: row.headingPath,
    pageStart: row.pageStart,
    pageEnd: row.pageEnd,
    pageSource: row.pageSource as PageSource,
    lines: linesSchema.parse(row.lines),
    tableHeader: row.tableHeader,
  };
}
