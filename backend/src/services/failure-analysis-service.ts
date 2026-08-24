import { createLogger } from "../utils/logger.js";
import { createFailureAnalysisProvider, isAiConfigured } from "../ai/create-provider.js";
import {
  AnalysisProviderError,
  type FailureAnalysisInput,
  type FailureAnalysisProvider,
} from "../ai/provider.js";
import { sanitizeText } from "../ai/sanitize.js";
import { jobRepository } from "../repositories/job-repository.js";
import { failureAnalysisRepository } from "../repositories/failure-analysis-repository.js";
import { notFound, validationError } from "../utils/errors.js";
import { requireQueueAccess } from "./access-service.js";

const log = createLogger("failure-analysis");

function isFailedJob(job: {
  status: string;
  lastError: string | null;
  attempts: number;
  executions?: Array<{ status: string; error: string | null }>;
}): boolean {
  if (job.status === "DEAD_LETTER" || job.status === "FAILED") {
    return true;
  }
  if (job.lastError) {
    return true;
  }
  if (job.attempts > 0 && job.status === "QUEUED") {
    return true;
  }
  return Boolean(job.executions?.some((row) => row.status === "FAILED" || row.status === "TIMED_OUT" || row.error));
}

function buildInput(job: NonNullable<Awaited<ReturnType<typeof jobRepository.findById>>>): FailureAnalysisInput {
  const executions = [...(job.executions ?? [])];
  const latest = [...executions].reverse().find((row) => row.error || row.status === "FAILED" || row.status === "TIMED_OUT") ?? executions.at(-1);
  const logs = (job.logs ?? [])
    .filter((row) => row.level === "ERROR" || row.level === "WARN" || row.event.includes("fail") || row.event.includes("timeout"))
    .slice(-12)
    .map((row) => sanitizeText(`${row.event}: ${row.message}`, 300));
  const retryHistory = executions.map(
    (row) => `attempt ${row.attempt} ${row.status}${row.error ? `: ${sanitizeText(row.error, 200)}` : ""}`,
  );
  return {
    jobName: job.handler,
    queue: job.queue.name,
    executionStatus: latest?.status ?? job.status,
    attempt: latest?.attempt ?? job.attempts,
    maxAttempts: job.maxAttempts,
    errorMessage: sanitizeText(latest?.error ?? job.lastError, 800),
    logs,
    durationMs: latest?.durationMs ?? null,
    retryHistory,
  };
}

export const failureAnalysisService = {
  isEnabled(): boolean {
    return isAiConfigured();
  },

  async get(userId: string, jobId: string) {
    const job = await jobRepository.findById(jobId);
    if (!job) {
      throw notFound("JOB_NOT_FOUND", "Job was not found");
    }
    await requireQueueAccess(userId, job.queueId, "MEMBER");
    const analysis = await failureAnalysisRepository.latestForJob(jobId);
    return {
      enabled: isAiConfigured(),
      analysis,
      source: analysis ? "ai" : null,
    };
  },

  async analyze(userId: string, jobId: string, provider: FailureAnalysisProvider = createFailureAnalysisProvider()) {
    const job = await jobRepository.findById(jobId);
    if (!job) {
      throw notFound("JOB_NOT_FOUND", "Job was not found");
    }
    await requireQueueAccess(userId, job.queueId, "MEMBER");
    if (!isFailedJob(job)) {
      throw validationError("Failure analysis is only available for failed jobs");
    }

    const input = buildInput(job);

    try {
      const result = await provider.analyze(input);
      const saved = await failureAnalysisRepository.create({
        jobId: job.id,
        executionId: job.executions?.at(-1)?.id,
        status: "READY",
        category: result.category,
        summary: result.summary,
        probableCause: result.probableCause,
        recommendation: result.recommendation,
        confidence: result.confidence,
        provider: provider.name,
        model: provider.model,
      });
      log.info({ jobId: job.id, provider: provider.name }, "Stored AI failure analysis");
      return { enabled: true, analysis: saved, source: "ai" as const };
    } catch (error) {
      const kind = error instanceof AnalysisProviderError ? error.kind : "unavailable";
      const message = error instanceof Error ? error.message : "AI provider failed";
      log.warn({ jobId: job.id, kind, err: message }, "AI failure analysis did not run");
      const saved = await failureAnalysisRepository.create({
        jobId: job.id,
        executionId: job.executions?.at(-1)?.id,
        status: kind === "disabled" ? "UNAVAILABLE" : "FAILED",
        provider: provider.name,
        model: provider.model,
        error: message,
      });
      return { enabled: isAiConfigured() && kind !== "disabled", analysis: saved, source: "ai" as const };
    }
  },
};
