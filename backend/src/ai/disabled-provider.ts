import { AnalysisProviderError, type FailureAnalysisInput, type FailureAnalysisProvider, type FailureAnalysisResult } from "./provider.js";

export class DisabledProvider implements FailureAnalysisProvider {
  readonly name = "disabled";
  readonly model = "none";

  async analyze(_input: FailureAnalysisInput): Promise<FailureAnalysisResult> {
    throw new AnalysisProviderError("disabled", "AI failure analysis is not configured");
  }
}
