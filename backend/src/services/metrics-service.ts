import {
  DeadLetterStatus,
  FailureCategory,
  JobStatus,
  QueueStatus,
  WorkerStatus,
} from "@prisma/client";
import { computeReliabilityScores, SCORE_FORMULAS } from "../reliability/scores.js";
import { metricsRepository } from "../repositories/metrics-repository.js";
import { classifyWorkerHealth, workerHealthThresholds, type WorkerHealth } from "../workers/health.js";
import { requireProjectAccess } from "./access-service.js";

function zeroCounts<T extends string>(keys: readonly T[]): Record<T, number> {
  return Object.fromEntries(keys.map((key) => [key, 0])) as Record<T, number>;
}

function fillCounts<T extends string>(
  keys: readonly T[],
  rows: Array<{ status: T; _count: { _all: number } }>,
): Record<T, number> {
  const counts = zeroCounts(keys);
  for (const row of rows) {
    counts[row.status] = row._count._all;
  }
  return counts;
}

const JOB_STATUSES = Object.values(JobStatus);
const QUEUE_STATUSES = Object.values(QueueStatus);
const WORKER_STATUSES = Object.values(WorkerStatus);
const DEAD_LETTER_STATUSES = Object.values(DeadLetterStatus);
const FAILURE_CATEGORIES = Object.values(FailureCategory);
const HEALTH_KEYS = ["HEALTHY", "DEGRADED", "UNHEALTHY"] as const satisfies readonly WorkerHealth[];

export const metricsService = {
  async getProject(userId: string, projectId: string) {
    await requireProjectAccess(userId, projectId, "MEMBER");
    const now = new Date();
    const thresholds = workerHealthThresholds();

    const [
      jobRows,
      queueRows,
      deadLetterRows,
      workers,
      settledWithRetry,
      queueJobRows,
      queueRetryRows,
      queueNames,
      failureRows,
    ] = await Promise.all([
      metricsRepository.countJobsByStatus(projectId),
      metricsRepository.countQueuesByStatus(projectId),
      metricsRepository.countDeadLettersByStatus(projectId),
      metricsRepository.listWorkerLiveness(projectId),
      metricsRepository.countSettledWithRetry(projectId),
      metricsRepository.countJobsByQueueAndStatus(projectId),
      metricsRepository.countSettledWithRetryByQueue(projectId),
      metricsRepository.listQueueNames(projectId),
      metricsRepository.countExecutionsByFailureCategory(projectId),
    ]);

    const byStatus = zeroCounts(WORKER_STATUSES);
    const byHealth = zeroCounts(HEALTH_KEYS);
    for (const worker of workers) {
      byStatus[worker.status] += 1;
      byHealth[classifyWorkerHealth(worker, now, thresholds).health] += 1;
    }

    const jobs = fillCounts(JOB_STATUSES, jobRows);
    const scores = computeReliabilityScores({
      completed: jobs.COMPLETED,
      deadLetter: jobs.DEAD_LETTER,
      cancelled: jobs.CANCELLED + (jobs.SKIPPED ?? 0),
      settledWithRetry,
      healthyWorkers: byHealth.HEALTHY,
      degradedWorkers: byHealth.DEGRADED,
      unhealthyWorkers: byHealth.UNHEALTHY,
    });

    const jobsByQueue = new Map<string, Record<JobStatus, number>>();
    for (const row of queueJobRows) {
      const current = jobsByQueue.get(row.queueId) ?? zeroCounts(JOB_STATUSES);
      current[row.status] = row._count._all;
      jobsByQueue.set(row.queueId, current);
    }
    const retryByQueue = new Map(queueRetryRows.map((row) => [row.queueId, row._count._all]));

    const queueScores = queueNames.map((queue) => {
      const counts = jobsByQueue.get(queue.id) ?? zeroCounts(JOB_STATUSES);
      return {
        queueId: queue.id,
        name: queue.name,
        ...computeReliabilityScores({
          completed: counts.COMPLETED,
          deadLetter: counts.DEAD_LETTER,
          cancelled: (counts.CANCELLED ?? 0) + (counts.SKIPPED ?? 0),
          settledWithRetry: retryByQueue.get(queue.id) ?? 0,
          healthyWorkers: 0,
          degradedWorkers: 0,
          unhealthyWorkers: 0,
        }),
      };
    });

    const failures = zeroCounts(FAILURE_CATEGORIES);
    for (const row of failureRows) {
      if (row.failureCategory) {
        failures[row.failureCategory] = row._count._all;
      }
    }

    return {
      projectId,
      generatedAt: now.toISOString(),
      jobs,
      queues: fillCounts(QUEUE_STATUSES, queueRows),
      deadLetter: fillCounts(DEAD_LETTER_STATUSES, deadLetterRows),
      workers: { byStatus, byHealth },
      failures,
      scores,
      queueScores,
      formulas: SCORE_FORMULAS,
      thresholds,
    };
  },
};
