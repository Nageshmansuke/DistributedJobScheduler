import { describe, expect, it } from "vitest";
import { computeBackoffMs } from "../src/jobs/backoff.js";

const base = {
  baseDelayMs: 1000,
  maxDelayMs: 8000,
  jitterEnabled: false,
} as const;

describe("computeBackoffMs", () => {
  it("uses a constant delay for FIXED", () => {
    const policy = { ...base, strategy: "FIXED" as const };
    expect(computeBackoffMs(policy, 1)).toBe(1000);
    expect(computeBackoffMs(policy, 4)).toBe(1000);
  });

  it("scales LINEAR by the failed attempt", () => {
    const policy = { ...base, strategy: "LINEAR" as const };
    expect(computeBackoffMs(policy, 1)).toBe(1000);
    expect(computeBackoffMs(policy, 3)).toBe(3000);
  });

  it("doubles EXPONENTIAL from the first failure", () => {
    const policy = { ...base, strategy: "EXPONENTIAL" as const };
    expect(computeBackoffMs(policy, 1)).toBe(1000);
    expect(computeBackoffMs(policy, 2)).toBe(2000);
    expect(computeBackoffMs(policy, 4)).toBe(8000);
  });

  it("caps at maxDelayMs", () => {
    const policy = { ...base, strategy: "EXPONENTIAL" as const, maxDelayMs: 2500 };
    expect(computeBackoffMs(policy, 4)).toBe(2500);
  });

  it("applies full jitter in [0, delay]", () => {
    const policy = { ...base, strategy: "FIXED" as const, jitterEnabled: true };
    expect(computeBackoffMs(policy, 1, () => 0)).toBe(0);
    expect(computeBackoffMs(policy, 1, () => 1)).toBe(1000);
    expect(computeBackoffMs(policy, 1, () => 0.5)).toBe(500);
  });
});
