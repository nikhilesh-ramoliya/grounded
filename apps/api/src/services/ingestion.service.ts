import type { DocumentWarning } from "@grounded/shared";
import { AiError, getAi, type AiProvider } from "../ai";
import { config } from "../config";
import { asSystem, withUser, type Tx } from "../db/prisma";
import { chunkPages, type Chunk, type ParsedPage } from "../lib/ingest/chunk";
import { describeFailure, IngestError, NO_READABLE_TEXT } from "../lib/ingest/errors";
import { pagesWithInstructionLikeText } from "../lib/ingest/instructions";
import { parseUpload } from "../lib/ingest/parse";
import { describeDocument, type DocumentDescription } from "../lib/ingest/summary";
import { errorKind, log } from "../logger";
import * as chunkRepository from "../repositories/chunk.repository";
import * as documentRepository from "../repositories/document.repository";
import * as fileRepository from "../repositories/file.repository";
import * as pageRepository from "../repositories/page.repository";
import * as versionRepository from "../repositories/version.repository";

interface IngestJob {
  versionId: string;
  userId: string;
  documentId: string;
  attempts: number;
}

type JobOutcome = "ready" | "abandoned";

interface JobInput {
  title: string;
  mime: string;
  bytes: Buffer;
}

interface JobResult {
  pages: ParsedPage[];
  chunks: Chunk[];
  embeddings: number[][];
  description: DocumentDescription;
  warnings: DocumentWarning[];
}

class JobAbandoned extends Error {}

const MAX_ATTEMPTS = 3;
const RETRY_STEP_SECONDS = 20;
// Live jobs renew their lock as they make progress, so a lock this old belonged to a worker that died.
const STALE_LOCK = "15 minutes";
const EMBED_BATCH = 32;
const INSERT_BATCH = 100;
const SUPERSEDED = "Replaced by a newer version before it finished processing.";

// The queue spans tenants, so only the system role can see the next job; everything after the claim runs as its owner.
export function claimNextJob(): Promise<IngestJob | null> {
  return asSystem((tx) => versionRepository.claimNextVersion(tx, STALE_LOCK));
}

export async function runJob(job: IngestJob): Promise<JobOutcome> {
  // A job reclaimed from dead workers this often is most likely what killed them, such as a file that exhausts memory.
  if (job.attempts > MAX_ATTEMPTS) throw new IngestError("Processing this file failed repeatedly.");
  try {
    const input = await loadInput(job);
    const ai = getAi();

    const parsed = await parseUpload(input.bytes, input.mime, {
      ai,
      mode: config.PARSE_MODE,
      onProgress: (pagesDone) => heartbeat(job, pagesDone),
    });
    const chunks = chunkPages(parsed.pages);
    if (chunks.length === 0) throw new IngestError(NO_READABLE_TEXT);

    const embeddings = await embedChunks(ai, input.title, chunks, () => heartbeat(job));
    const description = await describeDocument(ai, parsed.pages);
    const warnings = [...parsed.warnings, ...buildInstructionWarnings(parsed.pages)];

    await commit(job, { pages: parsed.pages, chunks, embeddings, description, warnings });
    return "ready";
  } catch (err) {
    if (!(err instanceof JobAbandoned)) throw err;
    await settleSuperseded(job);
    return "abandoned";
  }
}

export async function recordFailure(job: IngestJob, err: unknown): Promise<void> {
  const failure = describeFailure(err);
  const willRequeue = failure.isRetryable && job.attempts < MAX_ATTEMPTS;
  await withUser(job.userId, (tx) =>
    versionRepository.settleAttempt(tx, {
      versionId: job.versionId,
      userId: job.userId,
      status: willRequeue ? "queued" : "failed",
      error: willRequeue ? null : failure.message,
      retryAfterSeconds: willRequeue ? job.attempts * RETRY_STEP_SECONDS : 0,
    }),
  );
  log.warn("ingest_failed", {
    versionId: job.versionId,
    kind: errorKind(err),
    aiKind: err instanceof AiError ? err.kind : undefined,
    attempts: job.attempts,
    requeued: willRequeue,
  });
}

