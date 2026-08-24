import type { ExecutionStatus, FailureCategory, JobStatus, LogLevel, Prisma } from "@prisma/client";
import { prisma } from "../config/prisma.js";
import { HandlerFailure, HandlerTimeoutError, runHandler } from "../jobs/handlers.js";
import { assertTransition } from "../jobs/state-machine.js";
import type { ClaimedJob } from "./job-claim-service.js";
import { applyRetryOrDeadLetter } from "./job-failure-outcome.js";
import { propagateDependencyEffects } from "./dependency-service.js";

type FinishInput = {
  jobId: string;
  workerId: string;
  attempt: number;
  leaseToken: string;
  nextStatus: Extract<JobStatus, "COMPLETED" | "FAILED">;
  executionStatus: Extract<ExecutionStatus, "COMPLETED" | "FAILED" | "TIMED_OUT">;
  error?: string;
  failureCategory?: FailureCategory;
  logEvent: string;
  logMessage: string;
  logLevel: LogLevel;
};

async function writeLog(
  tx: Prisma.TransactionClient,
  input: {
    jobId: string;
    workerId: string;
    executionId?: string;
    level: LogLevel;
    event: string;
    message: string;
    metadata?: Prisma.InputJsonValue;
  },
) {
  await tx.jobLog.create({ data: input });
}

async function releaseWorkerSlot(workerId: string) {
  await prisma.$transaction(async (tx) => {
    const worker = await tx.worker.findUnique({ where: { id: workerId } });
    if (!worker) {
      return;
    }
    const nextCount = Math.max(0, worker.activeJobCount - 1);
    const keepStatus = worker.status === "DRAINING" || worker.status === "OFFLINE";
    await tx.worker.update({
      where: { id: workerId },
      data: {
        activeJobCount: nextCount,
        status: keepStatus ? worker.status : nextCount > 0 ? "BUSY" : "ACTIVE",
      },
    });
  });
}

async function markRunning(jobId: string, workerId: string, attempt: number) {
  return prisma.$transaction(async (tx) => {
    const job = await tx.job.findUnique({ where: { id: jobId } });
    if (!job || job.status !== "CLAIMED" || job.workerId !== workerId) {
      return null;
    }

    const execution = await tx.jobExecution.findUnique({
      where: { jobId_attempt: { jobId, attempt } },
    });
    if (!execution) {
      return null;
    }

    assertTransition("CLAIMED", "RUNNING");

    const startedAt = new Date();
    await tx.job.update({
      where: { id: jobId },
      data: { status: "RUNNING", startedAt },
    });

    if (job.batchId) {
      await tx.batch.update({
        where: { id: job.batchId },
        data: {
          queued: { decrement: 1 },
          running: { increment: 1 },
        },
      });
    }

    await writeLog(tx, {
      jobId,
      workerId,
      executionId: execution.id,
      level: "INFO",
      event: "started",
      message: `Attempt ${attempt} started`,
      metadata: { handler: job.handler },
    });

    return { job, executionId: execution.id };
  });
}

