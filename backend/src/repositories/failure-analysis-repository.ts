import type { Prisma } from "@prisma/client";
import { prisma } from "../config/prisma.js";

export const failureAnalysisRepository = {
  create(data: Prisma.FailureAnalysisUncheckedCreateInput) {
    return prisma.failureAnalysis.create({ data });
  },

  latestForJob(jobId: string) {
    return prisma.failureAnalysis.findFirst({
      where: { jobId },
      orderBy: { createdAt: "desc" },
    });
  },
};
