import type { OrgRole } from "@prisma/client";
import { organizationRepository } from "../repositories/organization-repository.js";
import { projectRepository } from "../repositories/project-repository.js";
import { queueRepository } from "../repositories/queue-repository.js";
import { forbidden, notFound } from "../utils/errors.js";

const ROLE_RANK: Record<OrgRole, number> = {
  MEMBER: 1,
  MANAGER: 2,
  ADMIN: 3,
};

export async function requireOrgRole(userId: string, organizationId: string, minimum: OrgRole) {
  const organization = await organizationRepository.findById(organizationId);
  if (!organization) {
    throw notFound("ORGANIZATION_NOT_FOUND", "Organization was not found");
  }

  const membership = await organizationRepository.findMembership(organizationId, userId);
  if (!membership) {
    throw notFound("ORGANIZATION_NOT_FOUND", "Organization was not found");
  }

  if (ROLE_RANK[membership.role] < ROLE_RANK[minimum]) {
    throw forbidden();
  }

  return { organization, membership };
}

export async function requireProjectAccess(userId: string, projectId: string, minimum: OrgRole) {
  const project = await projectRepository.findById(projectId);
  if (!project) {
    throw notFound("PROJECT_NOT_FOUND", "Project was not found");
  }
  const access = await requireOrgRole(userId, project.organizationId, minimum);
  return { ...access, project };
}

export async function requireQueueAccess(userId: string, queueId: string, minimum: OrgRole) {
  const queue = await queueRepository.findById(queueId);
  if (!queue) {
    throw notFound("QUEUE_NOT_FOUND", "Queue was not found");
  }
  const access = await requireOrgRole(userId, queue.project.organizationId, minimum);
  return { ...access, queue };
}
