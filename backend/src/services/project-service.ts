import { Prisma } from "@prisma/client";
import { projectRepository } from "../repositories/project-repository.js";
import { organizationRepository } from "../repositories/organization-repository.js";
import { conflict } from "../utils/errors.js";
import { paginationArgs, toPage, type PageQuery } from "../utils/pagination.js";
import { slugify, uniqueSlug } from "../utils/slug.js";
import { requireOrgRole, requireProjectAccess } from "./access-service.js";
import type { CreateProjectBody } from "../validation/project-schemas.js";

export const projectService = {
  async create(userId: string, input: CreateProjectBody) {
    await requireOrgRole(userId, input.organizationId, "ADMIN");
    const requested = input.slug ?? slugify(input.name);
    const slug = (await projectRepository.findByOrgSlug(input.organizationId, requested))
      ? uniqueSlug(requested)
      : requested;

    try {
      return await projectRepository.create({
        organizationId: input.organizationId,
        name: input.name,
        slug,
        description: input.description,
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw conflict("PROJECT_SLUG_TAKEN", "A project with this slug already exists in the organization");
      }
      throw error;
    }
  },

  async list(userId: string, query: PageQuery & { organizationId?: string }) {
    if (query.organizationId) {
      await requireOrgRole(userId, query.organizationId, "MEMBER");
    }

    const organizationIds = query.organizationId
      ? [query.organizationId]
      : (await organizationRepository.listOrganizationIdsForUser(userId)).map((row) => row.organizationId);

    if (organizationIds.length === 0) {
      return toPage([], 0, query);
    }

    const where = { organizationId: { in: organizationIds } };
    const { skip, take } = paginationArgs(query);
    const [items, total] = await Promise.all([
      projectRepository.list(where, skip, take),
      projectRepository.count(where),
    ]);
    return toPage(items, total, query);
  },

  async getById(userId: string, projectId: string) {
    const { project } = await requireProjectAccess(userId, projectId, "MEMBER");
    return project;
  },
};
