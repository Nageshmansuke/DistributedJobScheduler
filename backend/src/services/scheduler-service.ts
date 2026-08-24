import type { FailureCategory, Prisma } from "@prisma/client";
import { env } from "../config/env.js";
import { prisma } from "../config/prisma.js";
import { assertTransition } from "../jobs/state-machine.js";
import { nextCronRunAt } from "../utils/cron.js";
import { applyRetryOrDeadLetter } from "./job-failure-outcome.js";
import { propagateDependencyEffects } from "./dependency-service.js";

type IdRow = { id: string };

const BATCH = 50;

async function promoteDueJobs(): Promise<number> {
  return prisma.$transaction(async (tx) => {
    const due = await tx.$queryRaw<IdRow[]>`
      SELECT id::text AS id
      FROM jobs
      WHERE status = 'SCHEDULED'::"JobStatus"
        AND available_at <= NOW()
      ORDER BY available_at ASC, created_at ASC
      LIMIT ${BATCH}
      FOR UPDATE SKIP LOCKED
    `;

    for (const row of due) {
      const job = await tx.job.findUnique({ where: { id: row.id } });
      if (!job || job.status !== "SCHEDULED") {
        continue;
      }
      assertTransition("SCHEDULED", "QUEUED");
      await tx.job.update({
        where: { id: job.id },
        data: { status: "QUEUED" },
      });
      await tx.jobLog.create({
        data: {
          jobId: job.id,
          level: "INFO",
          event: "promoted",
          message: "Scheduled job promoted to QUEUED",
        },
      });
    }
    return due.length;
  });
}

async function expandOneSchedule(tx: Prisma.TransactionClient, scheduleId: string): Promise<boolean> {
  const schedule = await tx.scheduledJob.findUnique({ where: { id: scheduleId } });
  if (!schedule || !schedule.enabled || !schedule.nextRunAt || schedule.nextRunAt > new Date()) {
    return false;
  }

  const policy = await tx.retryPolicy.findUnique({ where: { queueId: schedule.queueId } });
  await tx.job.create({
    data: {
      queueId: schedule.queueId,
      scheduledJobId: schedule.id,
      createdById: schedule.createdById,
      kind: "RECURRING",
      handler: schedule.handler,
          payload: schedule.payload as Prisma.InputJsonValue,
      status: "QUEUED",
      priority: schedule.priority,
      attempts: 0,
      maxAttempts: policy?.maxAttempts ?? 3,
      availableAt: new Date(),
      timeoutMs: schedule.timeoutMs,
    },
  });

  const now = new Date();
  if (schedule.kind === "ONCE" || !schedule.cronExpression) {
    await tx.scheduledJob.update({
      where: { id: schedule.id },
      data: { lastRunAt: now, nextRunAt: null, enabled: false },
    });
    return true;
  }

  await tx.scheduledJob.update({
    where: { id: schedule.id },
    data: {
      lastRunAt: now,
      nextRunAt: nextCronRunAt(schedule.cronExpression, schedule.timezone, now),
    },
  });
  return true;
}

async function expandDueSchedules(): Promise<number> {
  return prisma.$transaction(async (tx) => {
    const due = await tx.$queryRaw<IdRow[]>`
      SELECT id::text AS id
      FROM scheduled_jobs
      WHERE enabled = true
        AND next_run_at IS NOT NULL
        AND next_run_at <= NOW()
      ORDER BY next_run_at ASC
      LIMIT ${BATCH}
      FOR UPDATE SKIP LOCKED
    `;

    let expanded = 0;
    for (const row of due) {
      if (await expandOneSchedule(tx, row.id)) {
        expanded += 1;
      }
    }
    return expanded;
  });
}

type RecoveryReason = "TIMEOUT" | "STALE_WORKER";

function heartbeatCutoff(): Date {
  return new Date(Date.now() - env.HEARTBEAT_TIMEOUT_MS);
}

function classifyStale(
  job: {
    status: string;
    startedAt: Date | null;
    timeoutMs: number;
    workerId: string | null;
  },
  worker: { status: string; lastHeartbeatAt: Date | null } | null,
  cutoff: Date,
): RecoveryReason | null {
  const workerStale =
    !job.workerId ||
    !worker ||
    worker.status === "OFFLINE" ||
    worker.status === "FAILED" ||
    !worker.lastHeartbeatAt ||
    worker.lastHeartbeatAt < cutoff;

  const timedOut =
    job.status === "RUNNING" &&
    job.startedAt !== null &&
    Date.now() - job.startedAt.getTime() > job.timeoutMs;

  if (timedOut) {
    return "TIMEOUT";
  }
  if (workerStale) {
    return "STALE_WORKER";
  }
  return null;
}

