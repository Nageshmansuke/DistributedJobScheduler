export type FailureDiagnostic = {
  source: "rules";
  whatFailed: string;
  probableReason: string;
  attempts: number;
  maxAttempts: number;
  workerId: string | null;
  recommendedAction: string;
};

export type FailureDiagnosticInput = {
  status: string;
  handler: string;
  attempts: number;
  maxAttempts: number;
  lastError?: string | null;
  failureCategory?: string | null;
  workerId?: string | null;
  availableAt?: Date | string | null;
  executions?: Array<{
    status: string;
    workerId?: string | null;
    failureCategory?: string | null;
    error?: string | null;
  }>;
  deadLetter?: { status: string; workerId?: string | null } | null;
};

function latestFailedExecution(input: FailureDiagnosticInput) {
  const executions = input.executions ?? [];
  for (let index = executions.length - 1; index >= 0; index -= 1) {
    const row = executions[index];
    if (row && (row.error || row.status === "FAILED" || row.status === "TIMED_OUT")) {
      return row;
    }
  }
  return executions[executions.length - 1] ?? null;
}

function reasonFor(category: string | null | undefined, lastError: string | null | undefined, handler: string): string {
  switch (category) {
    case "TIMEOUT":
      return "The handler exceeded jobs.timeout_ms. The execution is TIMED_OUT.";
    case "APPLICATION_ERROR":
      return handler === "fail"
        ? "The allowlisted fail handler threw on purpose."
        : "The handler threw an application error.";
    case "VALIDATION_ERROR":
      return "The handler or payload failed validation.";
    case "NETWORK_ERROR":
      return "A network error was recorded on the attempt.";
    case "DATABASE_ERROR":
      return "A database error was recorded on the attempt.";
    default:
      return lastError?.trim() || "The attempt failed. Inspect job_executions and job_logs.";
  }
}

function actionFor(input: FailureDiagnosticInput, category: string | null): string {
  const dead = input.deadLetter?.status;
  if (input.status === "DEAD_LETTER" || dead === "OPEN") {
    if (dead === "DISCARDED") {
      return "Discarded. No further automatic retries.";
    }
    if (dead === "REPLAYED") {
      return "Already replayed. Wait for a worker to claim the new QUEUED cycle.";
    }
    if (category === "TIMEOUT" || category === "NETWORK_ERROR") {
      return "Transient-looking failure. Replay (MANAGER+) to reset attempts, or raise timeoutMs before the next cycle.";
    }
    return "Replay (MANAGER+) to reset the retry budget, or discard if the failure is permanent.";
  }
  if (input.status === "QUEUED" && input.attempts > 0) {
    return "Waiting for available_at. A worker will claim this; do not create a second job.";
  }
  if (input.status === "RETRYING" || input.status === "FAILED") {
    return "Finish transaction is applying retry or DLQ. Refresh the job.";
  }
  if (input.status === "CANCELLED") {
    return "Cancelled. It will not be claimed.";
  }
  return "Inspect the execution timeline. Scheduler and workers are independent of this summary.";
}

export function summarizeFailure(input: FailureDiagnosticInput): FailureDiagnostic | null {
  const last = latestFailedExecution(input);
  const category = last?.failureCategory ?? input.failureCategory ?? null;
  const lastError = last?.error ?? input.lastError ?? null;
  const failed =
    Boolean(lastError) ||
    Boolean(input.deadLetter) ||
    input.status === "FAILED" ||
    input.status === "RETRYING" ||
    input.status === "DEAD_LETTER" ||
    (input.status === "QUEUED" && input.attempts > 0);

  if (!failed) {
    return null;
  }

  const workerId = last?.workerId ?? input.workerId ?? input.deadLetter?.workerId ?? null;
  const what =
    input.status === "DEAD_LETTER"
      ? `${input.handler} exhausted attempts and is DEAD_LETTER`
      : input.status === "QUEUED" && input.attempts > 0
        ? `${input.handler} failed and is waiting to retry`
        : `${input.handler} is ${input.status}`;

  return {
    source: "rules",
    whatFailed: what,
    probableReason: reasonFor(category, lastError, input.handler),
    attempts: input.attempts,
    maxAttempts: input.maxAttempts,
    workerId,
    recommendedAction: actionFor(input, category),
  };
}
