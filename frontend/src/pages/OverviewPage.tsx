import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { EmptyState } from "../components/EmptyState";
import { ErrorBanner } from "../components/ErrorBanner";
import { MetricCard } from "../components/MetricCard";
import { PageHeader } from "../components/PageHeader";
import { StatusPill } from "../components/StatusPill";
import { useWorkspace } from "../hooks/WorkspaceContext";
import { apiErrorMessage, orgApi, processApi, projectApi, queueApi } from "../services/api";
import type { ProcessMetrics, ProjectMetrics } from "../types/api";
import { statusFill } from "../utils/statusColor";

export function OverviewPage() {
  const navigate = useNavigate();
  const { organization, project, queues, role, refresh } = useWorkspace();
  const [metrics, setMetrics] = useState<ProjectMetrics | null>(null);
  const [process, setProcess] = useState<ProcessMetrics | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [orgName, setOrgName] = useState("Demo Org");
  const [projectName, setProjectName] = useState("Demo Project");
  const [queueName, setQueueName] = useState("inbox");
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (!project) {
      setMetrics(null);
      return;
    }
    void projectApi
      .metrics(project.id)
      .then((result) => setMetrics(result.metrics))
      .catch((err) => setError(apiErrorMessage(err)));
    void processApi.metrics().then(setProcess).catch(() => undefined);
  }, [project]);

  const jobChart = useMemo(
    () =>
      Object.entries(metrics?.jobs ?? {})
        .filter(([, count]) => count > 0)
        .map(([name, count]) => ({ name, count })),
    [metrics],
  );

  async function createOrg(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      await orgApi.create({ name: orgName });
      await refresh();
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setPending(false);
    }
  }

  async function createProject(event: FormEvent) {
    event.preventDefault();
    if (!organization) {
      return;
    }
    setPending(true);
    setError(null);
    try {
      await projectApi.create({ organizationId: organization.id, name: projectName });
      await refresh();
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setPending(false);
    }
  }

  async function createQueue(event: FormEvent) {
    event.preventDefault();
    if (!project) {
      return;
    }
    setPending(true);
    setError(null);
    try {
      await queueApi.create({
        projectId: project.id,
        name: queueName,
        concurrency: 2,
        retryPolicy: {
          strategy: "EXPONENTIAL",
          maxAttempts: 2,
          baseDelayMs: 1000,
          maxDelayMs: 4000,
          jitterEnabled: false,
        },
      });
      await refresh();
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setPending(false);
    }
  }

  async function enqueueHandler(handler: "echo" | "fail") {
    const queue = queues[0];
    if (!queue) {
      return;
    }
    setPending(true);
    setError(null);
    try {
      const result = await queueApi.enqueue(queue.id, {
        handler,
        payload: { message: "demo" },
        idempotencyKey: `demo-${handler}-${Date.now()}`,
      });
      await refresh();
      if (result.job) {
        navigate(`/jobs/${result.job.id}`);
      }
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="Overview"
        description="Demo path: organization → project → queue (concurrency 2) → workers → echo / fail → DLQ."
      />
      <ErrorBanner message={error} />

      <section className="pq-card mb-6 p-4 sm:p-5">
        <h2 className="text-sm font-semibold text-slate-200">Demo path</h2>
        <ol className="mt-4 grid gap-3 lg:grid-cols-4">
          <li className="rounded-xl border border-slate-800/80 bg-slate-950/40 p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <span className="text-[11px] uppercase tracking-wide text-slate-500">1 · Organization</span>
              <StatusPill value={organization ? "COMPLETED" : "QUEUED"} />
            </div>
            {organization ? (
              <p className="text-sm text-slate-300">{organization.name}</p>
            ) : (
              <form onSubmit={createOrg} className="space-y-2">
                <input className="pq-input" value={orgName} onChange={(event) => setOrgName(event.target.value)} />
                <button className="pq-btn-primary w-full" disabled={pending}>
                  Create org
                </button>
              </form>
            )}
          </li>
          <li className="rounded-xl border border-slate-800/80 bg-slate-950/40 p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <span className="text-[11px] uppercase tracking-wide text-slate-500">2 · Project</span>
              <StatusPill value={project ? "COMPLETED" : "QUEUED"} />
            </div>
            {project ? (
              <p className="text-sm text-slate-300">{project.name}</p>
            ) : organization ? (
              <form onSubmit={createProject} className="space-y-2">
                <input
                  className="pq-input"
                  value={projectName}
                  onChange={(event) => setProjectName(event.target.value)}
                />
                <button className="pq-btn-primary w-full" disabled={pending || role === "MEMBER"}>
                  Create project
                </button>
              </form>
            ) : (
              <p className="text-sm text-slate-500">Needs an organization</p>
            )}
          </li>
          <li className="rounded-xl border border-slate-800/80 bg-slate-950/40 p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <span className="text-[11px] uppercase tracking-wide text-slate-500">3 · Queue</span>
              <StatusPill value={queues.length > 0 ? "COMPLETED" : "QUEUED"} />
            </div>
            {queues[0] ? (
              <Link to={`/queues/${queues[0].id}`} className="pq-link text-sm">
                {queues[0].name}
              </Link>
            ) : project ? (
              <form onSubmit={createQueue} className="space-y-2">
                <input className="pq-input" value={queueName} onChange={(event) => setQueueName(event.target.value)} />
                <button className="pq-btn-primary w-full" disabled={pending}>
                  Create queue
                </button>
              </form>
            ) : (
              <p className="text-sm text-slate-500">Needs a project</p>
            )}
          </li>
          <li className="rounded-xl border border-slate-800/80 bg-slate-950/40 p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <span className="text-[11px] uppercase tracking-wide text-slate-500">4 · Workers</span>
              <StatusPill value={project ? "QUEUED" : "SCHEDULED"} />
            </div>
            {project ? (
              <code className="block overflow-x-auto rounded-lg bg-slate-950 px-2 py-1.5 font-mono text-[11px] text-slate-300">
                WORKER_PROJECT_ID={project.id}
              </code>
            ) : (
              <p className="text-sm text-slate-500">Needs a project</p>
            )}
            <Link to="/workers" className="pq-link mt-2 inline-block text-sm">
              Workers
            </Link>
          </li>
        </ol>
        <div className="mt-4 flex flex-wrap items-center gap-2 rounded-xl border border-slate-800/80 bg-slate-950/40 p-4">
          <StatusPill value="QUEUED" />
          <span className="text-sm text-slate-300">Enqueue echo (success) or fail (retry then DLQ)</span>
          <button
            type="button"
            onClick={() => void enqueueHandler("echo")}
            disabled={pending || queues.length === 0}
            className="pq-btn-primary"
          >
            Enqueue echo
          </button>
          <button
            type="button"
            onClick={() => void enqueueHandler("fail")}
            disabled={pending || queues.length === 0}
            className="pq-btn-secondary"
          >
            Enqueue fail
          </button>
          <Link to="/jobs" className="pq-link text-sm">
            Jobs
          </Link>
          <Link to="/dead-letter" className="pq-link text-sm">
            Dead letter
          </Link>
        </div>
        <p className="mt-3 text-xs text-slate-500">
          Demo queue uses concurrency 2 and exponential backoff (1s, then DLQ). Stop a worker to see UNHEALTHY, then
          OFFLINE after the scheduler tick.
        </p>
      </section>

      {metrics ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <MetricCard
            label="Queue reliability"
            value={formatScore(metrics.scores?.queueReliability)}
            tone="cyan"
          />
          <MetricCard label="Success rate" value={formatScore(metrics.scores?.successRate)} tone="emerald" />
          <MetricCard label="Queued" value={metrics.jobs.QUEUED ?? 0} tone="sky" />
          <MetricCard label="Healthy workers" value={metrics.workers.byHealth.HEALTHY ?? 0} tone="indigo" />
        </div>
      ) : (
        <EmptyState title="No project metrics yet">Select or create a project to load counts.</EmptyState>
      )}

      {jobChart.length > 0 ? (
        <div className="pq-card mt-6 h-64 p-4">
          <h2 className="mb-2 text-sm font-semibold text-slate-200">Jobs by status</h2>
          <ResponsiveContainer width="100%" height="90%">
            <BarChart data={jobChart}>
              <CartesianGrid stroke="#1c2c3f" vertical={false} />
              <XAxis dataKey="name" stroke="#94a3b8" fontSize={12} />
              <YAxis stroke="#94a3b8" allowDecimals={false} fontSize={12} />
              <Tooltip contentStyle={{ background: "#111c2a", border: "1px solid #1c2c3f" }} />
              <Bar dataKey="count" radius={[4, 4, 0, 0]}>
                {jobChart.map((entry) => (
                  <Cell key={entry.name} fill={statusFill(entry.name)} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : null}

      {process ? (
        <p className="mt-4 text-xs text-slate-500">
          API process: {process.requests.total} requests, {process.requests.clientError} client errors, avg{" "}
          {process.requests.avgDurationMs}ms.{" "}
          <Link to="/metrics" className="pq-link">
            Full metrics
          </Link>
        </p>
      ) : null}
    </div>
  );
}

function formatScore(value: number | null | undefined): string {
  return value === null || value === undefined ? "—" : `${value}`;
}
