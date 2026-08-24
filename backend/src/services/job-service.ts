import type { JobKind, JobPriority, JobStatus } from "@prisma/client";
import { Prisma } from "@prisma/client";
import { assertTransition } from "../jobs/state-machine.js";
import { batchRepository } from "../repositories/batch-repository.js";
import { jobRepository } from "../repositories/job-repository.js";
import { scheduledJobRepository } from "../repositories/scheduled-job-repository.js";
import { nextCronRunAt } from "../utils/cron.js";
import { notFound, validationError } from "../utils/errors.js";
import { paginationArgs, toPage, type PageQuery } from "../utils/pagination.js";
import { requireQueueAccess } from "./access-service.js";
import { requireOrgScopedJobWhere } from "./job-scope.js";
import type { CreateJobBody } from "../validation/job-schemas.js";

function resolveRunAt(input: CreateJobBody): Date {
  if (input.runAt) {
    const runAt = new Date(input.runAt);
    if (Number.isNaN(runAt.getTime())) {
      throw validationError("runAt is not a valid timestamp");
    }
    if (runAt.getTime() <= Date.now()) {
      throw validationError("runAt must be in the future");
    }
    return runAt;
  }
  return new Date(Date.now() + (input.delayMs ?? 0));
}

async function replayOrCreate(
  queueId: string,
  idempotencyKey: string | undefined,
  create: () => Promise<{ id: string }>,
) {
  if (idempotencyKey) {
    const existing = await jobRepository.findByIdempotencyKey(queueId, idempotencyKey);
    if (existing) {
      return { job: existing, replayed: true };
    }
  }

  try {
    const job = await create();
    return { job, replayed: false };
  } catch (error) {
    if (
      idempotencyKey &&
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      const existing = await jobRepository.findByIdempotencyKey(queueId, idempotencyKey);
      if (existing) {
        return { job: existing, replayed: true };
      }
    }
    throw error;
  }
}

export const jobService = {
  async create(userId: string, queueId: string, input: CreateJobBody) {
    const { queue } = await requireQueueAccess(userId, queueId, "MEMBER");
    const maxAttempts = queue.retryPolicy?.maxAttempts ?? 3;
    const priority = input.priority ?? queue.defaultPriority;
    const timeoutMs = input.timeoutMs ?? 30_000;

    if (input.kind === "RECURRING") {
      const nextRunAt = nextCronRunAt(input.cronExpression!, input.timezone);
      const scheduledJob = await scheduledJobRepository.create({
        queueId,
        createdById: userId,
        name: input.name ?? input.handler!,
        kind: "CRON",
        cronExpression: input.cronExpression,
        timezone: input.timezone,
        nextRunAt,
        handler: input.handler!,
        payload: input.payload as Prisma.InputJsonValue,
        priority,
        timeoutMs,
      });
      return { scheduledJob, replayed: false };
    }

    if (input.kind === "BATCH") {
      const items = input.jobs ?? [];
      const batch = await batchRepository.create({
        queueId,
        name: input.name,
        total: items.length,
        queued: items.length,
      });
      const jobs = await jobRepository.createMany(
        items.map((item) => ({
          queueId,
          batchId: batch.id,
          createdById: userId,
          kind: "BATCH" as JobKind,
          handler: item.handler,
          payload: item.payload as Prisma.InputJsonValue,
          status: "QUEUED" as JobStatus,
          priority: item.priority ?? priority,
          attempts: 0,
          maxAttempts,
          timeoutMs: item.timeoutMs ?? timeoutMs,
          idempotencyKey: item.idempotencyKey,
        })),
      );
      return { batch: { ...batch, jobs }, replayed: false };
    }

    const delayed = input.kind === "DELAYED" || input.kind === "SCHEDULED";
    const availableAt = delayed ? resolveRunAt(input) : new Date();

    return replayOrCreate(queueId, input.idempotencyKey, () =>
      jobRepository.create({
        queueId,
        createdById: userId,
        kind: input.kind as JobKind,
        handler: input.handler!,
        payload: input.payload as Prisma.InputJsonValue,
        status: delayed ? "SCHEDULED" : "QUEUED",
        priority: priority as JobPriority,
        attempts: 0,
        maxAttempts,
        availableAt,
        scheduledFor: delayed ? availableAt : undefined,
        timeoutMs,
        idempotencyKey: input.idempotencyKey,
      }),
    );
  },

  async list(
    userId: string,
    query: PageQuery & { queueId?: string; status?: JobStatus; kind?: JobKind; batchId?: string },
  ) {
    if (query.queueId) {
      await requireQueueAccess(userId, query.queueId, "MEMBER");
    }

    const scope = await requireOrgScopedJobWhere(userId);
    if (!scope) {
      return toPage([], 0, query);
    }

    const where: Prisma.JobWhereInput = {
      AND: [
        scope,
        query.queueId ? { queueId: query.queueId } : {},
        query.status ? { status: query.status } : {},
        query.kind ? { kind: query.kind } : {},
        query.batchId ? { batchId: query.batchId } : {},
      ],
    };
    const { skip, take } = paginationArgs(query);
    const [items, total] = await Promise.all([
      jobRepository.list(where, skip, take),
      jobRepository.count(where),
    ]);
    return toPage(items, total, query);
  },

  async getById(userId: string, jobId: string) {
    const job = await jobRepository.findById(jobId);
    if (!job) {
      throw notFound("JOB_NOT_FOUND", "Job was not found");
    }
    await requireQueueAccess(userId, job.queueId, "MEMBER");
    return job;
  },

  async cancel(userId: string, jobId: string) {
    const job = await this.getById(userId, jobId);
    assertTransition(job.status, "CANCELLED");
    return jobRepository.updateStatus(jobId, "CANCELLED");
  },

  async getBatch(userId: string, batchId: string) {
    const batch = await batchRepository.findById(batchId);
    if (!batch) {
      throw notFound("BATCH_NOT_FOUND", "Batch was not found");
    }
    await requireQueueAccess(userId, batch.queueId, "MEMBER");
    return batch;
  },

  async getScheduledJob(userId: string, scheduledJobId: string) {
    const scheduledJob = await scheduledJobRepository.findById(scheduledJobId);
    if (!scheduledJob) {
      throw notFound("SCHEDULED_JOB_NOT_FOUND", "Scheduled job was not found");
    }
    await requireQueueAccess(userId, scheduledJob.queueId, "MEMBER");
    return scheduledJob;
  },
};
