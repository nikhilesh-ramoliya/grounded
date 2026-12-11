import { config } from "../config";
import { errorKind, log } from "../logger";
import * as ingestionService from "../services/ingestion.service";

export interface WorkerHandle {
  stop(): Promise<void>;
}

export async function processNextJob(): Promise<boolean> {
  const job = await ingestionService.claimNextJob();
  if (!job) return false;

  const startedAt = Date.now();
  try {
    const outcome = await ingestionService.runJob(job);
    log.info("ingest_finished", { versionId: job.versionId, outcome, ms: Date.now() - startedAt });
  } catch (err) {
    await ingestionService.recordFailure(job, err);
  }
  return true;
}

export function startWorker(): WorkerHandle {
  let isStopping = false;
  let wake: (() => void) | undefined;

  const idle = () =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, config.WORKER_POLL_MS);
      wake = () => {
        clearTimeout(timer);
        resolve();
      };
    });

  const loop = (async () => {
    while (!isStopping) {
      const hasWorked = await processNextJob().catch((err: unknown) => {
        // The job stays locked and is reclaimed as stale once the database is reachable again.
        log.error("worker_poll_failed", { kind: errorKind(err) });
        return false;
      });
      if (!hasWorked && !isStopping) await idle();
    }
  })();

  return {
    async stop() {
      isStopping = true;
      wake?.();
      await loop;
    },
  };
}
