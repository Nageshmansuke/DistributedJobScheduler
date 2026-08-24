import { useEffect, useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { DataTable } from "../components/DataTable";
import { EmptyState } from "../components/EmptyState";
import { ErrorBanner } from "../components/ErrorBanner";
import { MetricCard } from "../components/MetricCard";
import { PageHeader } from "../components/PageHeader";
import { useWorkspace } from "../hooks/WorkspaceContext";
import { apiErrorMessage, processApi, projectApi } from "../services/api";
import type { ProcessMetrics, ProjectMetrics } from "../types/api";
import type { MetricTone } from "../utils/statusColor";
import { statusFill } from "../utils/statusColor";

export function MetricsPage() {
  const { project } = useWorkspace();
  const [metrics, setMetrics] = useState<ProjectMetrics | null>(null);
  const [process, setProcess] = useState<ProcessMetrics | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void processApi.metrics().then(setProcess).catch((err) => setError(apiErrorMessage(err)));
  }, []);

  useEffect(() => {
    if (!project) {
      setMetrics(null);
      return;
    }
    void projectApi
      .metrics(project.id)
      .then((result) => setMetrics(result.metrics))
      .catch((err) => setError(apiErrorMessage(err)));
  }, [project]);

  const jobs = useMemo(
    () => Object.entries(metrics?.jobs ?? {}).map(([name, count]) => ({ name, count })),
    [metrics],
  );
  const health = useMemo(
    () => Object.entries(metrics?.workers.byHealth ?? {}).map(([name, count]) => ({ name, count })),
    [metrics],
  );
  const requests = useMemo(
    () =>
      process
        ? [
            { name: "success", count: process.requests.success },
            { name: "4xx", count: process.requests.clientError },
            { name: "5xx", count: process.requests.serverError },
          ]
        : [],
    [process],
  );

  return (
    <div>
      <PageHeader
        title="Metrics"
        description="Lifetime snapshot scores from current PostgreSQL rows. Null when the denominator is 0. Not a time-window SLI."
      />
      {metrics?.scores ? (
        <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
          <ScoreCard
            label="Queue reliability"
            value={metrics.scores.queueReliability}
            formula={metrics.formulas?.queueReliability}
            tone="cyan"
          />
          <ScoreCard
            label="Success rate"
            value={metrics.scores.successRate}
            formula={metrics.formulas?.successRate}
            tone="emerald"
          />
          <ScoreCard
            label="Dead-letter rate"
            value={metrics.scores.deadLetterRate}
            formula={metrics.formulas?.deadLetterRate}
            tone="rose"
          />
          <ScoreCard
            label="Retry rate"
            value={metrics.scores.retryRate}
            formula={metrics.formulas?.retryRate}
            tone="amber"
          />
          <ScoreCard
            label="Worker health"
            value={metrics.scores.workerHealthScore}
            formula={metrics.formulas?.workerHealthScore}
            tone="indigo"
          />
        </div>
      ) : null}
      <ErrorBanner message={error} />
      {process ? (
        <p className="mb-4 text-sm text-slate-400">
          Process uptime {(process.uptimeMs / 1000).toFixed(0)}s · {process.requests.total} requests · avg{" "}
          {process.requests.avgDurationMs}ms
        </p>
      ) : null}

      {metrics?.queueScores && metrics.queueScores.length > 0 ? (
        <div className="mb-6">
          <DataTable
            rows={metrics.queueScores}
            rowKey={(row) => row.queueId}
            columns={[
              { header: "Queue", cell: (row) => row.name },
              { header: "Reliability", cell: (row) => row.queueReliability ?? "—" },
              { header: "Success", cell: (row) => row.successRate ?? "—" },
              { header: "DLQ", cell: (row) => row.deadLetterRate ?? "—" },
              { header: "Retry", cell: (row) => row.retryRate ?? "—" },
              { header: "Settled", cell: (row) => row.sample.settled },
            ]}
          />
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard title="Jobs by status" data={jobs} empty={!project} />
        <ChartCard title="Worker health" data={health} empty={!project} />
        <ChartCard title="API request outcomes" data={requests} empty={!process} />
        <ChartCard
          title="Failure categories"
          data={Object.entries(metrics?.failures ?? {}).map(([name, count]) => ({ name, count }))}
          empty={!project}
        />
      </div>
    </div>
  );
}

function ScoreCard({
  label,
  value,
  formula,
  tone,
}: {
  label: string;
  value: number | null;
  formula?: string;
  tone: MetricTone;
}) {
  return <MetricCard label={label} value={value === null ? "—" : value} hint={formula} tone={tone} />;
}

function ChartCard({
  title,
  data,
  empty,
}: {
  title: string;
  data: Array<{ name: string; count: number }>;
  empty: boolean;
}) {
  return (
    <div className="pq-card h-72 p-4">
      <h2 className="mb-2 text-sm font-semibold text-slate-200">{title}</h2>
      {empty || data.length === 0 ? (
        <EmptyState title="No data" />
      ) : (
        <ResponsiveContainer width="100%" height="90%">
          <BarChart data={data}>
            <CartesianGrid stroke="#1c2c3f" vertical={false} />
            <XAxis dataKey="name" stroke="#94a3b8" fontSize={11} interval={0} angle={-20} textAnchor="end" height={50} />
            <YAxis stroke="#94a3b8" allowDecimals={false} fontSize={12} />
            <Tooltip contentStyle={{ background: "#111c2a", border: "1px solid #1c2c3f" }} />
            <Bar dataKey="count" radius={[4, 4, 0, 0]}>
              {data.map((entry) => (
                <Cell key={entry.name} fill={statusFill(entry.name)} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      )}
    </div>
  );
}
