import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { DataTable } from "../components/DataTable";
import { EmptyState } from "../components/EmptyState";
import { ErrorBanner } from "../components/ErrorBanner";
import { HeartbeatPulse } from "../components/HeartbeatPulse";
import { PageHeader } from "../components/PageHeader";
import { StatusPill } from "../components/StatusPill";
import { useWorkspace } from "../hooks/WorkspaceContext";
import { apiErrorMessage, workerApi } from "../services/api";
import type { Worker } from "../types/api";
import { formatAge, formatTime } from "../utils/format";

export function WorkersPage() {
  const { project } = useWorkspace();
  const [items, setItems] = useState<Worker[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!project) {
      setItems([]);
      return;
    }
    void workerApi
      .list(project.id)
      .then((result) => setItems(result.items))
      .catch((err) => setError(apiErrorMessage(err)));
  }, [project]);

  return (
    <div>
      <PageHeader
        title="Workers"
        description="Health is derived from last heartbeat age. OFFLINE/FAILED is always UNHEALTHY."
      />
      <ErrorBanner message={error} />
      {!project ? (
        <EmptyState title="Select a project" />
      ) : items.length === 0 ? (
        <EmptyState title="No workers registered">
          Run <code className="rounded bg-slate-800 px-1">npm run worker</code> in backend with WORKER_PROJECT_ID set.
        </EmptyState>
      ) : (
        <DataTable
          rows={items}
          rowKey={(worker) => worker.id}
          columns={[
            {
              header: "Name",
              cell: (worker) => (
                <Link to={`/workers/${worker.id}`} className="pq-link inline-flex items-center gap-2 font-medium">
                  <HeartbeatPulse health={worker.health} />
                  {worker.name}
                </Link>
              ),
            },
            {
              header: "Status",
              cell: (worker) => <StatusPill value={worker.status} />,
            },
            {
              header: "Health",
              cell: (worker) => <StatusPill value={worker.health} />,
            },
            {
              header: "Heartbeat age",
              cell: (worker) => formatAge(worker.heartbeatAgeMs),
            },
            {
              header: "Active",
              cell: (worker) => worker.activeJobCount,
            },
            {
              header: "Processed",
              cell: (worker) => worker.processedJobCount,
            },
            {
              header: "Started",
              cell: (worker) => <span className="text-slate-400">{formatTime(worker.startedAt)}</span>,
            },
          ]}
        />
      )}
    </div>
  );
}
