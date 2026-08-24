import type { DependencyFailurePolicy, JobStatus, Prisma } from "@prisma/client";
import { Prisma as PrismaNs } from "@prisma/client";
import { prisma } from "../config/prisma.js";
import { addingEdgeCreatesCycle } from "../jobs/dependency-graph.js";
import { IN_PROGRESS_STATUSES, TERMINAL_UNSUCCESSFUL } from "../jobs/eligibility.js";
import { assertTransition } from "../jobs/state-machine.js";
import { dependencyRepository } from "../repositories/dependency-repository.js";
import { jobRepository } from "../repositories/job-repository.js";
import { AppError, conflict, notFound, validationError } from "../utils/errors.js";
import { requireQueueAccess } from "./access-service.js";
import type { CreateDependencyBody } from "../validation/dependency-schemas.js";

const TERMINAL_FAIL = new Set<string>(TERMINAL_UNSUCCESSFUL);
const IN_PROGRESS = new Set<string>(IN_PROGRESS_STATUSES);

export type WorkflowDisplayStatus = JobStatus | "BLOCKED";

function isUnsuccessful(status: JobStatus): boolean {
  return TERMINAL_FAIL.has(status);
}

export function displayStatusFor(
  status: JobStatus,
  dependencies: Array<{ failurePolicy: DependencyFailurePolicy; dependsOnStatus: JobStatus }>,
): WorkflowDisplayStatus {
  if (status !== "QUEUED" && status !== "SCHEDULED") {
    return status;
  }
  const blocked = dependencies.some((edge) => {
    if (edge.dependsOnStatus === "COMPLETED") {
      return false;
    }
    if (edge.failurePolicy === "CONTINUE" && isUnsuccessful(edge.dependsOnStatus)) {
      return false;
    }
    if (edge.failurePolicy === "SKIP" && isUnsuccessful(edge.dependsOnStatus)) {
      return false;
    }
    return true;
  });
  return blocked ? "BLOCKED" : status;
}

export async function propagateDependencyEffects(
  tx: Prisma.TransactionClient,
  completedJobId: string,
): Promise<void> {
  const dependents = await tx.jobDependency.findMany({
    where: { dependsOnJobId: completedJobId },
    select: { jobId: true },
  });
  for (const edge of dependents) {
    await evaluateDependent(tx, edge.jobId);
  }
}

async function evaluateDependent(tx: Prisma.TransactionClient, jobId: string): Promise<void> {
  const job = await tx.job.findUnique({ where: { id: jobId } });
  if (!job || (job.status !== "QUEUED" && job.status !== "SCHEDULED")) {
    return;
  }

  const edges = await tx.jobDependency.findMany({
    where: { jobId },
    include: { dependsOnJob: { select: { id: true, status: true } } },
  });

  let skip = false;
  let blocked = false;
  let waiting = false;

  for (const edge of edges) {
    const status = edge.dependsOnJob.status;
    if (status === "COMPLETED") {
      continue;
    }
    if (edge.failurePolicy === "CONTINUE" && isUnsuccessful(status)) {
      continue;
    }
    if (edge.failurePolicy === "SKIP" && isUnsuccessful(status)) {
      skip = true;
      continue;
    }
    if (edge.failurePolicy === "BLOCK" && isUnsuccessful(status)) {
      blocked = true;
      continue;
    }
    if (IN_PROGRESS.has(status)) {
      waiting = true;
    }
  }

  if (skip && !waiting && !blocked) {
    assertTransition(job.status, "SKIPPED");
    await tx.job.update({
      where: { id: job.id },
      data: {
        status: "SKIPPED",
        completedAt: new Date(),
        lastError: "Skipped because a required dependency failed",
      },
    });
    await tx.jobLog.create({
      data: {
        jobId: job.id,
        level: "WARN",
        event: "dependency_skipped",
        message: "Job skipped because a SKIP-policy dependency ended unsuccessfully",
      },
    });
    await propagateDependencyEffects(tx, job.id);
    return;
  }

  if (blocked) {
    await tx.jobLog.create({
      data: {
        jobId: job.id,
        level: "WARN",
        event: "dependency_blocked",
        message: "Job remains blocked because a BLOCK-policy dependency failed",
      },
    });
    return;
  }

  if (!waiting) {
    await tx.jobLog.create({
      data: {
        jobId: job.id,
        level: "INFO",
        event: "dependencies_satisfied",
        message: "All required dependencies are satisfied; job is eligible for claim",
      },
    });
  }
}

type WorkflowEdgeRow = {
  id: string;
  jobId: string;
  dependsOnJobId: string;
  failurePolicy: DependencyFailurePolicy;
};

