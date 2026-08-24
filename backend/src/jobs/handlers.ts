import type { FailureCategory } from "@prisma/client";

export const JOB_HANDLERS = ["echo", "fail", "sleep", "timeout"] as const;

export type JobHandlerName = (typeof JOB_HANDLERS)[number];

export class HandlerFailure extends Error {
  readonly category: FailureCategory;

  constructor(message: string, category: FailureCategory = "APPLICATION_ERROR") {
    super(message);
    this.name = "HandlerFailure";
    this.category = category;
  }
}

export class HandlerTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`Handler exceeded timeout of ${timeoutMs}ms`);
    this.name = "HandlerTimeoutError";
  }
}

export function isJobHandler(value: string): value is JobHandlerName {
  return (JOB_HANDLERS as readonly string[]).includes(value);
}

function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new HandlerTimeoutError(ms));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new HandlerTimeoutError(ms));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function readDurationMs(payload: unknown): number {
  if (payload && typeof payload === "object" && !Array.isArray(payload) && "durationMs" in payload) {
    const value = Number((payload as { durationMs: unknown }).durationMs);
    if (Number.isFinite(value) && value >= 0) {
      return Math.min(value, 60_000);
    }
  }
  return 50;
}

export async function runHandler(name: string, payload: unknown, signal: AbortSignal): Promise<void> {
  if (!isJobHandler(name)) {
    throw new HandlerFailure(`Unknown handler ${name}`, "VALIDATION_ERROR");
  }

  switch (name) {
    case "echo":
      return;
    case "fail":
      throw new HandlerFailure("Handler fail requested", "APPLICATION_ERROR");
    case "sleep":
      await delay(readDurationMs(payload), signal);
      return;
    case "timeout":
      await delay(60_000, signal);
      return;
  }
}
