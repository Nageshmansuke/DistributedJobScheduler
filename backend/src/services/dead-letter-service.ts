import type { DeadLetterStatus, Prisma } from "@prisma/client";
import { prisma } from "../config/prisma.js";
import { assertTransition } from "../jobs/state-machine.js";
import { organizationRepository } from "../repositories/organization-repository.js";
import { deadLetterRepository } from "../repositories/dead-letter-repository.js";
import { conflict, notFound } from "../utils/errors.js";
import { paginationArgs, toPage, type PageQuery } from "../utils/pagination.js";
import { requireQueueAccess } from "./access-service.js";

async function requireDeadLetterAccess(
  userId: string,
  deadLetterId: string,
  minimum: "MEMBER" | "MANAGER",
) {
  const item = await deadLetterRepository.findById(deadLetterId);
  if (!item) {
    throw notFound("DEAD_LETTER_NOT_FOUND", "Dead-letter job was not found");
  }
  await requireQueueAccess(userId, item.queueId, minimum);
  return item;
}

export const deadLetterService = {
  async list(
    userId: string,
    query: PageQuery & { queueId?: string; status?: DeadLetterStatus },
  ) {
    if (query.queueId) {
      await requireQueueAccess(userId, query.queueId, "MEMBER");
    }

    const organizationIds = (await organizationRepository.listOrganizationIdsForUser(userId)).map(
      (row) => row.organizationId,
    );
    if (organizationIds.length === 0) {
      return toPage([], 0, query);
    }

    const where: Prisma.DeadLetterJobWhereInput = {
      AND: [
        query.queueId
          ? { queueId: query.queueId }
          : { queue: { project: { organizationId: { in: organizationIds } } } },
        query.status ? { status: query.status } : {},
      ],
    };
    const { skip, take } = paginationArgs(query);
    const [items, total] = await Promise.all([
      deadLetterRepository.list(where, skip, take),
      deadLetterRepository.count(where),
    ]);
    return toPage(items, total, query);
  },

  async getById(userId: string, deadLetterId: string) {
    return requireDeadLetterAccess(userId, deadLetterId, "MEMBER");
  },

  async replay(userId: string, deadLetterId: string) {
    const item = await requireDeadLetterAccess(userId, deadLetterId, "MANAGER");
    if (item.status !== "OPEN") {
      throw conflict("DEAD_LETTER_NOT_OPEN", "Only OPEN dead-letter jobs can be replayed");
    }

    return prisma.$transaction(async (tx) => {
      const job = await tx.job.findUnique({ where: { id: item.jobId } });
      if (!job || job.status !== "DEAD_LETTER") {
        throw conflict("DEAD_LETTER_NOT_REPLAYABLE", "The job is not in DEAD_LETTER");
      }

      assertTransition("DEAD_LETTER", "QUEUED");
      const replayedJob = await tx.job.update({
        where: { id: job.id },
        data: {
          status: "QUEUED",
          attempts: 0,
          availableAt: new Date(),
          workerId: null,
          claimedAt: null,
          startedAt: null,
          completedAt: null,
        },
      });

      if (job.batchId) {
        await tx.batch.update({
          where: { id: job.batchId },
          data: {
            failed: { decrement: 1 },
            queued: { increment: 1 },
          },
        });
      }

      const deadLetter = await tx.deadLetterJob.update({
        where: { id: item.id },
        data: { status: "REPLAYED" },
        include: {
          job: { select: { id: true, status: true, handler: true, attempts: true, maxAttempts: true } },
          queue: { select: { id: true, name: true, projectId: true } },
        },
      });

      await tx.jobLog.create({
        data: {
          jobId: job.id,
          level: "INFO",
          event: "replayed",
          message: "Dead-letter job replayed to QUEUED",
        },
      });

      return { deadLetter, job: replayedJob };
    });
  },

  async discard(userId: string, deadLetterId: string) {
    const item = await requireDeadLetterAccess(userId, deadLetterId, "MANAGER");
    if (item.status !== "OPEN") {
      throw conflict("DEAD_LETTER_NOT_OPEN", "Only OPEN dead-letter jobs can be discarded");
    }

    return prisma.$transaction(async (tx) => {
      const deadLetter = await tx.deadLetterJob.update({
        where: { id: item.id },
        data: { status: "DISCARDED" },
        include: {
          job: { select: { id: true, status: true, handler: true, attempts: true, maxAttempts: true } },
          queue: { select: { id: true, name: true, projectId: true } },
        },
      });
      await tx.jobLog.create({
        data: {
          jobId: item.jobId,
          level: "INFO",
          event: "discarded",
          message: "Dead-letter job discarded",
        },
      });
      return deadLetter;
    });
  },
};