async function finish(input: FinishInput) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`
      SELECT id FROM jobs WHERE id = ${input.jobId}::uuid FOR UPDATE
    `;
    const job = await tx.job.findUnique({ where: { id: input.jobId } });
    if (
      !job ||
      job.status !== "RUNNING" ||
      job.workerId !== input.workerId ||
      job.leaseToken !== input.leaseToken
    ) {
      return null;
    }

    const execution = await tx.jobExecution.findUnique({
      where: { jobId_attempt: { jobId: input.jobId, attempt: input.attempt } },
    });
    if (!execution) {
      return null;
    }

    assertTransition("RUNNING", input.nextStatus);

    const finishedAt = new Date();
    const durationMs = job.startedAt ? Math.max(0, finishedAt.getTime() - job.startedAt.getTime()) : 0;
    const willRetry = input.nextStatus === "FAILED" && job.attempts < job.maxAttempts;

    await tx.job.update({
      where: { id: input.jobId },
      data: {
        status: input.nextStatus,
        completedAt: finishedAt,
        lastError: input.error ?? null,
        failureCategory: input.failureCategory ?? null,
      },
    });

    await tx.jobExecution.update({
      where: { id: execution.id },
      data: {
        status: input.executionStatus,
        finishedAt,
        durationMs,
        error: input.error ?? null,
        failureCategory: input.failureCategory ?? null,
      },
    });

    if (job.batchId) {
      await tx.batch.update({
        where: { id: job.batchId },
        data: {
          running: { decrement: 1 },
          completed: { increment: input.nextStatus === "COMPLETED" ? 1 : 0 },
          queued: { increment: willRetry ? 1 : 0 },
          failed: { increment: input.nextStatus === "FAILED" && !willRetry ? 1 : 0 },
        },
      });
    }

    await writeLog(tx, {
      jobId: input.jobId,
      workerId: input.workerId,
      executionId: execution.id,
      level: input.logLevel,
      event: input.logEvent,
      message: input.logMessage,
    });

    if (input.nextStatus === "FAILED") {
      await applyRetryOrDeadLetter(tx, {
        job: { ...job, status: "FAILED", lastError: input.error ?? null, failureCategory: input.failureCategory ?? null },
        executionId: execution.id,
        workerId: input.workerId,
        error: input.error,
        failureCategory: input.failureCategory,
      });
    }

    await propagateDependencyEffects(tx, input.jobId);

    const worker = await tx.worker.findUnique({ where: { id: input.workerId } });
    if (worker) {
      const nextCount = Math.max(0, worker.activeJobCount - 1);
      const keepStatus = worker.status === "DRAINING" || worker.status === "OFFLINE";
      await tx.worker.update({
        where: { id: input.workerId },
        data: {
          activeJobCount: nextCount,
          processedJobCount: { increment: input.nextStatus === "COMPLETED" ? 1 : 0 },
          failedJobCount: { increment: input.nextStatus === "FAILED" ? 1 : 0 },
          status: keepStatus ? worker.status : nextCount > 0 ? "BUSY" : "ACTIVE",
        },
      });
    }

    return { durationMs };
  });
}

export const jobExecutionService = {
  finalize: finish,
  async run(claimed: ClaimedJob): Promise<void> {
    const started = await markRunning(claimed.id, claimed.workerId, claimed.executionAttempt);
    if (!started) {
      await releaseWorkerSlot(claimed.workerId);
      return;
    }

    if (started.job.handler === "echo") {
      await prisma.jobLog.create({
        data: {
          jobId: claimed.id,
          workerId: claimed.workerId,
          executionId: started.executionId,
          level: "INFO",
          event: "handler",
          message: "echo",
          metadata: started.job.payload as Prisma.InputJsonValue,
        },
      });
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), started.job.timeoutMs);

    try {
      await runHandler(started.job.handler, started.job.payload, controller.signal);
      await finish({
        jobId: claimed.id,
        workerId: claimed.workerId,
        attempt: claimed.executionAttempt,
        leaseToken: claimed.leaseToken,
        nextStatus: "COMPLETED",
        executionStatus: "COMPLETED",
        logEvent: "completed",
        logMessage: "Handler completed",
        logLevel: "INFO",
      });
    } catch (error) {
      const timedOut = controller.signal.aborted || error instanceof HandlerTimeoutError;
      const handlerFailure = error instanceof HandlerFailure ? error : null;
      const message = timedOut
        ? `Handler exceeded timeout of ${started.job.timeoutMs}ms`
        : handlerFailure?.message ?? (error instanceof Error ? error.message : "Unknown handler error");
      const category: FailureCategory = timedOut
        ? "TIMEOUT"
        : (handlerFailure?.category ?? "UNKNOWN");

      await finish({
        jobId: claimed.id,
        workerId: claimed.workerId,
        attempt: claimed.executionAttempt,
        leaseToken: claimed.leaseToken,
        nextStatus: "FAILED",
        executionStatus: timedOut ? "TIMED_OUT" : "FAILED",
        error: message,
        failureCategory: category,
        logEvent: timedOut ? "timed_out" : "failed",
        logMessage: message,
        logLevel: "ERROR",
      });
    } finally {
      clearTimeout(timer);
    }
  },
};