async function loadInput(job: IngestJob): Promise<JobInput> {
  return withUser(job.userId, async (tx) => {
    const row = await versionRepository.findJobInput(tx, job.userId, job.versionId);
    if (!row || !row.isCurrent) throw new JobAbandoned();
    if (!row.bytes) throw new IngestError("The original file is no longer stored. Upload it again.");
    return { title: row.title, mime: row.mime, bytes: Buffer.from(row.bytes) };
  });
}

// Renews the lock so a long job is not reclaimed as stale, and stops model spending once the version is gone or replaced.
async function heartbeat(job: IngestJob, pagesDone?: number): Promise<void> {
  const updated = await withUser(job.userId, (tx) =>
    versionRepository.recordProgress(tx, job.userId, job.versionId, pagesDone ?? null),
  );
  if (updated === 0) throw new JobAbandoned();
}

async function embedChunks(
  ai: AiProvider,
  title: string,
  chunks: Chunk[],
  onBatchDone: () => Promise<void>,
): Promise<number[][]> {
  const embeddings: number[][] = [];
  for (let start = 0; start < chunks.length; start += EMBED_BATCH) {
    const batch = chunks.slice(start, start + EMBED_BATCH);
    // The heading path is often the only place a table row's topic is named, so it is embedded with the passage.
    const inputs = batch.map((chunk) => ({
      title,
      text: chunk.headingPath ? `${chunk.headingPath}\n${chunk.content}` : chunk.content,
    }));
    embeddings.push(...(await ai.embedDocuments(inputs)));
    await onBatchDone();
  }
  return embeddings;
}

function buildInstructionWarnings(pages: ParsedPage[]): DocumentWarning[] {
  const flagged = pagesWithInstructionLikeText(pages);
  if (flagged.length === 0) return [];
  return [
    {
      code: "instruction_like_text",
      message: "Contains text that reads like instructions to an AI. It is treated as document content and never followed.",
      pages: flagged,
    },
  ];
}

async function commit(job: IngestJob, result: JobResult): Promise<void> {
  await withUser(job.userId, async (tx) => {
    // The document is locked first, in the same order as upload, restore and delete, so this commit never interleaves with them.
    const isDocumentLocked = await documentRepository.lockDocument(tx, job.userId, job.documentId);
    const version = await versionRepository.lockVersion(tx, job.userId, job.versionId);
    if (!isDocumentLocked || !version || !version.isCurrent || version.status !== "processing") {
      throw new JobAbandoned();
    }

    await pageRepository.insertPages(tx, job.userId, job.versionId, result.pages);
    await insertChunks(tx, job, result.chunks, result.embeddings);
    await versionRepository.markVersionReady(tx, {
      versionId: job.versionId,
      userId: job.userId,
      pageCount: result.pages.length,
      summary: result.description.summary,
      suggestedQuestions: result.description.questions,
      warnings: result.warnings,
    });
    await purgeSupersededVersions(tx, job);
  });
}

async function insertChunks(tx: Tx, job: IngestJob, chunks: Chunk[], embeddings: number[][]): Promise<void> {
  for (let start = 0; start < chunks.length; start += INSERT_BATCH) {
    const batch = chunks.slice(start, start + INSERT_BATCH).map((chunk, index) => {
      const ordinal = start + index;
      const embedding = embeddings[ordinal];
      if (!embedding) throw new Error("Missing embedding for a chunk.");
      return { ...chunk, ordinal, embedding };
    });
    await chunkRepository.insertChunks(tx, job, batch);
  }
}

// The superseded version rows stay, so a citation made against an older version can still name it.
async function purgeSupersededVersions(tx: Tx, job: IngestJob): Promise<void> {
  await fileRepository.deleteSupersededFiles(tx, job.userId, job.documentId);
  await pageRepository.deleteSupersededPages(tx, job.userId, job.documentId);
  await chunkRepository.deleteSupersededChunks(tx, job.userId, job.documentId);
  await versionRepository.markSupersededVersionsPurged(tx, job.userId, job.documentId);
}

// A version deleted meanwhile matches no row; a replaced one keeps its file until the next ready version purges it.
async function settleSuperseded(job: IngestJob): Promise<void> {
  await withUser(job.userId, (tx) =>
    versionRepository.failSupersededVersion(tx, job.userId, job.versionId, SUPERSEDED),
  );
}
