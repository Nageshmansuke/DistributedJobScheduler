import { Prisma } from "@prisma/client";
import { organizationRepository } from "../repositories/organization-repository.js";
import { userRepository } from "../repositories/user-repository.js";
import { conflict, notFound } from "../utils/errors.js";
import { paginationArgs, toPage, type PageQuery } from "../utils/pagination.js";
import { slugify, uniqueSlug } from "../utils/slug.js";
import { requireOrgRole } from "./access-service.js";
import type { AddMemberBody, CreateOrganizationBody } from "../validation/organization-schemas.js";

export const organizationService = {
  async create(userId: string, input: CreateOrganizationBody) {
    const requested = input.slug ?? slugify(input.name);
    const slug = (await organizationRepository.findBySlug(requested))
      ? uniqueSlug(requested)
      : requested;

    try {
      return await organizationRepository.createWithAdmin(input.name, slug, userId);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw conflict("ORGANIZATION_SLUG_TAKEN", "An organization with this slug already exists");
      }
      throw error;
    }
  },

  async list(userId: string, query: PageQuery) {
    const { skip, take } = paginationArgs(query);
    const [items, total] = await Promise.all([
      organizationRepository.listForUser(userId, skip, take),
      organizationRepository.countForUser(userId),
    ]);
    return toPage(items, total, query);
  },

  async getById(userId: string, organizationId: string) {
    const { organization, membership } = await requireOrgRole(userId, organizationId, "MEMBER");
    return { ...organization, role: membership.role };
  },

  async listMembers(userId: string, organizationId: string) {
    await requireOrgRole(userId, organizationId, "MEMBER");
    return organizationRepository.listMembers(organizationId);
  },

  async addMember(userId: string, organizationId: string, input: AddMemberBody) {
    await requireOrgRole(userId, organizationId, "ADMIN");
    const user = await userRepository.findByEmail(input.email);
    if (!user) {
      throw notFound("USER_NOT_FOUND", "No user exists with that email");
    }

    const existing = await organizationRepository.findMembership(organizationId, user.id);
    if (existing) {
      throw conflict("MEMBER_ALREADY_EXISTS", "User is already a member of this organization");
    }

    return organizationRepository.createMembership(organizationId, user.id, input.role);
  },
};
