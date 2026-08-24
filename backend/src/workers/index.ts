import { hostname } from "node:os";
import { env } from "../config/env.js";
import { prisma } from "../config/prisma.js";
import { createLogger } from "../utils/logger.js";
import { WorkerProcess } from "./worker-process.js";

const log = createLogger("worker");

function resolveName(): string {
  return env.WORKER_NAME && env.WORKER_NAME.length > 0
    ? env.WORKER_NAME
    : `worker-${hostname()}-${process.pid}`;
}

async function main(): Promise<void> {
  if (!env.WORKER_PROJECT_ID) {
    log.error("WORKER_PROJECT_ID is required to start a worker");
    process.exit(1);
  }

  const worker = new WorkerProcess({
    projectId: env.WORKER_PROJECT_ID,
    name: resolveName(),
    pollIntervalMs: env.WORKER_POLL_INTERVAL_MS,
    heartbeatIntervalMs: env.HEARTBEAT_INTERVAL_MS,
    workerConcurrency: env.WORKER_CONCURRENCY,
  });

  const stop = async (signal: string) => {
    log.info({ signal }, "Worker received shutdown signal");
    await worker.shutdown();
    await prisma.$disconnect();
    process.exit(0);
  };

  process.on("SIGTERM", () => {
    void stop("SIGTERM");
  });
  process.on("SIGINT", () => {
    void stop("SIGINT");
  });

  await worker.start();
}

void main().catch(async (error) => {
  log.error({ err: error }, "Worker failed to start");
  await prisma.$disconnect();
  process.exit(1);
});