export const dependencyService = {
  async create(userId: string, jobId: string, input: CreateDependencyBody) {
    const job = await jobRepository.findById(jobId);
    if (!job) {
      throw notFound("JOB_NOT_FOUND", "Job was not found");
    }
    await requireQueueAccess(userId, job.queueId, "MEMBER");

    if (jobId === input.dependsOnJobId) {
      throw new AppError(400, "DEPENDENCY_SELF", "A job cannot depend on itself");
    }

    const upstream = await jobRepository.findById(input.dependsOnJobId);
    if (!upstream) {
      throw notFound("JOB_NOT_FOUND", "Dependency job was not found");
    }
    await requireQueueAccess(userId, upstream.queueId, "MEMBER");

    if (!job.queue || !upstream.queue || job.queue.projectId !== upstream.queue.projectId) {
      throw validationError("Dependencies must belong to jobs in the same project");
    }

    if (await addingEdgeCreatesCycle(job.queue.projectId, jobId, input.dependsOnJobId)) {
      throw conflict("DEPENDENCY_CYCLE", "Adding this dependency would create a circular workflow.");
    }

    try {
      const dependency = await dependencyRepository.create({
        jobId,
        dependsOnJobId: input.dependsOnJobId,
        failurePolicy: input.failurePolicy,
      });
      await prisma.$transaction(async (tx) => {
        await evaluateDependent(tx, jobId);
      });
      return dependency;
    } catch (error) {
      if (error instanceof PrismaNs.PrismaClientKnownRequestError && error.code === "P2002") {
        throw conflict("DEPENDENCY_EXISTS", "This dependency already exists");
      }
      throw error;
    }
  },

  async list(userId: string, jobId: string) {
    const job = await jobRepository.findById(jobId);
    if (!job) {
      throw notFound("JOB_NOT_FOUND", "Job was not found");
    }
    await requireQueueAccess(userId, job.queueId, "MEMBER");
    const [dependencies, dependents] = await Promise.all([
      dependencyRepository.listForJob(jobId),
      dependencyRepository.listDependents(jobId),
    ]);
    return { jobId, dependencies, dependents };
  },

  async remove(userId: string, jobId: string, dependencyId: string) {
    const job = await jobRepository.findById(jobId);
    if (!job) {
      throw notFound("JOB_NOT_FOUND", "Job was not found");
    }
    await requireQueueAccess(userId, job.queueId, "MEMBER");
    const existing = await dependencyRepository.findById(dependencyId);
    if (!existing || existing.jobId !== jobId) {
      throw notFound("DEPENDENCY_NOT_FOUND", "Dependency was not found");
    }
    await dependencyRepository.delete(dependencyId);
    await prisma.$transaction(async (tx) => {
      await evaluateDependent(tx, jobId);
    });
    return { deleted: true, id: dependencyId };
  },

  async workflow(userId: string, jobId: string) {
    const origin = await jobRepository.findById(jobId);
    if (!origin) {
      throw notFound("JOB_NOT_FOUND", "Job was not found");
    }
    await requireQueueAccess(userId, origin.queueId, "MEMBER");
    const projectId = origin.queue.projectId;

    const allEdges = await prisma.$queryRaw<WorkflowEdgeRow[]>`
      SELECT
        d.id::text AS id,
        d.job_id::text AS "jobId",
        d.depends_on_job_id::text AS "dependsOnJobId",
        d.failure_policy::text AS "failurePolicy"
      FROM job_dependencies d
      INNER JOIN jobs j ON j.id = d.job_id
      INNER JOIN queues q ON q.id = j.queue_id
      WHERE q.project_id = ${projectId}::uuid
    `;

    const byJob = new Map<string, WorkflowEdgeRow[]>();
    const byUpstream = new Map<string, WorkflowEdgeRow[]>();
    for (const edge of allEdges) {
      const forward = byJob.get(edge.jobId) ?? [];
      forward.push(edge);
      byJob.set(edge.jobId, forward);
      const back = byUpstream.get(edge.dependsOnJobId) ?? [];
      back.push(edge);
      byUpstream.set(edge.dependsOnJobId, back);
    }

    const visited = new Set<string>();
    const walk = [jobId];
    while (walk.length > 0) {
      const current = walk.pop()!;
      if (visited.has(current)) {
        continue;
      }
      visited.add(current);
      for (const edge of byJob.get(current) ?? []) {
        walk.push(edge.dependsOnJobId);
      }
      for (const edge of byUpstream.get(current) ?? []) {
        walk.push(edge.jobId);
      }
    }

    const jobs = await prisma.job.findMany({
      where: { id: { in: [...visited] } },
      select: { id: true, handler: true, status: true, queueId: true },
    });
    const nodes = new Map(jobs.map((job) => [job.id, job]));
    const componentEdges = allEdges.filter(
      (edge) => visited.has(edge.jobId) && visited.has(edge.dependsOnJobId),
    );

    const depStatusByJob = new Map<
      string,
      Array<{ failurePolicy: DependencyFailurePolicy; dependsOnStatus: JobStatus }>
    >();
    for (const edge of componentEdges) {
      const upstream = nodes.get(edge.dependsOnJobId);
      if (!upstream) {
        continue;
      }
      const list = depStatusByJob.get(edge.jobId) ?? [];
      list.push({ failurePolicy: edge.failurePolicy, dependsOnStatus: upstream.status });
      depStatusByJob.set(edge.jobId, list);
    }

    return {
      originJobId: jobId,
      nodes: jobs.map((job) => ({
        ...job,
        displayStatus: displayStatusFor(job.status, depStatusByJob.get(job.id) ?? []),
      })),
      edges: componentEdges,
    };
  },
};
