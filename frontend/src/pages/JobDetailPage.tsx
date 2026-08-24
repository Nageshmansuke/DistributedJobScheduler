import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { DataTable } from "../components/DataTable";
import { ErrorBanner } from "../components/ErrorBanner";
import { FailureIntelligencePanel } from "../components/FailureIntelligencePanel";
import { PageHeader } from "../components/PageHeader";
import { PriorityChip } from "../components/PriorityChip";
import { StatusPill } from "../components/StatusPill";
import { WorkflowGraph } from "../components/WorkflowGraph";
import { apiErrorMessage, jobApi } from "../services/api";
import type { FailureAnalysis, FailureDiagnostic, Job, Workflow } from "../types/api";
import { formatTime } from "../utils/format";

export function JobDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [job, setJob] = useState<Job | null>(null);
  const [diagnostic, setDiagnostic] = useState<FailureDiagnostic | null>(null);
  const [workflow, setWorkflow] = useState<Workflow | null>(null);
  const [analysis, setAnalysis] = useState<FailureAnalysis | null>(null);
  const [aiEnabled, setAiEnabled] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [dependsOnJobId, setDependsOnJobId] = useState("");
  const [failurePolicy, setFailurePolicy] = useState<"BLOCK" | "SKIP" | "CONTINUE">("BLOCK");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function load() {
    if (!id) {
      return;
    }
    const result = await jobApi.get(id);
    setJob(result.job);
    setDiagnostic(result.diagnostic);
    const [graph, intelligence] = await Promise.all([
      jobApi.workflow(id),
      jobApi.failureAnalysis(id).catch(() => ({ enabled: false, analysis: null, source: null })),
    ]);
    setWorkflow(graph.workflow);
    setAiEnabled(intelligence.enabled);
    setAnalysis(intelligence.analysis);
  }

  useEffect(() => {
    void load().catch((err) => setError(apiErrorMessage(err)));
  }, [id]);

  async function cancel() {
    if (!id) {
      return;
    }
    setPending(true);
    try {
      await jobApi.cancel(id);
      await load();
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setPending(false);
    }
  }

  async function addDependency() {
    if (!id || !dependsOnJobId.trim()) {
      return;
    }
    setPending(true);
    try {
      await jobApi.addDependency(id, { dependsOnJobId: dependsOnJobId.trim(), failurePolicy });
      setDependsOnJobId("");
      await load();
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setPending(false);
    }
  }

  async function removeDependency(jobId: string, dependencyId: string) {
    setPending(true);
    try {
      await jobApi.removeDependency(jobId, dependencyId);
      await load();
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setPending(false);
    }
  }

  async function analyze() {
    if (!id) {
      return;
    }
    setAiLoading(true);
    setAiError(null);
    try {
      const result = await jobApi.requestFailureAnalysis(id);
      setAiEnabled(result.enabled);
      setAnalysis(result.analysis);
    } catch (err) {
      setAiError(apiErrorMessage(err));
    } finally {
      setAiLoading(false);
    }
  }

  if (!job) {
    return <ErrorBanner message={error ?? "Loading job…"} />;
  }

  const canCancel = job.status === "QUEUED" || job.status === "SCHEDULED";
  const showIntelligence = Boolean(
    job.lastError || job.status === "DEAD_LETTER" || job.status === "FAILED" || (job.attempts > 0 && job.status === "QUEUED"),
  );

  return (
    <div>
      <PageHeader
        title={`Job ${job.id.slice(0, 8)}`}
        description={`${job.handler} · ${job.kind}`}
        actions={
          canCancel ? (
            <button type="button" onClick={() => void cancel()} disabled={pending} className="pq-btn-secondary">
              Cancel
            </button>
          ) : null
        }
      />
      <ErrorBanner message={error} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <StatusPill value={job.status} />
        <PriorityChip value={job.priority} />
        <span className="text-sm text-slate-400">
          attempts {job.attempts}/{job.maxAttempts}
        </span>
        <Link to={`/queues/${job.queueId}`} className="pq-link text-sm">
          Queue {job.queue?.name ?? job.queueId.slice(0, 8)}
        </Link>
      </div>
      {job.lastError ? <p className="mb-4 text-sm text-rose-300">{job.lastError}</p> : null}

      <section className="pq-card mb-6 p-4">
        <h2 className="mb-3 text-sm font-semibold text-slate-200">Workflow</h2>
        {workflow ? (
          <WorkflowGraph
            workflow={workflow}
            originJobId={job.id}
            removing={pending}
            onRemove={(jobId, dependencyId) => void removeDependency(jobId, dependencyId)}
          />
        ) : (
          <p className="text-sm text-slate-500">Loading workflow…</p>
        )}
        <form
          className="mt-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap"
          onSubmit={(event) => {
            event.preventDefault();
            void addDependency();
          }}
        >
          <input
            value={dependsOnJobId}
            onChange={(event) => setDependsOnJobId(event.target.value)}
            placeholder="Depends on job UUID"
            className="pq-input sm:w-72"
          />
          <select
            value={failurePolicy}
            onChange={(event) => setFailurePolicy(event.target.value as "BLOCK" | "SKIP" | "CONTINUE")}
            className="pq-select"
          >
            <option value="BLOCK">BLOCK</option>
            <option value="SKIP">SKIP</option>
            <option value="CONTINUE">CONTINUE</option>
          </select>
          <button type="submit" disabled={pending} className="pq-btn-secondary">
            Add dependency
          </button>
        </form>
      </section>

      {showIntelligence ? (
        <FailureIntelligencePanel
          analysis={analysis}
          enabled={aiEnabled}
          loading={aiLoading}
          error={aiError}
          onAnalyze={() => void analyze()}
        />
      ) : null}

      {diagnostic ? (
        <section className="mb-6 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-sm">
          <h2 className="mb-2 text-sm font-semibold text-amber-200">Failure diagnostic</h2>
          <p className="text-xs text-slate-500">Rule-based. Not an LLM. Never used on the claim path.</p>
          <dl className="mt-3 grid gap-2 md:grid-cols-2">
            <div>
              <dt className="text-xs uppercase tracking-wide text-slate-500">What failed</dt>
              <dd>{diagnostic.whatFailed}</dd>
            </div>
            <div>
              <dt className="text-xs uppercase tracking-wide text-slate-500">Attempts</dt>
              <dd>
                {diagnostic.attempts}/{diagnostic.maxAttempts}
              </dd>
            </div>
            <div>
              <dt className="text-xs uppercase tracking-wide text-slate-500">Probable reason</dt>
              <dd>{diagnostic.probableReason}</dd>
            </div>
            <div>
              <dt className="text-xs uppercase tracking-wide text-slate-500">Worker</dt>
              <dd className="font-mono text-xs">
                {diagnostic.workerId ? (
                  <Link to={`/workers/${diagnostic.workerId}`} className="pq-link">
                    {diagnostic.workerId.slice(0, 8)}
                  </Link>
                ) : (
                  "—"
                )}
              </dd>
            </div>
            <div className="md:col-span-2">
              <dt className="text-xs uppercase tracking-wide text-slate-500">Recommended next action</dt>
              <dd>{diagnostic.recommendedAction}</dd>
            </div>
          </dl>
        </section>
      ) : null}

      <section className="mb-6">
        <h2 className="mb-2 text-sm font-semibold text-slate-200">Executions</h2>
        <DataTable
          rows={job.executions ?? []}
          rowKey={(execution) => execution.id}
          empty={<p className="text-sm text-slate-500">No executions yet.</p>}
          columns={[
            { header: "Attempt", cell: (execution) => execution.attempt },
            { header: "Status", cell: (execution) => <StatusPill value={execution.status} /> },
            {
              header: "Worker",
              cell: (execution) =>
                execution.workerId ? (
                  <Link to={`/workers/${execution.workerId}`} className="pq-link font-mono text-xs">
                    {execution.workerId.slice(0, 8)}
                  </Link>
                ) : (
                  "—"
                ),
            },
            {
              header: "Started",
              cell: (execution) => <span className="text-slate-400">{formatTime(execution.startedAt)}</span>,
            },
            {
              header: "Finished",
              cell: (execution) => <span className="text-slate-400">{formatTime(execution.finishedAt)}</span>,
            },
            {
              header: "Error",
              cell: (execution) => <span className="text-rose-300">{execution.error ?? "—"}</span>,
            },
          ]}
        />
      </section>

      <section>
        <h2 className="mb-2 text-sm font-semibold text-slate-200">Logs</h2>
        <ul className="space-y-2">
          {(job.logs ?? []).map((log) => (
            <li key={log.id} className="rounded-lg border border-slate-800/80 bg-slate-900/40 px-3 py-2 text-sm">
              <span className="text-slate-500">{formatTime(log.createdAt)}</span>{" "}
              <StatusPill value={log.level} /> {log.event}: {log.message}
            </li>
          ))}
          {(job.logs ?? []).length === 0 ? (
            <p className="text-sm text-slate-500">No logs yet. A worker writes these after claim/run.</p>
          ) : null}
        </ul>
      </section>
    </div>
  );
}
