import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { DataTable } from "../components/DataTable";
import { EmptyState } from "../components/EmptyState";
import { ErrorBanner } from "../components/ErrorBanner";
import { PageHeader } from "../components/PageHeader";
import { PriorityChip } from "../components/PriorityChip";
import { StatusPill } from "../components/StatusPill";
import { apiErrorMessage, jobApi } from "../services/api";
import type { Job } from "../types/api";
import { formatTime, shortId } from "../utils/format";

export function JobsPage() {
  const [params, setParams] = useSearchParams();
  const [items, setItems] = useState<Job[]>([]);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const status = params.get("status") ?? "";
  const queueId = params.get("queueId") ?? "";
  const page = Number(params.get("page") ?? "1");

  useEffect(() => {
    void jobApi
      .list({
        page,
        status: status || undefined,
        queueId: queueId || undefined,
      })
      .then((result) => {
        setItems(result.items);
        setTotal(result.total);
      })
      .catch((err) => setError(apiErrorMessage(err)));
  }, [page, status, queueId]);

  return (
    <div>
      <PageHeader title="Jobs" description={`${total} jobs in scope`} />
      <ErrorBanner message={error} />
      <div className="mb-4 flex gap-2">
        <select
          className="pq-select"
          value={status}
          onChange={(event) => {
            params.set("status", event.target.value);
            params.set("page", "1");
            setParams(params);
          }}
        >
          <option value="">All statuses</option>
          {["QUEUED", "SCHEDULED", "CLAIMED", "RUNNING", "COMPLETED", "FAILED", "DEAD_LETTER", "CANCELLED"].map(
            (value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ),
          )}
        </select>
      </div>
      <DataTable
        rows={items}
        rowKey={(job) => job.id}
        empty={<EmptyState title="No jobs">Enqueue an echo job from Overview or a queue page.</EmptyState>}
        columns={[
          {
            header: "Job",
            cell: (job) => (
              <Link to={`/jobs/${job.id}`} className="pq-link font-mono">
                {shortId(job.id)}
              </Link>
            ),
          },
          {
            header: "Queue",
            cell: (job) => job.queue?.name ?? shortId(job.queueId),
          },
          {
            header: "Handler",
            cell: (job) => job.handler,
          },
          {
            header: "Priority",
            cell: (job) => <PriorityChip value={job.priority} />,
          },
          {
            header: "Status",
            cell: (job) => <StatusPill value={job.status} />,
          },
          {
            header: "Attempts",
            cell: (job) => `${job.attempts}/${job.maxAttempts}`,
          },
          {
            header: "Created",
            cell: (job) => <span className="text-slate-400">{formatTime(job.createdAt)}</span>,
          },
        ]}
      />
    </div>
  );
}
