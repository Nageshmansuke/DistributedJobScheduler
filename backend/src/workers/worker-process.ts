import type { ClaimedJob } from "../services/job-claim-service.js";
import { jobClaimService } from "../services/job-claim-service.js";
import { jobExecutionService } from "../services/job-execution-service.js";
import { workerRuntimeService } from "../services/worker-runtime-service.js";
import { workerRepository } from "../repositories/worker-repository.js";
import { createLogger } from "../utils/logger.js";

export type WorkerProcessOptions = {
  projectId: string;
  name: string;
  pollIntervalMs: number;
  heartbeatIntervalMs: number;
  workerConcurrency?: number;
};

export class WorkerProcess {
  private workerId: string | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private shuttingDown = false;
  private pollInFlight = false;
  private pollCount = 0;
  private claimedIds: string[] = [];
  private readonly inFlight = new Set<Promise<void>>();
  private log = createLogger("worker");
  private readonly workerConcurrency: number;

  constructor(private readonly options: WorkerProcessOptions) {
    this.workerConcurrency = options.workerConcurrency ?? 4;
  }

  get id(): string | null {
    return this.workerId;
  }

  get polls(): number {
    return this.pollCount;
  }

  get claimedJobIds(): string[] {
    return [...this.claimedIds];
  }

  async start(): Promise<void> {
    const worker = await workerRuntimeService.register({
      projectId: this.options.projectId,
      name: this.options.name,
    });
    this.workerId = worker.id;
    this.log = createLogger("worker", { workerId: worker.id, workerName: worker.name });
    await workerRuntimeService.markActive(worker.id);
    this.log.info({ projectId: this.options.projectId }, "Worker registered");

    await this.pollOnce();
    await this.beat();

    this.pollTimer = setInterval(() => {
      void this.pollOnce();
    }, this.options.pollIntervalMs);
    this.heartbeatTimer = setInterval(() => {
      void this.beat();
    }, this.options.heartbeatIntervalMs);
  }

  async pollOnce(): Promise<number> {
    if (this.shuttingDown || !this.workerId || this.pollInFlight) {
      return 0;
    }
    this.pollInFlight = true;
    try {
      let claimed = 0;
      while (!this.shuttingDown) {
        const worker = await workerRepository.findById(this.workerId);
        if (!worker || worker.activeJobCount >= this.workerConcurrency) {
          break;
        }
        const job = await jobClaimService.claimNext(this.options.projectId, this.workerId);
        if (!job) {
          break;
        }
        this.claimedIds.push(job.id);
        claimed += 1;
        this.log.info({ jobId: job.id, queueId: job.queueId }, "Claimed job");
        this.track(this.executeClaimed(job));
      }
      this.pollCount += 1;
      this.log.info({ claimed, pollCount: this.pollCount }, "Poll finished");
      return claimed;
    } finally {
      this.pollInFlight = false;
    }
  }

  async shutdown(): Promise<void> {
    if (this.shuttingDown) {
      return;
    }
    this.shuttingDown = true;
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (!this.workerId) {
      return;
    }
    await workerRuntimeService.markDraining(this.workerId);
    this.log.info({ inFlight: this.inFlight.size }, "Worker draining; waiting for in-flight jobs");
    await Promise.allSettled([...this.inFlight]);
    await workerRuntimeService.markOffline(this.workerId);
    this.log.info("Worker offline");
  }

  private track(task: Promise<void>): void {
    this.inFlight.add(task);
    void task.finally(() => {
      this.inFlight.delete(task);
    });
  }

  private async executeClaimed(claimed: ClaimedJob): Promise<void> {
    try {
      await jobExecutionService.run(claimed);
    } catch (error) {
      this.log.error({ err: error, jobId: claimed.id }, "Execution crashed");
    }
  }

  private async beat(): Promise<void> {
    if (this.shuttingDown || !this.workerId) {
      return;
    }
    const worker = await workerRepository.findById(this.workerId);
    await workerRuntimeService.heartbeat(
      this.workerId,
      (worker?.activeJobCount ?? 0) > 0 ? "BUSY" : "ACTIVE",
    );
  }
}
