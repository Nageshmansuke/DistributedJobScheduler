import type { FailureCategory, Job, Prisma } from "@prisma/client";
import { computeBackoffMs } from "../jobs/backoff.js";
import { assertTransition } from "../jobs/state-machine.js";

const FALLBACK_POLICY = {
  strategy: "EXPONENTIAL" as const,
  baseDelayMs: 5000,
  maxDelayMs: 300_000,
  jitterEnabled: true,
};

export async function applyRetryOrDeadLetter(
  tx: Prisma.TransactionClient,
  input: {
    job: Job;
    executionId?: string;
    workerId: string | null;
    error?: string | null;
    failureCategory?: FailureCategory | null;
  },
): Promise<void> {
  const { job } = input;
  if (job.attempts < job.maxAttempts) {
    assertTransition("FAILED", "RETRYING");
    assertTransition("RETRYING", "QUEUED");
    const policy = await tx.retryPolicy.findUnique({ where: { queueId: job.queueId } });
    const delayMs = computeBackoffMs(policy ?? FALLBACK_POLICY, job.attempts);
    const availableAt = new Date(Date.now() + delayMs);
    await tx.job.update({
      where: { id: job.id },
      data: {
        status: "QUEUED",
        availableAt,
        workerId: null,
        claimedAt: null,
        startedAt: null,
        completedAt: null,
        leaseToken: null,
      },
    });
    await tx.jobLog.create({
      data: {
        jobId: job.id,
        workerId: input.workerId,
        executionId: input.executionId || undefined,
        level: "INFO",
        event: "retry_scheduled",
        message: `Retry scheduled in ${delayMs}ms (attempt ${job.attempts}/${job.maxAttempts})`,
        metadata: {
          delayMs,
          availableAt: availableAt.toISOString(),
          strategy: (policy ?? FALLBACK_POLICY).strategy,
          failedAttempt: job.attempts,
        },
      },
    });
    return;
  }

  assertTransition("FAILED", "DEAD_LETTER");
  const category = input.failureCategory ?? job.failureCategory ?? "UNKNOWN";
  await tx.job.update({
    where: { id: job.id },
    data: { status: "DEAD_LETTER" },
  });
  await tx.deadLetterJob.upsert({
    where: { jobId: job.id },
    create: {
      jobId: job.id,
      queueId: job.queueId,
      workerId: input.workerId,
      reason: `Max attempts (${job.maxAttempts}) exhausted`,
      lastError: input.error ?? job.lastError,
      attemptCount: job.attempts,
      failureCategory: category,
      payload: job.payload as Prisma.InputJsonValue,
      status: "OPEN",
    },
    update: {
      workerId: input.workerId,
      reason: `Max attempts (${job.maxAttempts}) exhausted`,
      lastError: input.error ?? job.lastError,
      attemptCount: job.attempts,
      failureCategory: category,
      payload: job.payload as Prisma.InputJsonValue,
      status: "OPEN",
    },
  });
  await tx.jobLog.create({
    data: {
      jobId: job.id,
      workerId: input.workerId,
      executionId: input.executionId || undefined,
      level: "ERROR",
      event: "dead_lettered",
      message: `Moved to dead letter after ${job.attempts} attempt(s)`,
    },
  });
}
