import type { Prisma } from "@prisma/client";
import { prisma } from "../config/prisma.js";

export const projectRepository = {
  create(data: Prisma.ProjectUncheckedCreateInput) {
    return prisma.project.create({ data });
  },

  findById(id: string) {
    return prisma.project.findUnique({ where: { id } });
  },

  findByOrgSlug(organizationId: string, slug: string) {
    return prisma.project.findUnique({
      where: { organizationId_slug: { organizationId, slug } },
    });
  },

  list(where: Prisma.ProjectWhereInput, skip: number, take: number) {
    return prisma.project.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip,
      take,
    });
  },

  count(where: Prisma.ProjectWhereInput) {
    return prisma.project.count({ where });
  },
};
