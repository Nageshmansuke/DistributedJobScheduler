import { env } from "../config/env.js";
import { DisabledProvider } from "./disabled-provider.js";
import { GeminiProvider, resolveGeminiModel } from "./gemini-provider.js";
import { OpenAIProvider } from "./openai-provider.js";
import { AnalysisProviderError, type FailureAnalysisInput, type FailureAnalysisProvider, type FailureAnalysisResult } from "./provider.js";

export function isAiConfigured(): boolean {
  return Boolean(env.AI_API_KEY && env.AI_API_KEY.trim().length > 0);
}

export function normalizeProviderName(raw: string | undefined): string {
  return (raw ?? "").trim().toLowerCase();
}

class UnsupportedProvider implements FailureAnalysisProvider {
  readonly name = "unsupported";
  readonly model = "none";

  constructor(private readonly requested: string) {}

  async analyze(_input: FailureAnalysisInput): Promise<FailureAnalysisResult> {
    throw new AnalysisProviderError(
      "unavailable",
      `Unknown AI_PROVIDER "${this.requested.trim()}". Use openai or gemini.`,
    );
  }
}

export function selectFailureAnalysisProvider(opts: {
  provider: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
}): FailureAnalysisProvider {
  if (!opts.apiKey.trim()) {
    return new DisabledProvider();
  }
  const provider = normalizeProviderName(opts.provider);
  if (provider === "openai" || provider === "") {
    return new OpenAIProvider(opts.apiKey, opts.model, opts.timeoutMs);
  }
  if (provider === "gemini" || provider === "google" || provider === "google-ai" || provider === "googleai") {
    return new GeminiProvider(opts.apiKey, resolveGeminiModel(opts.model), opts.timeoutMs);
  }
  return new UnsupportedProvider(opts.provider);
}

export function createFailureAnalysisProvider(): FailureAnalysisProvider {
  return selectFailureAnalysisProvider({
    provider: env.AI_PROVIDER,
    apiKey: env.AI_API_KEY,
    model: env.AI_MODEL,
    timeoutMs: env.AI_TIMEOUT_MS,
  });
}
