import type { Prisma } from "@prisma/client";
import { organizationRepository } from "../repositories/organization-repository.js";

export async function requireOrgScopedJobWhere(userId: string): Promise<Prisma.JobWhereInput | null> {
  const organizationIds = (await organizationRepository.listOrganizationIdsForUser(userId)).map(
    (row) => row.organizationId,
  );
  if (organizationIds.length === 0) {
    return null;
  }
  return {
    queue: {
      project: {
        organizationId: { in: organizationIds },
      },
    },
  };
}
