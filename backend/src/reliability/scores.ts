export const SCORE_FORMULAS = {
  successRate: "100 * completed / (completed + deadLetter + cancelled)",
  deadLetterRate: "100 * deadLetter / (completed + deadLetter + cancelled)",
  retryRate: "100 * settledWithRetry / (completed + deadLetter + cancelled)",
  workerHealthScore: "100 * (healthy + 0.5 * degraded) / workers",
  queueReliability:
    "0.50*successRate + 0.25*(100-deadLetterRate) + 0.15*workerHealthScore + 0.10*(100-retryRate); drop null terms and renormalize",
} as const;

export type ReliabilityInput = {
  completed: number;
  deadLetter: number;
  cancelled: number;
  settledWithRetry: number;
  healthyWorkers: number;
  degradedWorkers: number;
  unhealthyWorkers: number;
};

export type ReliabilityScores = {
  successRate: number | null;
  deadLetterRate: number | null;
  retryRate: number | null;
  workerHealthScore: number | null;
  queueReliability: number | null;
  sample: {
    settled: number;
    completed: number;
    deadLetter: number;
    cancelled: number;
    settledWithRetry: number;
    workers: number;
  };
};

export function percent(numerator: number, denominator: number): number | null {
  if (denominator <= 0) {
    return null;
  }
  return Math.round((1000 * numerator) / denominator) / 10;
}

function weightedAverage(parts: Array<{ weight: number; value: number | null }>): number | null {
  let weight = 0;
  let sum = 0;
  for (const part of parts) {
    if (part.value === null) {
      continue;
    }
    weight += part.weight;
    sum += part.weight * part.value;
  }
  if (weight === 0) {
    return null;
  }
  return Math.round((10 * sum) / weight) / 10;
}

export function computeReliabilityScores(input: ReliabilityInput): ReliabilityScores {
  const completed = Math.max(0, input.completed);
  const deadLetter = Math.max(0, input.deadLetter);
  const cancelled = Math.max(0, input.cancelled);
  const settled = completed + deadLetter + cancelled;
  const settledWithRetry = Math.min(settled, Math.max(0, input.settledWithRetry));
  const healthyWorkers = Math.max(0, input.healthyWorkers);
  const degradedWorkers = Math.max(0, input.degradedWorkers);
  const unhealthyWorkers = Math.max(0, input.unhealthyWorkers);
  const workers = healthyWorkers + degradedWorkers + unhealthyWorkers;

  const successRate = percent(completed, settled);
  const deadLetterRate = percent(deadLetter, settled);
  const retryRate = percent(settledWithRetry, settled);
  const workerHealthScore = percent(healthyWorkers + 0.5 * degradedWorkers, workers);

  return {
    successRate,
    deadLetterRate,
    retryRate,
    workerHealthScore,
    queueReliability: weightedAverage([
      { weight: 0.5, value: successRate },
      { weight: 0.25, value: deadLetterRate === null ? null : 100 - deadLetterRate },
      { weight: 0.15, value: workerHealthScore },
      { weight: 0.1, value: retryRate === null ? null : 100 - retryRate },
    ]),
    sample: {
      settled,
      completed,
      deadLetter,
      cancelled,
      settledWithRetry,
      workers,
    },
  };
}
