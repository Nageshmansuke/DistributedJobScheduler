import type { Prisma } from "@prisma/client";
import { prisma } from "../config/prisma.js";

const include = {
  job: { select: { id: true, status: true, handler: true, attempts: true, maxAttempts: true } },
  queue: { select: { id: true, name: true, projectId: true } },
} satisfies Prisma.DeadLetterJobInclude;

export const deadLetterRepository = {
  findById(id: string) {
    return prisma.deadLetterJob.findUnique({ where: { id }, include });
  },

  list(where: Prisma.DeadLetterJobWhereInput, skip: number, take: number) {
    return prisma.deadLetterJob.findMany({
      where,
      include,
      orderBy: { createdAt: "desc" },
      skip,
      take,
    });
  },

  count(where: Prisma.DeadLetterJobWhereInput) {
    return prisma.deadLetterJob.count({ where });
  },
};
