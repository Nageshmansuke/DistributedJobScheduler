import type { Worker, WorkerHeartbeat, WorkerStatus } from "@prisma/client";
import { organizationRepository } from "../repositories/organization-repository.js";
import { workerRepository } from "../repositories/worker-repository.js";
import { notFound } from "../utils/errors.js";
import { paginationArgs, toPage, type PageQuery } from "../utils/pagination.js";
import {
  classifyWorkerHealth,
  workerHealthThresholds,
  workerHealthWhere,
  type WorkerHealth,
} from "../workers/health.js";
import { requireProjectAccess } from "./access-service.js";

const HEARTBEAT_HISTORY = 20;

export type WorkerWithHealth = Worker & {
  health: WorkerHealth;
  heartbeatAgeMs: number | null;
};

function withHealth(worker: Worker, now: Date, thresholds: ReturnType<typeof workerHealthThresholds>): WorkerWithHealth {
  return {
    ...worker,
    ...classifyWorkerHealth(worker, now, thresholds),
  };
}

export const workerQueryService = {
  async list(
    userId: string,
    query: PageQuery & { projectId?: string; status?: WorkerStatus; health?: WorkerHealth },
  ) {
    if (query.projectId) {
      await requireProjectAccess(userId, query.projectId, "MEMBER");
    }

    const organizationIds = (await organizationRepository.listOrganizationIdsForUser(userId)).map(
      (row) => row.organizationId,
    );
    if (organizationIds.length === 0) {
      const thresholds = workerHealthThresholds();
      return { ...toPage([], 0, query), thresholds };
    }

    const now = new Date();
    const thresholds = workerHealthThresholds();
    const where = {
      ...(query.projectId ? { projectId: query.projectId } : { project: { organizationId: { in: organizationIds } } }),
      ...(query.status ? { status: query.status } : {}),
      ...(query.health ? workerHealthWhere(query.health, now, thresholds) : {}),
    };
    const { skip, take } = paginationArgs(query);
    const [items, total] = await Promise.all([
      workerRepository.list(where, skip, take),
      workerRepository.count(where),
    ]);
    return {
      ...toPage(
        items.map((worker) => withHealth(worker, now, thresholds)),
        total,
        query,
      ),
      thresholds,
    };
  },

  async getById(
    userId: string,
    workerId: string,
  ): Promise<{ worker: WorkerWithHealth & { heartbeats: WorkerHeartbeat[] }; thresholds: ReturnType<typeof workerHealthThresholds> }> {
    const worker = await workerRepository.findById(workerId);
    if (!worker) {
      throw notFound("WORKER_NOT_FOUND", "Worker was not found");
    }
    await requireProjectAccess(userId, worker.projectId, "MEMBER");
    const now = new Date();
    const thresholds = workerHealthThresholds();
    const heartbeats = await workerRepository.listHeartbeats(worker.id, HEARTBEAT_HISTORY);
    return {
      worker: { ...withHealth(worker, now, thresholds), heartbeats },
      thresholds,
    };
  },
};
