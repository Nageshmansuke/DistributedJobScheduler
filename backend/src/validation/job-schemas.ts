import { z } from "zod";
import { JOB_HANDLERS } from "../jobs/handlers.js";
import { paginationQuerySchema, uuidSchema } from "./common-schemas.js";

const handlerSchema = z.enum(JOB_HANDLERS);
const payloadSchema = z.record(z.string(), z.unknown()).default({});
const prioritySchema = z.enum(["LOW", "NORMAL", "HIGH", "CRITICAL"]);

const jobItemSchema = z.object({
  handler: handlerSchema,
  payload: payloadSchema,
  priority: prioritySchema.optional(),
  timeoutMs: z.number().int().min(1).max(600_000).optional(),
  idempotencyKey: z.string().trim().min(1).max(128).optional(),
});

export const createJobBodySchema = z
  .object({
    kind: z.enum(["IMMEDIATE", "DELAYED", "SCHEDULED", "RECURRING", "BATCH"]).default("IMMEDIATE"),
    handler: handlerSchema.optional(),
    payload: payloadSchema,
    priority: prioritySchema.optional(),
    timeoutMs: z.number().int().min(1).max(600_000).optional(),
    idempotencyKey: z.string().trim().min(1).max(128).optional(),
    delayMs: z.number().int().min(1).max(30 * 24 * 60 * 60 * 1000).optional(),
    runAt: z.string().datetime().optional(),
    cronExpression: z.string().trim().min(1).max(100).optional(),
    timezone: z.string().trim().min(1).max(64).default("UTC"),
    name: z.string().trim().min(1).max(100).optional(),
    jobs: z.array(jobItemSchema).min(1).max(50).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.kind !== "BATCH" && value.kind !== "RECURRING" && !value.handler) {
      ctx.addIssue({ code: "custom", path: ["handler"], message: "handler is required" });
    }
    if (value.kind === "DELAYED" && value.delayMs === undefined && value.runAt === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["delayMs"],
        message: "delayMs or runAt is required for DELAYED jobs",
      });
    }
    if (value.kind === "SCHEDULED" && value.runAt === undefined) {
      ctx.addIssue({ code: "custom", path: ["runAt"], message: "runAt is required for SCHEDULED jobs" });
    }
    if (value.kind === "RECURRING" && !value.cronExpression) {
      ctx.addIssue({
        code: "custom",
        path: ["cronExpression"],
        message: "cronExpression is required for RECURRING jobs",
      });
    }
    if (value.kind === "RECURRING" && !value.handler) {
      ctx.addIssue({ code: "custom", path: ["handler"], message: "handler is required" });
    }
    if (value.kind === "BATCH" && (!value.jobs || value.jobs.length === 0)) {
      ctx.addIssue({ code: "custom", path: ["jobs"], message: "jobs is required for BATCH" });
    }
  });

export const jobListQuerySchema = paginationQuerySchema.extend({
  queueId: uuidSchema.optional(),
  status: z
    .enum([
      "QUEUED",
      "SCHEDULED",
      "CLAIMED",
      "RUNNING",
      "COMPLETED",
      "FAILED",
      "RETRYING",
      "DEAD_LETTER",
      "CANCELLED",
      "SKIPPED",
    ])
    .optional(),
  kind: z.enum(["IMMEDIATE", "DELAYED", "SCHEDULED", "RECURRING", "BATCH"]).optional(),
  batchId: uuidSchema.optional(),
});

export type CreateJobBody = z.infer<typeof createJobBodySchema>;
