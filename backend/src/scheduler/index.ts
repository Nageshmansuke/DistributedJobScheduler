import { env } from "../config/env.js";
import { prisma } from "../config/prisma.js";
import { createLogger } from "../utils/logger.js";
import { SchedulerProcess } from "./scheduler-process.js";

const log = createLogger("scheduler");

async function main(): Promise<void> {
  const scheduler = new SchedulerProcess();

  const stop = async (signal: string) => {
    log.info({ signal }, "Scheduler received shutdown signal");
    await scheduler.shutdown();
    await prisma.$disconnect();
    process.exit(0);
  };

  process.on("SIGTERM", () => {
    void stop("SIGTERM");
  });
  process.on("SIGINT", () => {
    void stop("SIGINT");
  });

  await scheduler.start(env.SCHEDULER_POLL_INTERVAL_MS);
}

void main().catch(async (error) => {
  log.error({ err: error }, "Scheduler failed to start");
  await prisma.$disconnect();
  process.exit(1);
});
