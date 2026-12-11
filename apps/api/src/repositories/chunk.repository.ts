import { toVector, type Tx } from "../db/prisma";

interface ChunkOwner {
  userId: string;
  documentId: string;
  versionId: string;
}

interface NewChunk {
  ordinal: number;
  kind: string;
  headingPath: string;
  pageStart: number | null;
  pageEnd: number | null;
  pageSource: string;
  content: string;
  lines: string[];
  tableHeader: string | null;
  embedding: number[];
}

interface ChunkSearch {
  query: string | null;
  embedding: number[];
  documentIds: string[] | null;
  armSize: number;
  rrfK: number;
  perDocument: number;
  limit: number;
}

export interface FoundChunk {
  chunkId: string;
  documentId: string;
  versionId: string;
  documentTitle: string;
  versionNo: number;
  kind: string;
  headingPath: string;
  pageStart: number | null;
  pageEnd: number | null;
  pageSource: string;
  lines: unknown;
  tableHeader: string | null;
}

export async function insertChunks(tx: Tx, owner: ChunkOwner, chunks: NewChunk[]): Promise<void> {
  const column = <T>(value: (chunk: NewChunk) => T) => chunks.map(value);
  await tx.$executeRaw`
    INSERT INTO chunks
      (user_id, document_id, version_id, ordinal, kind, heading_path, page_start, page_end,
       page_source, content, lines, table_header, embedding)
    SELECT ${owner.userId}::uuid, ${owner.documentId}::uuid, ${owner.versionId}::uuid,
           c.ordinal, c.kind, c.heading_path, c.page_start, c.page_end,
           c.page_source, c.content, c.lines::jsonb, c.table_header, c.embedding::halfvec
    FROM unnest(${column((c) => c.ordinal)}::int[], ${column((c) => c.kind)}::text[],
                ${column((c) => c.headingPath)}::text[], ${column((c) => c.pageStart)}::int[],
                ${column((c) => c.pageEnd)}::int[], ${column((c) => c.pageSource)}::text[],
                ${column((c) => c.content)}::text[], ${column((c) => JSON.stringify(c.lines))}::text[],
                ${column((c) => c.tableHeader)}::text[], ${column((c) => toVector(c.embedding))}::text[])
      AS c (ordinal, kind, heading_path, page_start, page_end,
            page_source, content, lines, table_header, embedding)`;
}

export function countChunksOfDocument(tx: Tx, userId: string, documentId: string): Promise<number> {
  return tx.chunk.count({ where: { documentId, userId } });
}

export async function deleteSupersededChunks(tx: Tx, userId: string, documentId: string): Promise<void> {
  await tx.chunk.deleteMany({ where: { userId, version: { documentId, userId, isCurrent: false } } });
}

export function searchChunks(tx: Tx, userId: string, search: ChunkSearch): Promise<FoundChunk[]> {
  // One statement so both arms rank the same snapshot; `candidates` admits only the caller's current, ready chunks.
  return tx.$queryRaw<FoundChunk[]>`
    WITH candidates AS (
      SELECT c.id, c.document_id, c.embedding, c.tsv
      FROM chunks c
      JOIN document_versions v ON v.id = c.version_id
      WHERE c.user_id = ${userId}::uuid
        AND v.user_id = ${userId}::uuid
        AND v.is_current
        AND v.status = 'ready'
        AND (${search.documentIds}::uuid[] IS NULL OR c.document_id = ANY(${search.documentIds}::uuid[]))
    ),
    vector_arm AS (
      SELECT id, row_number() OVER (ORDER BY embedding <=> ${toVector(search.embedding)}::halfvec, id) AS rank
      FROM candidates
      ORDER BY rank
      LIMIT ${search.armSize}
    ),
    keyword_arm AS (
      SELECT id, row_number() OVER (ORDER BY ts_rank_cd(tsv, keywords.q) DESC, id) AS rank
      FROM candidates, (SELECT to_tsquery('english', ${search.query}::text) AS q) AS keywords
      WHERE tsv @@ keywords.q
      ORDER BY rank
      LIMIT ${search.armSize}
    ),
    fused AS (
      SELECT id, sum(1.0 / (${search.rrfK} + rank)) AS score
      FROM (SELECT id, rank FROM vector_arm UNION ALL SELECT id, rank FROM keyword_arm) AS arms
      GROUP BY id
    ),
    ranked AS (
      SELECT f.id, f.score,
             row_number() OVER (PARTITION BY c.document_id ORDER BY f.score DESC, f.id) AS rank_in_document
      FROM fused f
      JOIN candidates c ON c.id = f.id
    )
    SELECT c.id AS "chunkId", c.document_id AS "documentId", c.version_id AS "versionId",
           d.title AS "documentTitle", v.version_no AS "versionNo", c.kind, c.heading_path AS "headingPath",
           c.page_start AS "pageStart", c.page_end AS "pageEnd", c.page_source AS "pageSource", c.lines,
           c.table_header AS "tableHeader"
    FROM ranked r
    JOIN chunks c ON c.id = r.id
    JOIN document_versions v ON v.id = c.version_id
    JOIN documents d ON d.id = c.document_id
    WHERE r.rank_in_document <= ${search.perDocument}
    ORDER BY r.score DESC, c.id
    LIMIT ${search.limit}`;
}
