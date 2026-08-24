import type { OrgRole } from "@prisma/client";
import { prisma } from "../config/prisma.js";

export const organizationRepository = {
  createWithAdmin(name: string, slug: string, adminUserId: string) {
    return prisma.$transaction(async (tx) => {
      const organization = await tx.organization.create({ data: { name, slug } });
      await tx.organizationMember.create({
        data: { organizationId: organization.id, userId: adminUserId, role: "ADMIN" },
      });
      return organization;
    });
  },

  findById(id: string) {
    return prisma.organization.findUnique({ where: { id } });
  },

  findBySlug(slug: string) {
    return prisma.organization.findUnique({ where: { slug } });
  },

  listForUser(userId: string, skip: number, take: number) {
    return prisma.organization.findMany({
      where: { members: { some: { userId } } },
      orderBy: { createdAt: "desc" },
      skip,
      take,
    });
  },

  countForUser(userId: string) {
    return prisma.organization.count({
      where: { members: { some: { userId } } },
    });
  },

  findMembership(organizationId: string, userId: string) {
    return prisma.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId, userId } },
    });
  },

  createMembership(organizationId: string, userId: string, role: OrgRole) {
    return prisma.organizationMember.create({
      data: { organizationId, userId, role },
      include: { user: { select: { id: true, email: true, name: true } } },
    });
  },

  listMembers(organizationId: string) {
    return prisma.organizationMember.findMany({
      where: { organizationId },
      include: { user: { select: { id: true, email: true, name: true } } },
      orderBy: { createdAt: "asc" },
    });
  },

  listOrganizationIdsForUser(userId: string) {
    return prisma.organizationMember.findMany({
      where: { userId },
      select: { organizationId: true },
    });
  },

  deleteBySlugs(slugs: string[]) {
    return prisma.organization.deleteMany({ where: { slug: { in: slugs } } });
  },
};
