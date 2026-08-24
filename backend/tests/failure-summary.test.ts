import { describe, expect, it } from "vitest";
import { summarizeFailure } from "../src/reliability/failure-summary.js";

describe("summarizeFailure", () => {
  it("is null for a successful or unused job", () => {
    expect(
      summarizeFailure({
        status: "COMPLETED",
        handler: "echo",
        attempts: 1,
        maxAttempts: 3,
      }),
    ).toBeNull();
    expect(
      summarizeFailure({
        status: "QUEUED",
        handler: "echo",
        attempts: 0,
        maxAttempts: 3,
      }),
    ).toBeNull();
  });

  it("explains a purposeful fail handler that is waiting to retry", () => {
    const diagnostic = summarizeFailure({
      status: "QUEUED",
      handler: "fail",
      attempts: 1,
      maxAttempts: 2,
      lastError: "Handler fail requested",
      failureCategory: "APPLICATION_ERROR",
      workerId: "worker-1",
    });
    expect(diagnostic?.source).toBe("rules");
    expect(diagnostic?.whatFailed).toContain("waiting to retry");
    expect(diagnostic?.probableReason).toContain("fail handler");
    expect(diagnostic?.attempts).toBe(1);
    expect(diagnostic?.workerId).toBe("worker-1");
    expect(diagnostic?.recommendedAction).toContain("available_at");
  });

  it("recommends replay on an OPEN dead letter after timeout", () => {
    const diagnostic = summarizeFailure({
      status: "DEAD_LETTER",
      handler: "timeout",
      attempts: 1,
      maxAttempts: 1,
      failureCategory: "TIMEOUT",
      lastError: "Handler exceeded timeout of 10ms",
      executions: [{ status: "TIMED_OUT", workerId: "w2", failureCategory: "TIMEOUT", error: "timed out" }],
      deadLetter: { status: "OPEN" },
    });
    expect(diagnostic?.probableReason).toContain("timeout_ms");
    expect(diagnostic?.workerId).toBe("w2");
    expect(diagnostic?.recommendedAction).toMatch(/Replay|timeoutMs/);
  });
});
