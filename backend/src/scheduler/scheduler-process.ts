import { env } from "../config/env.js";
import { schedulerService } from "../services/scheduler-service.js";
import { createLogger } from "../utils/logger.js";

export class SchedulerProcess {
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;
  private stopping = false;
  private ticks = 0;
  private log = createLogger("scheduler");

  get tickCount(): number {
    return this.ticks;
  }

  async start(pollIntervalMs = env.SCHEDULER_POLL_INTERVAL_MS): Promise<void> {
    await this.tickOnce();
    this.timer = setInterval(() => {
      void this.tickOnce();
    }, pollIntervalMs);
    this.log.info({ pollIntervalMs }, "Scheduler started");
  }

  async tickOnce() {
    if (this.stopping || this.ticking) {
      return { promoted: 0, expanded: 0, reclaimedJobs: 0, staleWorkers: 0 };
    }
    this.ticking = true;
    try {
      const result = await schedulerService.tick();
      this.ticks += 1;
      this.log.info(result, "Scheduler tick");
      return result;
    } finally {
      this.ticking = false;
    }
  }

  async shutdown(): Promise<void> {
    this.stopping = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.log.info("Scheduler stopped");
  }
}