async function writeRecoveryLog(
  tx: Prisma.TransactionClient,
  input: {
    jobId: string;
    executionId?: string;
    workerId: string | null;
    event: string;
    message: string;
    reason: RecoveryReason;
  },
) {
  await tx.jobLog.create({
    data: {
      jobId: input.jobId,
      workerId: input.workerId,
      executionId: input.executionId,
      level: input.event === "JOB_MOVED_TO_DLQ" ? "ERROR" : "WARN",
      event: input.event,
      message: input.message,
      metadata: {
        jobId: input.jobId,
        executionId: input.executionId ?? null,
        workerId: input.workerId,
        reason: input.reason,
        timestamp: new Date().toISOString(),
      },
    },
  });
}

async function reclaimJob(tx: Prisma.TransactionClient, jobId: string): Promise<boolean> {
  const job = await tx.job.findUnique({ where: { id: jobId } });
  if (!job || (job.status !== "CLAIMED" && job.status !== "RUNNING")) {
    return false;
  }

  const worker = job.workerId ? await tx.worker.findUnique({ where: { id: job.workerId } }) : null;
  const reason = classifyStale(job, worker, heartbeatCutoff());
  if (!reason) {
    return false;
  }

  const execution = await tx.jobExecution.findFirst({
    where: { jobId: job.id, status: "STARTED" },
    orderBy: { attempt: "desc" },
  });

  await writeRecoveryLog(tx, {
    jobId: job.id,
    executionId: execution?.id,
    workerId: job.workerId,
    event: reason === "TIMEOUT" ? "JOB_EXECUTION_TIMEOUT" : "JOB_STALE_DETECTED",
    message:
      reason === "TIMEOUT"
        ? `Execution exceeded timeout of ${job.timeoutMs}ms`
        : "Worker heartbeat is stale or the worker is unreachable",
    reason,
  });
  await writeRecoveryLog(tx, {
    jobId: job.id,
    executionId: execution?.id,
    workerId: job.workerId,
    event: "JOB_RECOVERY_STARTED",
    message: "Recovering stale execution",
    reason,
  });

  if (job.status === "CLAIMED") {
    assertTransition("CLAIMED", "QUEUED");
    await tx.job.update({
      where: { id: job.id },
      data: {
        status: "QUEUED",
        workerId: null,
        claimedAt: null,
        leaseToken: null,
        attempts: Math.max(0, job.attempts - 1),
        availableAt: new Date(),
      },
    });
    if (execution) {
      await tx.jobExecution.update({
        where: { id: execution.id },
        data: {
          status: "CANCELLED",
          finishedAt: new Date(),
          error: "Worker lease expired before the handler started",
        },
      });
    }
    await writeRecoveryLog(tx, {
      jobId: job.id,
      executionId: execution?.id,
      workerId: job.workerId,
      event: "JOB_REQUEUED",
      message: "Orphan CLAIMED job requeued",
      reason,
    });
    if (job.workerId && worker && worker.status !== "OFFLINE" && worker.status !== "FAILED") {
      const nextCount = Math.max(0, worker.activeJobCount - 1);
      await tx.worker.update({
        where: { id: job.workerId },
        data: {
          activeJobCount: nextCount,
          status: worker.status === "DRAINING" ? worker.status : nextCount > 0 ? "BUSY" : "ACTIVE",
        },
      });
    }
    return true;
  }

  assertTransition("RUNNING", "FAILED");
  const error =
    reason === "TIMEOUT"
      ? `Handler exceeded timeout of ${job.timeoutMs}ms (recovered by scheduler)`
      : "Worker lease expired while the job was running";
  const category: FailureCategory = reason === "TIMEOUT" ? "TIMEOUT" : "UNKNOWN";
  const finishedAt = new Date();
  await tx.job.update({
    where: { id: job.id },
    data: {
      status: "FAILED",
      completedAt: finishedAt,
      lastError: error,
      failureCategory: category,
      leaseToken: null,
    },
  });
  if (execution) {
    await tx.jobExecution.update({
      where: { id: execution.id },
      data: {
        status: reason === "TIMEOUT" ? "TIMED_OUT" : "FAILED",
        finishedAt,
        durationMs: job.startedAt ? Math.max(0, finishedAt.getTime() - job.startedAt.getTime()) : 0,
        error,
        failureCategory: category,
      },
    });
  }
  if (job.batchId) {
    await tx.batch.update({
      where: { id: job.batchId },
      data: {
        running: { decrement: 1 },
        queued: { increment: job.attempts < job.maxAttempts ? 1 : 0 },
        failed: { increment: job.attempts < job.maxAttempts ? 0 : 1 },
      },
    });
  }
  if (job.workerId && worker && worker.status !== "OFFLINE" && worker.status !== "FAILED") {
    const nextCount = Math.max(0, worker.activeJobCount - 1);
    await tx.worker.update({
      where: { id: job.workerId },
      data: {
        activeJobCount: nextCount,
        failedJobCount: { increment: 1 },
        status: worker.status === "DRAINING" ? worker.status : nextCount > 0 ? "BUSY" : "ACTIVE",
      },
    });
  }

  await applyRetryOrDeadLetter(tx, {
    job: { ...job, status: "FAILED", lastError: error, failureCategory: category },
    executionId: execution?.id,
    workerId: job.workerId,
    error,
    failureCategory: category,
  });

  const after = await tx.job.findUnique({ where: { id: job.id }, select: { status: true } });
  await writeRecoveryLog(tx, {
    jobId: job.id,
    executionId: execution?.id,
    workerId: job.workerId,
    event: after?.status === "DEAD_LETTER" ? "JOB_MOVED_TO_DLQ" : "JOB_REQUEUED",
    message: after?.status === "DEAD_LETTER" ? "Recovered job moved to dead letter" : "Recovered job requeued for retry",
    reason,
  });

  await propagateDependencyEffects(tx, job.id);
  return true;
}

