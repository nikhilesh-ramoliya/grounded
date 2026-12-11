import type { Server } from "node:http";
import { createApp } from "./app";
import { config } from "./config";
import { disconnect } from "./db/prisma";
import { errorKind, log } from "./logger";
import { startWorker, type WorkerHandle } from "./workers/ingestion.worker";

// Below Docker's 10 s stop timeout, so open chat streams can finish before the process is killed.
const SHUTDOWN_GRACE_MS = 8_000;

function listen(): Promise<Server> {
  return new Promise((resolve, reject) => {
    const server = createApp().listen(config.PORT, "0.0.0.0");
    server.once("listening", () => resolve(server));
    server.once("error", reject);
  });
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
    setTimeout(() => server.closeAllConnections(), SHUTDOWN_GRACE_MS).unref();
  });
}

function shutDownOnSignal(server: Server, worker: WorkerHandle | undefined): void {
  let isShuttingDown = false;
  const shutDown = async (signal: string): Promise<void> => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    log.info("shutting_down", { signal });
    try {
      await Promise.all([worker?.stop(), closeServer(server)]);
      await disconnect();
    } catch (err) {
      log.error("shutdown_failed", { kind: errorKind(err) });
      process.exitCode = 1;
    }
  };
  process.on("SIGTERM", () => void shutDown("SIGTERM"));
  process.on("SIGINT", () => void shutDown("SIGINT"));
}

async function main(): Promise<void> {
  const server = await listen();
  log.info("listening", { port: config.PORT, aiProvider: config.AI_PROVIDER });

  const worker = config.WORKER_ENABLED ? startWorker() : undefined;
  shutDownOnSignal(server, worker);
}

main().catch(async (err) => {
  log.error("startup_failed", { kind: errorKind(err) });
  await disconnect().catch(() => {});
  process.exit(1);
});
