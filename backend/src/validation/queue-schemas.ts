import { z } from "zod";
import { paginationQuerySchema, uuidSchema } from "./common-schemas.js";

const retryPolicySchema = z.object({
  strategy: z.enum(["FIXED", "LINEAR", "EXPONENTIAL"]).default("EXPONENTIAL"),
  maxAttempts: z.number().int().min(1).max(20).default(3),
  baseDelayMs: z.number().int().min(0).max(3_600_000).default(5000),
  maxDelayMs: z.number().int().min(0).max(3_600_000).default(300_000),
  jitterEnabled: z.boolean().default(true),
});

export const createQueueBodySchema = z
  .object({
    projectId: uuidSchema,
    name: z.string().trim().min(1).max(100),
    description: z.string().trim().max(500).optional(),
    concurrency: z.number().int().min(1).max(100).default(1),
    defaultPriority: z.enum(["LOW", "NORMAL", "HIGH", "CRITICAL"]).default("NORMAL"),
    retryPolicy: retryPolicySchema.optional(),
  })
  .superRefine((value, ctx) => {
    const policy = value.retryPolicy;
    if (policy && policy.maxDelayMs < policy.baseDelayMs) {
      ctx.addIssue({
        code: "custom",
        path: ["retryPolicy", "maxDelayMs"],
        message: "maxDelayMs must be greater than or equal to baseDelayMs",
      });
    }
  });

export const updateQueueBodySchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    description: z.string().trim().max(500).optional(),
    concurrency: z.number().int().min(1).max(100).optional(),
    defaultPriority: z.enum(["LOW", "NORMAL", "HIGH", "CRITICAL"]).optional(),
    retryPolicy: retryPolicySchema.optional(),
  })
  .superRefine((value, ctx) => {
    const policy = value.retryPolicy;
    if (policy && policy.maxDelayMs < policy.baseDelayMs) {
      ctx.addIssue({
        code: "custom",
        path: ["retryPolicy", "maxDelayMs"],
        message: "maxDelayMs must be greater than or equal to baseDelayMs",
      });
    }
  });

export const queueListQuerySchema = paginationQuerySchema.extend({
  projectId: uuidSchema.optional(),
  status: z.enum(["ACTIVE", "PAUSED"]).optional(),
});

export type CreateQueueBody = z.infer<typeof createQueueBodySchema>;
export type UpdateQueueBody = z.infer<typeof updateQueueBodySchema>;
