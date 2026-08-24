import { useEffect, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { ErrorBanner } from "../components/ErrorBanner";
import { PageHeader } from "../components/PageHeader";
import { PriorityChip, PrioritySelect, type JobPriority } from "../components/PriorityChip";
import { QueueDepthBar } from "../components/QueueDepthBar";
import { StatusPill } from "../components/StatusPill";
import { useWorkspace } from "../hooks/WorkspaceContext";
import { apiErrorMessage, queueApi } from "../services/api";
import type { Queue } from "../types/api";

export function QueueDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { refresh, role } = useWorkspace();
  const [queue, setQueue] = useState<Queue | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [handler, setHandler] = useState("echo");
  const [payload, setPayload] = useState('{"message":"hello"}');
  const [kind, setKind] = useState("IMMEDIATE");
  const [delayMs, setDelayMs] = useState("60000");
  const [priority, setPriority] = useState<JobPriority>("NORMAL");
  const [jobId, setJobId] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function load() {
    if (!id) {
      return;
    }
    const result = await queueApi.get(id);
    setQueue(result.queue);
    setPriority(result.queue.defaultPriority);
  }

  useEffect(() => {
    void load().catch((err) => setError(apiErrorMessage(err)));
  }, [id]);

  async function toggle() {
    if (!queue) {
      return;
    }
    setPending(true);
    try {
      const result = queue.status === "ACTIVE" ? await queueApi.pause(queue.id) : await queueApi.resume(queue.id);
      setQueue(result.queue);
      await refresh();
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setPending(false);
    }
  }

  async function enqueue(event: FormEvent) {
    event.preventDefault();
    if (!queue) {
      return;
    }
    setPending(true);
    setError(null);
    try {
      const parsed = JSON.parse(payload) as Record<string, unknown>;
      const body: Record<string, unknown> = { kind, handler, payload: parsed, priority };
      if (kind === "DELAYED") {
        body.delayMs = Number(delayMs);
      }
      const result = await queueApi.enqueue(queue.id, body);
      setJobId(result.job?.id ?? null);
      await load();
      await refresh();
    } catch (err) {
      setError(err instanceof SyntaxError ? "Payload must be JSON" : apiErrorMessage(err));
    } finally {
      setPending(false);
    }
  }

  if (!queue) {
    return <ErrorBanner message={error ?? "Loading queue…"} />;
  }

  return (
    <div>
      <PageHeader
        title={queue.name}
        description={`Concurrency ${queue.concurrency} · default priority ${queue.defaultPriority}`}
        actions={
          role !== "MEMBER" ? (
            <button type="button" onClick={() => void toggle()} disabled={pending} className="pq-btn-secondary">
              {queue.status === "ACTIVE" ? "Pause" : "Resume"}
            </button>
          ) : null
        }
      />
      <ErrorBanner message={error} />
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <StatusPill value={queue.status} />
        <PriorityChip value={queue.defaultPriority} />
        <span className="text-sm text-slate-400">depth {queue.stats?.depth ?? 0}</span>
        <Link to={`/jobs?queueId=${queue.id}`} className="pq-link text-sm">
          View jobs
        </Link>
      </div>
      <div className="mb-6 max-w-xl">
        <QueueDepthBar
          queued={(queue.stats?.queued ?? 0) + (queue.stats?.scheduled ?? 0)}
          running={(queue.stats?.running ?? 0) + (queue.stats?.claimed ?? 0)}
          deadLetter={queue.stats?.deadLetter ?? 0}
        />
        <p className="mt-2 text-xs text-slate-500">
          Sky queued · indigo running · rose dead letter
        </p>
      </div>

      <form onSubmit={enqueue} className="pq-card max-w-xl space-y-3 p-4">
        <h2 className="text-sm font-semibold text-slate-200">Enqueue job</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="pq-label">
            Kind
            <select className="pq-select mt-1 w-full" value={kind} onChange={(event) => setKind(event.target.value)}>
              <option>IMMEDIATE</option>
              <option>DELAYED</option>
            </select>
          </label>
          <label className="pq-label">
            Handler
            <select
              className="pq-select mt-1 w-full"
              value={handler}
              onChange={(event) => setHandler(event.target.value)}
            >
              <option>echo</option>
              <option>fail</option>
              <option>sleep</option>
              <option>timeout</option>
            </select>
          </label>
          <label className="pq-label sm:col-span-2">
            Priority
            <div className="mt-1">
              <PrioritySelect value={priority} onChange={setPriority} />
            </div>
            <p className="mt-1 text-xs text-slate-500">CRITICAL is claimed first, then HIGH, NORMAL, LOW.</p>
          </label>
        </div>
        {kind === "DELAYED" ? (
          <label className="pq-label">
            delayMs
            <input className="pq-input mt-1" value={delayMs} onChange={(event) => setDelayMs(event.target.value)} />
          </label>
        ) : null}
        <label className="pq-label">
          Payload JSON
          <textarea
            className="pq-input mt-1 h-24 font-mono text-xs"
            value={payload}
            onChange={(event) => setPayload(event.target.value)}
          />
        </label>
        <button className="pq-btn-primary" disabled={pending}>
          Enqueue
        </button>
        {jobId ? (
          <p className="text-sm text-slate-300">
            Created{" "}
            <Link to={`/jobs/${jobId}`} className="pq-link">
              job {jobId.slice(0, 8)}
            </Link>
          </p>
        ) : null}
      </form>
    </div>
  );
}
