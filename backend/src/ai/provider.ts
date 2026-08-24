import type { AnalysisCategory } from "./categories.js";

export type FailureAnalysisInput = {
  jobName: string;
  queue: string;
  executionStatus: string;
  attempt: number;
  maxAttempts: number;
  errorMessage: string;
  logs: string[];
  durationMs: number | null;
  retryHistory: string[];
};

export type FailureAnalysisResult = {
  category: AnalysisCategory;
  summary: string;
  probableCause: string;
  recommendation: string;
  confidence: number;
};

export class AnalysisProviderError extends Error {
  readonly kind: "timeout" | "unavailable" | "invalid" | "disabled";

  constructor(kind: AnalysisProviderError["kind"], message: string) {
    super(message);
    this.name = "AnalysisProviderError";
    this.kind = kind;
  }
}

export interface FailureAnalysisProvider {
  readonly name: string;
  readonly model: string;
  analyze(input: FailureAnalysisInput, signal?: AbortSignal): Promise<FailureAnalysisResult>;
}
