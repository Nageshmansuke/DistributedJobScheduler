import { hostname } from "node:os";
import { workerRepository } from "../repositories/worker-repository.js";
import { projectRepository } from "../repositories/project-repository.js";
import { notFound } from "../utils/errors.js";

export type RegisterWorkerInput = {
  projectId: string;
  name: string;
};

export const workerRuntimeService = {
  async register(input: RegisterWorkerInput) {
    const project = await projectRepository.findById(input.projectId);
    if (!project) {
      throw notFound("PROJECT_NOT_FOUND", "Worker project was not found");
    }

    const existing = await workerRepository.findByProjectName(input.projectId, input.name);
    if (existing) {
      return workerRepository.update(existing.id, {
        status: "STARTING",
        hostname: hostname(),
        pid: process.pid,
        startedAt: new Date(),
        stoppedAt: null,
        activeJobCount: 0,
      });
    }

    return workerRepository.create({
      projectId: input.projectId,
      name: input.name,
      hostname: hostname(),
      pid: process.pid,
      status: "STARTING",
    });
  },

  markActive(workerId: string) {
    return workerRepository.update(workerId, { status: "ACTIVE", lastHeartbeatAt: new Date() });
  },

  async heartbeat(workerId: string, status: "ACTIVE" | "BUSY" | "DRAINING") {
    const current = await workerRepository.findById(workerId);
    if (!current || current.status === "DRAINING" || current.status === "OFFLINE") {
      return current;
    }
    const now = new Date();
    const worker = await workerRepository.update(workerId, {
      lastHeartbeatAt: now,
      status,
    });
    await workerRepository.recordHeartbeat({
      workerId,
      status,
      activeJobCount: worker.activeJobCount,
      processedJobCount: worker.processedJobCount,
    });
    return worker;
  },

  countEligibleJobs(projectId: string) {
    return workerRepository.countEligibleJobs(projectId);
  },

  markDraining(workerId: string) {
    return workerRepository.update(workerId, { status: "DRAINING" });
  },

  markOffline(workerId: string) {
    return workerRepository.update(workerId, {
      status: "OFFLINE",
      stoppedAt: new Date(),
      activeJobCount: 0,
    });
  },
};
