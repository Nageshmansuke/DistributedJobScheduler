import type { Prisma, QueueStatus } from "@prisma/client";
import { prisma } from "../config/prisma.js";

const queueInclude = {
  retryPolicy: true,
  project: { select: { id: true, organizationId: true, name: true, slug: true } },
} satisfies Prisma.QueueInclude;

export const queueRepository = {
  createWithPolicy(
    queue: Prisma.QueueUncheckedCreateInput,
    retryPolicy: Omit<Prisma.RetryPolicyUncheckedCreateInput, "queueId">,
  ) {
    return prisma.$transaction(async (tx) => {
      const created = await tx.queue.create({ data: queue });
      const policy = await tx.retryPolicy.create({
        data: { ...retryPolicy, queueId: created.id },
      });
      return { ...created, retryPolicy: policy };
    });
  },

  findById(id: string) {
    return prisma.queue.findUnique({
      where: { id },
      include: queueInclude,
    });
  },

  findByProjectName(projectId: string, name: string) {
    return prisma.queue.findUnique({
      where: { projectId_name: { projectId, name } },
    });
  },

  list(where: Prisma.QueueWhereInput, skip: number, take: number) {
    return prisma.queue.findMany({
      where,
      include: { retryPolicy: true },
      orderBy: { createdAt: "desc" },
      skip,
      take,
    });
  },

  count(where: Prisma.QueueWhereInput) {
    return prisma.queue.count({ where });
  },

  update(id: string, data: Prisma.QueueUncheckedUpdateInput) {
    return prisma.queue.update({
      where: { id },
      data,
      include: queueInclude,
    });
  },

  updateStatus(id: string, status: QueueStatus) {
    return prisma.queue.update({
      where: { id },
      data: { status },
      include: queueInclude,
    });
  },

  updateRetryPolicy(queueId: string, data: Prisma.RetryPolicyUncheckedUpdateInput) {
    return prisma.retryPolicy.update({
      where: { queueId },
      data,
    });
  },

  countJobsByStatus(queueId: string) {
    return prisma.job.groupBy({
      by: ["status"],
      where: { queueId },
      _count: { _all: true },
    });
  },
};
