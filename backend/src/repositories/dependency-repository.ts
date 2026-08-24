import type { Prisma } from "@prisma/client";
import { prisma } from "../config/prisma.js";

export const dependencyRepository = {
  create(data: Prisma.JobDependencyUncheckedCreateInput) {
    return prisma.jobDependency.create({
      data,
      include: {
        dependsOnJob: { select: { id: true, handler: true, status: true, queueId: true } },
        job: { select: { id: true, handler: true, status: true, queueId: true } },
      },
    });
  },

  findById(id: string) {
    return prisma.jobDependency.findUnique({
      where: { id },
      include: {
        dependsOnJob: { select: { id: true, handler: true, status: true, queueId: true } },
        job: { select: { id: true, handler: true, status: true, queueId: true } },
      },
    });
  },

  listForJob(jobId: string) {
    return prisma.jobDependency.findMany({
      where: { jobId },
      include: {
        dependsOnJob: { select: { id: true, handler: true, status: true, queueId: true } },
      },
      orderBy: { createdAt: "asc" },
    });
  },

  listDependents(dependsOnJobId: string) {
    return prisma.jobDependency.findMany({
      where: { dependsOnJobId },
      include: {
        job: { select: { id: true, handler: true, status: true, queueId: true } },
      },
      orderBy: { createdAt: "asc" },
    });
  },

  delete(id: string) {
    return prisma.jobDependency.delete({ where: { id } });
  },
};
