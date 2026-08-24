import type { JobStatus } from "@prisma/client";
import { Prisma } from "@prisma/client";
import { organizationRepository } from "../repositories/organization-repository.js";
import { projectRepository } from "../repositories/project-repository.js";
import { queueRepository } from "../repositories/queue-repository.js";
import { conflict } from "../utils/errors.js";
import { paginationArgs, toPage, type PageQuery } from "../utils/pagination.js";
import { requireProjectAccess, requireQueueAccess } from "./access-service.js";
import type { CreateQueueBody, UpdateQueueBody } from "../validation/queue-schemas.js";

const DEFAULT_RETRY = {
  strategy: "EXPONENTIAL" as const,
  maxAttempts: 3,
  baseDelayMs: 5000,
  maxDelayMs: 300_000,
  jitterEnabled: true,
};

function queueStats(rows: Array<{ status: JobStatus; _count: { _all: number } }>) {
  const counts = Object.fromEntries(rows.map((row) => [row.status, row._count._all])) as Partial<
    Record<JobStatus, number>
  >;
  const queued = counts.QUEUED ?? 0;
  const scheduled = counts.SCHEDULED ?? 0;
  const retrying = counts.RETRYING ?? 0;
  return {
    depth: queued + scheduled + retrying,
    queued,
    scheduled,
    claimed: counts.CLAIMED ?? 0,
    running: counts.RUNNING ?? 0,
    completed: counts.COMPLETED ?? 0,
    failed: counts.FAILED ?? 0,
    skipped: counts.SKIPPED ?? 0,
    deadLetter: counts.DEAD_LETTER ?? 0,
  };
}

async function withStats<T extends { id: string }>(queue: T) {
  const rows = await queueRepository.countJobsByStatus(queue.id);
  return { ...queue, stats: queueStats(rows) };
}

export const queueService = {
  async create(userId: string, input: CreateQueueBody) {
    await requireProjectAccess(userId, input.projectId, "MANAGER");
    const existing = await queueRepository.findByProjectName(input.projectId, input.name);
    if (existing) {
      throw conflict("QUEUE_NAME_TAKEN", "A queue with this name already exists in the project");
    }

    try {
      const queue = await queueRepository.createWithPolicy(
        {
          projectId: input.projectId,
          name: input.name,
          description: input.description,
          concurrency: input.concurrency,
          defaultPriority: input.defaultPriority,
        },
        input.retryPolicy ?? DEFAULT_RETRY,
      );
      return withStats(queue);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw conflict("QUEUE_NAME_TAKEN", "A queue with this name already exists in the project");
      }
      throw error;
    }
  },

  async list(userId: string, query: PageQuery & { projectId?: string; status?: "ACTIVE" | "PAUSED" }) {
    if (query.projectId) {
      await requireProjectAccess(userId, query.projectId, "MEMBER");
    }

    const organizationIds = (
      await organizationRepository.listOrganizationIdsForUser(userId)
    ).map((row) => row.organizationId);

    if (organizationIds.length === 0) {
      return toPage([], 0, query);
    }

    const projects = query.projectId
      ? [{ id: query.projectId }]
      : await projectRepository.list({ organizationId: { in: organizationIds } }, 0, 1000);

    const projectIds = projects.map((project) => project.id);
    if (projectIds.length === 0) {
      return toPage([], 0, query);
    }

    const where = {
      projectId: { in: projectIds },
      ...(query.status ? { status: query.status } : {}),
    };
    const { skip, take } = paginationArgs(query);
    const [items, total] = await Promise.all([
      queueRepository.list(where, skip, take),
      queueRepository.count(where),
    ]);
    const withCounts = await Promise.all(items.map((item) => withStats(item)));
    return toPage(withCounts, total, query);
  },

  async getById(userId: string, queueId: string) {
    const { queue } = await requireQueueAccess(userId, queueId, "MEMBER");
    return withStats(queue);
  },

  async update(userId: string, queueId: string, input: UpdateQueueBody) {
    await requireQueueAccess(userId, queueId, "MANAGER");
    const { retryPolicy, ...queueFields } = input;
    const queue = await queueRepository.update(queueId, queueFields);
    if (retryPolicy) {
      await queueRepository.updateRetryPolicy(queueId, retryPolicy);
    }
    const fresh = await queueRepository.findById(queueId);
    return withStats(fresh ?? queue);
  },

  async pause(userId: string, queueId: string) {
    await requireQueueAccess(userId, queueId, "MANAGER");
    return withStats(await queueRepository.updateStatus(queueId, "PAUSED"));
  },

  async resume(userId: string, queueId: string) {
    await requireQueueAccess(userId, queueId, "MANAGER");
    return withStats(await queueRepository.updateStatus(queueId, "ACTIVE"));
  },
};
