import { prisma } from "../config/prisma.js";

export const batchRepository = {
  create(data: {
    queueId: string;
    name?: string;
    total: number;
    queued: number;
  }) {
    return prisma.batch.create({ data });
  },

  findById(id: string) {
    return prisma.batch.findUnique({
      where: { id },
      include: {
        queue: { select: { id: true, name: true, projectId: true } },
        jobs: {
          select: { id: true, status: true, handler: true, createdAt: true },
          orderBy: { createdAt: "asc" },
        },
      },
    });
  },
};
