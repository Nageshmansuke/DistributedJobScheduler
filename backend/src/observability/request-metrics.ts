export type RequestMetricsSnapshot = {
  startedAt: string;
  uptimeMs: number;
  requests: {
    total: number;
    success: number;
    clientError: number;
    serverError: number;
    avgDurationMs: number;
    maxDurationMs: number;
  };
};

const startedAt = new Date();

let total = 0;
let success = 0;
let clientError = 0;
let serverError = 0;
let durationSumMs = 0;
let maxDurationMs = 0;

function bucket(statusCode: number): "success" | "clientError" | "serverError" {
  if (statusCode >= 500) {
    return "serverError";
  }
  if (statusCode >= 400) {
    return "clientError";
  }
  return "success";
}

export const requestMetrics = {
  record(statusCode: number, durationMs: number): void {
    const elapsed = Math.max(0, durationMs);
    total += 1;
    durationSumMs += elapsed;
    if (elapsed > maxDurationMs) {
      maxDurationMs = elapsed;
    }
    const kind = bucket(statusCode);
    if (kind === "success") {
      success += 1;
    } else if (kind === "clientError") {
      clientError += 1;
    } else {
      serverError += 1;
    }
  },

  snapshot(): RequestMetricsSnapshot {
    return {
      startedAt: startedAt.toISOString(),
      uptimeMs: Date.now() - startedAt.getTime(),
      requests: {
        total,
        success,
        clientError,
        serverError,
        avgDurationMs: total === 0 ? 0 : Math.round(durationSumMs / total),
        maxDurationMs,
      },
    };
  },

  reset(): void {
    total = 0;
    success = 0;
    clientError = 0;
    serverError = 0;
    durationSumMs = 0;
    maxDurationMs = 0;
  },
};
