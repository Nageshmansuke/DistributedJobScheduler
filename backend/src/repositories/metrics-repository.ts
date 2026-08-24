import { prisma } from "../config/prisma.js";

export const metricsRepository = {
  countJobsByStatus(projectId: string) {
    return prisma.job.groupBy({
      by: ["status"],
      where: { queue: { projectId } },
      _count: { _all: true },
    });
  },

  countQueuesByStatus(projectId: string) {
    return prisma.queue.groupBy({
      by: ["status"],
      where: { projectId },
      _count: { _all: true },
    });
  },

  countDeadLettersByStatus(projectId: string) {
    return prisma.deadLetterJob.groupBy({
      by: ["status"],
      where: { queue: { projectId } },
      _count: { _all: true },
    });
  },

  listWorkerLiveness(projectId: string) {
    return prisma.worker.findMany({
      where: { projectId },
      select: { status: true, lastHeartbeatAt: true },
    });
  },

  countSettledWithRetry(projectId: string) {
    return prisma.job.count({
      where: {
        queue: { projectId },
        attempts: { gt: 1 },
        status: { in: ["COMPLETED", "DEAD_LETTER", "CANCELLED", "SKIPPED"] },
      },
    });
  },

  countJobsByQueueAndStatus(projectId: string) {
    return prisma.job.groupBy({
      by: ["queueId", "status"],
      where: { queue: { projectId } },
      _count: { _all: true },
    });
  },

  countSettledWithRetryByQueue(projectId: string) {
    return prisma.job.groupBy({
      by: ["queueId"],
      where: {
        queue: { projectId },
        attempts: { gt: 1 },
        status: { in: ["COMPLETED", "DEAD_LETTER", "CANCELLED", "SKIPPED"] },
      },
      _count: { _all: true },
    });
  },

  listQueueNames(projectId: string) {
    return prisma.queue.findMany({
      where: { projectId },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    });
  },

  countExecutionsByFailureCategory(projectId: string) {
    return prisma.jobExecution.groupBy({
      by: ["failureCategory"],
      where: {
        job: { queue: { projectId } },
        failureCategory: { not: null },
      },
      _count: { _all: true },
    });
  },
};
