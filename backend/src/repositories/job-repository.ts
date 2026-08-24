import type { Prisma } from "@prisma/client";
import { prisma } from "../config/prisma.js";

export const jobRepository = {
  create(data: Prisma.JobUncheckedCreateInput) {
    return prisma.job.create({ data });
  },

  createMany(data: Prisma.JobUncheckedCreateInput[]) {
    return prisma.$transaction(data.map((item) => prisma.job.create({ data: item })));
  },

  findById(id: string) {
    return prisma.job.findUnique({
      where: { id },
      include: {
        queue: { select: { id: true, name: true, projectId: true } },
        batch: true,
        executions: { orderBy: { attempt: "asc" } },
        logs: { orderBy: { createdAt: "asc" } },
        deadLetter: true,
      },
    });
  },

  findByIdempotencyKey(queueId: string, idempotencyKey: string) {
    return prisma.job.findUnique({
      where: { queueId_idempotencyKey: { queueId, idempotencyKey } },
    });
  },

  list(where: Prisma.JobWhereInput, skip: number, take: number) {
    return prisma.job.findMany({
      where,
      include: { queue: { select: { id: true, name: true } } },
      orderBy: { createdAt: "desc" },
      skip,
      take,
    });
  },

  count(where: Prisma.JobWhereInput) {
    return prisma.job.count({ where });
  },

  updateStatus(id: string, status: Prisma.JobUncheckedUpdateInput["status"]) {
    return prisma.job.update({ where: { id }, data: { status } });
  },
};
