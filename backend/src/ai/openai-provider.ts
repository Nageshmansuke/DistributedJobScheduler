import { env } from "../config/env.js";
import { FAILURE_ANALYSIS_SYSTEM_PROMPT } from "./prompt.js";
import { AnalysisProviderError, type FailureAnalysisInput, type FailureAnalysisProvider, type FailureAnalysisResult } from "./provider.js";
import { parseAnalysisResponse, parseJsonContent } from "./validate-response.js";

export class OpenAIProvider implements FailureAnalysisProvider {
  readonly name = "openai";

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
      const response = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          authorization: `Bearer ${this.apiKey}`,
          "content-type": "application/json",
        },
        signal: controller.signal,
        body: JSON.stringify({
          model: this.model,
          temperature: 0.1,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: FAILURE_ANALYSIS_SYSTEM_PROMPT },
            { role: "user", content: JSON.stringify(input) },
          ],
        }),
      });
      if (!response.ok) {
        throw new AnalysisProviderError(
          response.status === 429 ? "unavailable" : "unavailable",
          `AI provider returned HTTP ${response.status}`,
        );
      }
      const payload = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const content = payload.choices?.[0]?.message?.content;
      if (!content) {
        throw new AnalysisProviderError("invalid", "AI provider returned an empty completion");
      }
      return parseAnalysisResponse(parseJsonContent(content));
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
