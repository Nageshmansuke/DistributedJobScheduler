import type { FailureCategory } from "@prisma/client";

export const FAILURE_ANALYSIS_CATEGORIES = [
  "TIMEOUT",
  "NETWORK_ERROR",
  "DATABASE_ERROR",
  "VALIDATION_ERROR",
  "AUTHENTICATION_ERROR",
  "AUTHORIZATION_ERROR",
  "RESOURCE_ERROR",
  "APPLICATION_ERROR",
  "UNKNOWN",
] as const satisfies readonly FailureCategory[];

export type AnalysisCategory = (typeof FAILURE_ANALYSIS_CATEGORIES)[number];

export function isAnalysisCategory(value: unknown): value is AnalysisCategory {
  return typeof value === "string" && (FAILURE_ANALYSIS_CATEGORIES as readonly string[]).includes(value);
}
