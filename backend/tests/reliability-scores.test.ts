import { describe, expect, it } from "vitest";
import { computeReliabilityScores, percent } from "../src/reliability/scores.js";

describe("percent", () => {
  it("returns null when the denominator is 0", () => {
    expect(percent(1, 0)).toBeNull();
  });

  it("rounds to one decimal", () => {
    expect(percent(1, 3)).toBe(33.3);
  });
});

describe("computeReliabilityScores", () => {
  it("is all null when there is no sample", () => {
    const scores = computeReliabilityScores({
      completed: 0,
      deadLetter: 0,
      cancelled: 0,
      settledWithRetry: 0,
      healthyWorkers: 0,
      degradedWorkers: 0,
      unhealthyWorkers: 0,
    });
    expect(scores.successRate).toBeNull();
    expect(scores.deadLetterRate).toBeNull();
    expect(scores.retryRate).toBeNull();
    expect(scores.workerHealthScore).toBeNull();
    expect(scores.queueReliability).toBeNull();
  });

  it("treats only completed settled jobs as success", () => {
    const scores = computeReliabilityScores({
      completed: 8,
      deadLetter: 2,
      cancelled: 0,
      settledWithRetry: 3,
      healthyWorkers: 1,
      degradedWorkers: 1,
      unhealthyWorkers: 0,
    });
    expect(scores.successRate).toBe(80);
    expect(scores.deadLetterRate).toBe(20);
    expect(scores.retryRate).toBe(30);
    expect(scores.workerHealthScore).toBe(75);
    expect(scores.sample.settled).toBe(10);
    expect(scores.queueReliability).toBe(78.3);
  });

  it("uses only the worker term when no jobs have settled", () => {
    const scores = computeReliabilityScores({
      completed: 0,
      deadLetter: 0,
      cancelled: 0,
      settledWithRetry: 0,
      healthyWorkers: 1,
      degradedWorkers: 0,
      unhealthyWorkers: 0,
    });
    expect(scores.successRate).toBeNull();
    expect(scores.workerHealthScore).toBe(100);
    expect(scores.queueReliability).toBe(100);
  });

  it("does not count in-flight jobs in the success denominator", () => {
    const scores = computeReliabilityScores({
      completed: 1,
      deadLetter: 0,
      cancelled: 1,
      settledWithRetry: 0,
      healthyWorkers: 0,
      degradedWorkers: 0,
      unhealthyWorkers: 0,
    });
    expect(scores.successRate).toBe(50);
    expect(scores.sample.settled).toBe(2);
  });
});
