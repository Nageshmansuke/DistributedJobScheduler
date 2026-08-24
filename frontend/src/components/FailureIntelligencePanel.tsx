import { StatusPill } from "./StatusPill";
import type { FailureAnalysis } from "../types/api";

export function FailureIntelligencePanel({
  analysis,
  enabled,
  loading,
  error,
  onAnalyze,
}: {
  analysis: FailureAnalysis | null;
  enabled: boolean;
  loading: boolean;
  error: string | null;
  onAnalyze: () => void;
}) {
  return (
    <section className="mb-6 rounded-xl border border-violet-500/30 bg-violet-500/5 p-4 text-sm">
      <div className="mb-2 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="text-sm font-semibold text-violet-200">Failure Intelligence</h2>
        <button type="button" onClick={onAnalyze} disabled={loading} className="pq-btn-secondary text-violet-100">
          {loading ? "Analyzing…" : "Analyze with AI"}
        </button>
      </div>
      <p className="text-xs text-slate-500">AI-generated analysis. Not used to execute or mutate jobs.</p>
      {error ? <p className="mt-2 text-sm text-rose-300">{error}</p> : null}
      {!enabled && !analysis ? (
        <p className="mt-3 text-sm text-slate-400">AI is not configured on this API. The scheduler still runs without it.</p>
      ) : null}
      {analysis?.status === "READY" ? (
        <dl className="mt-3 grid gap-2 md:grid-cols-2">
          <div>
            <dt className="text-xs uppercase tracking-wide text-slate-500">Category</dt>
            <dd>
              <StatusPill value={analysis.category ?? "UNKNOWN"} />
            </dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wide text-slate-500">Confidence</dt>
            <dd>{analysis.confidence === null ? "—" : `${Math.round(analysis.confidence * 100)}%`}</dd>
          </div>
          <div className="md:col-span-2">
            <dt className="text-xs uppercase tracking-wide text-slate-500">Summary</dt>
            <dd>{analysis.summary}</dd>
          </div>
          <div className="md:col-span-2">
            <dt className="text-xs uppercase tracking-wide text-slate-500">Likely cause</dt>
            <dd>{analysis.probableCause}</dd>
          </div>
          <div className="md:col-span-2">
            <dt className="text-xs uppercase tracking-wide text-slate-500">Recommendation</dt>
            <dd>{analysis.recommendation}</dd>
          </div>
        </dl>
      ) : null}
      {analysis && analysis.status !== "READY" ? (
        <p className="mt-3 text-sm text-amber-200">
          Analysis {analysis.status.toLowerCase()}
          {analysis.error ? `: ${analysis.error}` : ""}
        </p>
      ) : null}
    </section>
  );
}
