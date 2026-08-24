import { isAnalysisCategory } from "./categories.js";
import { AnalysisProviderError, type FailureAnalysisResult } from "./provider.js";

export function parseJsonContent(content: string): unknown {
  const trimmed = content.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const raw = (fenced?.[1] ?? trimmed).trim();
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new AnalysisProviderError("invalid", "AI provider returned invalid JSON");
  }
}

export function parseAnalysisResponse(raw: unknown): FailureAnalysisResult {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new AnalysisProviderError("invalid", "AI response was not a JSON object");
  }
  const body = raw as Record<string, unknown>;
  if (!isAnalysisCategory(body.category)) {
    throw new AnalysisProviderError("invalid", "AI response category is not allowed");
  }
  const summary = asNonEmptyString(body.summary, "summary");
  const probableCause = asNonEmptyString(body.probableCause, "probableCause");
  const recommendation = asNonEmptyString(body.recommendation, "recommendation");
  const confidence = asConfidence(body.confidence);
  return {
    category: body.category,
    summary: summary.slice(0, 1000),
    probableCause: probableCause.slice(0, 1000),
    recommendation: recommendation.slice(0, 1000),
    confidence,
  };
}

function asNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new AnalysisProviderError("invalid", `AI response ${field} is missing`);
  }
  return value.trim();
}

function asConfidence(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1) {
    throw new AnalysisProviderError("invalid", "AI response confidence must be a number between 0 and 1");
  }
  return Math.round(value * 100) / 100;
}