async function reclaimOrphans(): Promise<{ jobs: number; workers: number }> {
  const cutoff = heartbeatCutoff();

  const jobs = await prisma.$transaction(async (tx) => {
    const orphans = await tx.$queryRaw<IdRow[]>`
      SELECT j.id::text AS id
      FROM jobs j
      LEFT JOIN workers w ON w.id = j.worker_id
      WHERE j.status IN ('CLAIMED'::"JobStatus", 'RUNNING'::"JobStatus")
        AND (
          j.worker_id IS NULL
          OR w.status IN ('OFFLINE'::"WorkerStatus", 'FAILED'::"WorkerStatus")
          OR w.last_heartbeat_at IS NULL
          OR w.last_heartbeat_at < ${cutoff}
          OR (
            j.status = 'RUNNING'::"JobStatus"
            AND j.started_at IS NOT NULL
            AND j.started_at + (j.timeout_ms * INTERVAL '1 millisecond') < NOW()
          )
        )
      ORDER BY j.updated_at ASC
      LIMIT ${BATCH}
      FOR UPDATE OF j SKIP LOCKED
    `;

    let count = 0;
    for (const row of orphans) {
      if (await reclaimJob(tx, row.id)) {
        count += 1;
      }
    }
    return count;
  });

  const staleWorkers = await prisma.worker.findMany({
    where: {
      status: { notIn: ["OFFLINE", "FAILED"] },
      OR: [{ lastHeartbeatAt: null }, { lastHeartbeatAt: { lt: cutoff } }],
    },
    select: { id: true },
  });

  if (staleWorkers.length > 0) {
    await prisma.worker.updateMany({
      where: { id: { in: staleWorkers.map((worker) => worker.id) } },
      data: {
        status: "OFFLINE",
        stoppedAt: new Date(),
        activeJobCount: 0,
      },
    });
  }

  return { jobs, workers: staleWorkers.length };
}

export const schedulerService = {
  async tick(): Promise<{ promoted: number; expanded: number; reclaimedJobs: number; staleWorkers: number }> {
    const promoted = await promoteDueJobs();
    const expanded = await expandDueSchedules();
    const reclaimed = await reclaimOrphans();
    return {
      promoted,
      expanded,
      reclaimedJobs: reclaimed.jobs,
      staleWorkers: reclaimed.workers,
    };
  },
};
