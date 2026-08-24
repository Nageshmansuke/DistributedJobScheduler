import { z } from "zod";
import { paginationQuerySchema } from "./common-schemas.js";

export const createOrganizationBodySchema = z.object({
  name: z.string().trim().min(1).max(100),
  slug: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    .optional(),
});

export const addMemberBodySchema = z.object({
  email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()),
  role: z.enum(["ADMIN", "MANAGER", "MEMBER"]).default("MEMBER"),
});

export const organizationListQuerySchema = paginationQuerySchema;

export type CreateOrganizationBody = z.infer<typeof createOrganizationBodySchema>;
export type AddMemberBody = z.infer<typeof addMemberBodySchema>;
