import type { Prisma, WorkerStatus } from "@prisma/client";
import { prisma } from "../config/prisma.js";

export const workerRepository = {
  findById(id: string) {
    return prisma.worker.findUnique({ where: { id } });
  },

  findByProjectName(projectId: string, name: string) {
    return prisma.worker.findUnique({
      where: { projectId_name: { projectId, name } },
    });
  },

  create(data: Prisma.WorkerUncheckedCreateInput) {
    return prisma.worker.create({ data });
  },

  update(id: string, data: Prisma.WorkerUncheckedUpdateInput) {
    return prisma.worker.update({ where: { id }, data });
  },

  list(where: Prisma.WorkerWhereInput, skip: number, take: number) {
    return prisma.worker.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip,
      take,
    });
  },

  count(where: Prisma.WorkerWhereInput) {
    return prisma.worker.count({ where });
  },

  listHeartbeats(workerId: string, take: number) {
    return prisma.workerHeartbeat.findMany({
      where: { workerId },
      orderBy: { recordedAt: "desc" },
      take,
    });
  },

  recordHeartbeat(data: {
    workerId: string;
    status: WorkerStatus;
    activeJobCount: number;
    processedJobCount: number;
    metadata?: Prisma.InputJsonValue;
  }) {
    return prisma.workerHeartbeat.create({ data });
  },

  countEligibleJobs(projectId: string) {
    return prisma.job.count({
      where: {
        status: "QUEUED",
        availableAt: { lte: new Date() },
        queue: {
          projectId,
          status: "ACTIVE",
        },
      },
    });
  },
};
