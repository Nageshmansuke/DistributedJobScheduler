import type { RetryStrategy } from "@prisma/client";

export type BackoffPolicy = {
  strategy: RetryStrategy;
  baseDelayMs: number;
  maxDelayMs: number;
  jitterEnabled: boolean;
};

export function computeBackoffMs(
  policy: BackoffPolicy,
  failedAttempt: number,
  random: () => number = Math.random,
): number {
  const attempt = Math.max(1, failedAttempt);
  let delay = policy.baseDelayMs;

  if (policy.strategy === "LINEAR") {
    delay = policy.baseDelayMs * attempt;
  } else if (policy.strategy === "EXPONENTIAL") {
    const shift = Math.min(attempt - 1, 16);
    delay = policy.baseDelayMs * 2 ** shift;
  }

  delay = Math.min(Math.max(0, delay), Math.max(0, policy.maxDelayMs));

  if (policy.jitterEnabled) {
    const sample = random();
    const unit = Number.isFinite(sample) ? Math.min(1, Math.max(0, sample)) : 0;
    delay = Math.min(delay, Math.floor(unit * (delay + 1)));
  }

  return delay;
}
