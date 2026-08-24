import type { Prisma } from "@prisma/client";
import { prisma } from "../config/prisma.js";

export const scheduledJobRepository = {
  create(data: Prisma.ScheduledJobUncheckedCreateInput) {
    return prisma.scheduledJob.create({ data });
  },

  findById(id: string) {
    return prisma.scheduledJob.findUnique({
      where: { id },
      include: { queue: { select: { id: true, name: true, projectId: true } } },
    });
  },
};
