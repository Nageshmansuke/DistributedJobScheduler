import { env } from "../config/env.js";
import { FAILURE_ANALYSIS_SYSTEM_PROMPT } from "./prompt.js";
import { AnalysisProviderError, type FailureAnalysisInput, type FailureAnalysisProvider, type FailureAnalysisResult } from "./provider.js";
import { parseAnalysisResponse, parseJsonContent } from "./validate-response.js";

type GeminiPart = {
  text?: string;
  thought?: boolean;
};

type GeminiResponse = {
  candidates?: Array<{
    content?: { parts?: GeminiPart[] };
    finishReason?: string;
  }>;
  promptFeedback?: { blockReason?: string };
  error?: { message?: string; status?: string };
};

export function normalizeGeminiModel(raw: string): string {
  let model = raw.trim().replace(/\s+/g, "-").toLowerCase();
  if (model.startsWith("models/")) {
    model = model.slice("models/".length);
  }
  return model;
}

export function resolveGeminiModel(raw: string): string {
  const normalized = normalizeGeminiModel(raw);
  if (!normalized || normalized === "gpt-4o-mini") {
    return "gemini-3.5-flash-lite";
  }
  return normalized;
}

export function extractGeminiText(payload: unknown): string {
  if (typeof payload !== "object" || payload === null) {
    throw new AnalysisProviderError("invalid", "AI provider returned an empty completion");
  }
  const body = payload as GeminiResponse;
  if (body.promptFeedback?.blockReason) {
    throw new AnalysisProviderError("invalid", `Gemini blocked the prompt (${body.promptFeedback.blockReason})`);
  }
  const parts = body.candidates?.[0]?.content?.parts ?? [];
  const text = parts
    .filter((part) => !part.thought && typeof part.text === "string")
    .map((part) => part.text as string)
    .join("")
    .trim();
  if (!text) {
    throw new AnalysisProviderError("invalid", "AI provider returned an empty completion");
  }
  return text;
}

function geminiErrorMessage(status: number, payload: unknown): string {
  if (typeof payload === "object" && payload !== null) {
    const message = (payload as GeminiResponse).error?.message?.replace(/\s+/g, " ").trim();
    if (message) {
      return `Gemini HTTP ${status}: ${message.slice(0, 240)}`;
    }
  }
  return `AI provider returned HTTP ${status}`;
}

export class GeminiProvider implements FailureAnalysisProvider {
  readonly name = "gemini";

  constructor(
    private readonly apiKey: string,
    readonly model: string,
    private readonly timeoutMs = env.AI_TIMEOUT_MS,
  ) {}

  async analyze(input: FailureAnalysisInput, signal?: AbortSignal): Promise<FailureAnalysisResult> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    const onAbort = () => controller.abort();
    signal?.addEventListener("abort", onAbort);
    try {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-goog-api-key": this.apiKey,
          },
          signal: controller.signal,
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: FAILURE_ANALYSIS_SYSTEM_PROMPT }] },
            contents: [{ role: "user", parts: [{ text: JSON.stringify(input) }] }],
            generationConfig: {
              responseMimeType: "application/json",
            },
          }),
        },
      );
      const payload = (await response.json().catch(() => null)) as unknown;
      if (!response.ok) {
        throw new AnalysisProviderError(
          response.status === 429 ? "unavailable" : "unavailable",
          geminiErrorMessage(response.status, payload),
        );
      }
      return parseAnalysisResponse(parseJsonContent(extractGeminiText(payload)));
    } catch (error) {
      if (error instanceof AnalysisProviderError) {
        throw error;
      }
      if (controller.signal.aborted) {
        throw new AnalysisProviderError("timeout", "AI provider timed out");
      }
      throw new AnalysisProviderError("unavailable", "AI provider is unavailable");
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }
  }
}
