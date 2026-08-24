import { afterEach, describe, expect, it } from "vitest";
import { selectFailureAnalysisProvider } from "../src/ai/create-provider.js";
import { GeminiProvider, extractGeminiText, normalizeGeminiModel, resolveGeminiModel } from "../src/ai/gemini-provider.js";
import { AnalysisProviderError, type FailureAnalysisInput } from "../src/ai/provider.js";
import { parseJsonContent } from "../src/ai/validate-response.js";

const sampleInput: FailureAnalysisInput = {
  jobName: "fail",
  queue: "inbox",
  executionStatus: "FAILED",
  attempt: 1,
  maxAttempts: 1,
  errorMessage: "Connection refused",
  logs: ["job.failed: Connection refused"],
  durationMs: 12,
  retryHistory: ["attempt 1 FAILED: Connection refused"],
};

const validAnalysis = {
  category: "NETWORK_ERROR",
  summary: "The downstream service refused the connection.",
  probableCause: "Payment service was not reachable from the worker.",
  recommendation: "Retry with backoff and check downstream health.",
  confidence: 0.81,
};

describe("Gemini model names", () => {
  it("normalizes Studio-style labels to API model ids", () => {
    expect(normalizeGeminiModel("Gemini-3.5-Flash-Lite")).toBe("gemini-3.5-flash-lite");
    expect(normalizeGeminiModel("models/gemini-3.5-flash-lite")).toBe("gemini-3.5-flash-lite");
    expect(resolveGeminiModel("gpt-4o-mini")).toBe("gemini-3.5-flash-lite");
  });
});

describe("Gemini response parsing", () => {
  it("joins non-thought text parts", () => {
    const text = extractGeminiText({
      candidates: [
        {
          content: {
            parts: [{ thought: true, text: "ignore" }, { text: JSON.stringify(validAnalysis) }],
          },
        },
      ],
    });
    expect(parseJsonContent(text)).toMatchObject({ category: "NETWORK_ERROR" });
  });

  it("accepts fenced JSON", () => {
    const parsed = parseJsonContent("```json\n" + JSON.stringify(validAnalysis) + "\n```");
    expect(parsed).toMatchObject({ category: "NETWORK_ERROR", confidence: 0.81 });
  });
});

describe("GeminiProvider", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("parses a generateContent JSON body", async () => {
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: JSON.stringify(validAnalysis) }] } }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );

    const provider = new GeminiProvider("test-key", "gemini-3.5-flash-lite", 1000);
    const result = await provider.analyze(sampleInput);
    expect(result.category).toBe("NETWORK_ERROR");
    expect(result.confidence).toBe(0.81);
  });

  it("surfaces Gemini HTTP error messages", async () => {
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ error: { message: "API key not valid. Please pass a valid API key.", status: "INVALID_ARGUMENT" } }), {
        status: 400,
        headers: { "content-type": "application/json" },
      });

    const provider = new GeminiProvider("bad-key", "gemini-3.5-flash-lite", 1000);
    await expect(provider.analyze(sampleInput)).rejects.toMatchObject({
      kind: "unavailable",
      message: expect.stringMatching(/API key not valid/i),
    });
  });
});

describe("selectFailureAnalysisProvider", () => {
  it("routes Gemini aliases to the Gemini client", () => {
    const provider = selectFailureAnalysisProvider({
      provider: "Gemini",
      apiKey: "test-key",
      model: "Gemini-3.5-Flash-Lite",
      timeoutMs: 1000,
    });
    expect(provider.name).toBe("gemini");
    expect(provider.model).toBe("gemini-3.5-flash-lite");
  });

  it("rejects unknown providers with a clear error instead of looking unconfigured", async () => {
    const provider = selectFailureAnalysisProvider({
      provider: "claude",
      apiKey: "test-key",
      model: "anything",
      timeoutMs: 1000,
    });
    expect(provider.name).toBe("unsupported");
    await expect(provider.analyze(sampleInput)).rejects.toBeInstanceOf(AnalysisProviderError);
    await expect(provider.analyze(sampleInput)).rejects.toThrow(/openai or gemini/i);
  });
});
