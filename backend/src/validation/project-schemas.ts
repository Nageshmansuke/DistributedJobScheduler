import { z } from "zod";
import { paginationQuerySchema, uuidSchema } from "./common-schemas.js";

export const createProjectBodySchema = z.object({
  organizationId: uuidSchema,
  name: z.string().trim().min(1).max(100),
  slug: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    .optional(),
  description: z.string().trim().max(500).optional(),
});

export const projectListQuerySchema = paginationQuerySchema.extend({
  organizationId: uuidSchema.optional(),
});

export type CreateProjectBody = z.infer<typeof createProjectBodySchema>;
