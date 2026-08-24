import type { Prisma, WorkerStatus } from "@prisma/client";
import { env } from "../config/env.js";

export type WorkerHealth = "HEALTHY" | "DEGRADED" | "UNHEALTHY";

export type WorkerHealthThresholds = {
  healthyMs: number;
  timeoutMs: number;
};

export type WorkerHealthInput = {
  status: WorkerStatus;
  lastHeartbeatAt: Date | null;
};

export function workerHealthThresholds(): WorkerHealthThresholds {
  const timeoutMs = env.HEARTBEAT_TIMEOUT_MS;
  return {
    healthyMs: Math.min(env.HEARTBEAT_INTERVAL_MS * 2, timeoutMs),
    timeoutMs,
  };
}

export function classifyWorkerHealth(
  worker: WorkerHealthInput,
  now: Date,
  thresholds: WorkerHealthThresholds,
): { health: WorkerHealth; heartbeatAgeMs: number | null } {
  const heartbeatAgeMs =
    worker.lastHeartbeatAt === null ? null : Math.max(0, now.getTime() - worker.lastHeartbeatAt.getTime());

  if (worker.status === "OFFLINE" || worker.status === "FAILED") {
    return { health: "UNHEALTHY", heartbeatAgeMs };
  }
  if (heartbeatAgeMs === null) {
    return { health: "UNHEALTHY", heartbeatAgeMs };
  }
  if (heartbeatAgeMs <= thresholds.healthyMs) {
    return { health: "HEALTHY", heartbeatAgeMs };
  }
  if (heartbeatAgeMs <= thresholds.timeoutMs) {
    return { health: "DEGRADED", heartbeatAgeMs };
  }
  return { health: "UNHEALTHY", heartbeatAgeMs };
}

export function workerHealthWhere(
  health: WorkerHealth,
  now: Date,
  thresholds: WorkerHealthThresholds,
): Prisma.WorkerWhereInput {
  const healthyAfter = new Date(now.getTime() - thresholds.healthyMs);
  const timeoutAfter = new Date(now.getTime() - thresholds.timeoutMs);
  const live: Prisma.WorkerWhereInput = { status: { notIn: ["OFFLINE", "FAILED"] } };

  if (health === "HEALTHY") {
    return { AND: [live, { lastHeartbeatAt: { gte: healthyAfter } }] };
  }
  if (health === "DEGRADED") {
    return {
      AND: [live, { lastHeartbeatAt: { lt: healthyAfter, gte: timeoutAfter } }],
    };
  }
  return {
    OR: [
      { status: { in: ["OFFLINE", "FAILED"] } },
      { lastHeartbeatAt: null },
      { lastHeartbeatAt: { lt: timeoutAfter } },
    ],
  };
}
