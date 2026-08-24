import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { DataTable } from "../components/DataTable";
import { ErrorBanner } from "../components/ErrorBanner";
import { HeartbeatPulse } from "../components/HeartbeatPulse";
import { PageHeader } from "../components/PageHeader";
import { StatusPill } from "../components/StatusPill";
import { apiErrorMessage, workerApi } from "../services/api";
import type { Worker } from "../types/api";
import { formatAge, formatTime } from "../utils/format";

export function WorkerDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [worker, setWorker] = useState<Worker | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) {
      return;
    }
    void workerApi
      .get(id)
      .then((result) => setWorker(result.worker))
      .catch((err) => setError(apiErrorMessage(err)));
  }, [id]);

  if (!worker) {
    return <ErrorBanner message={error ?? "Loading worker…"} />;
  }

  return (
    <div>
      <PageHeader title={worker.name} description={worker.hostname ?? "No hostname"} />
      <ErrorBanner message={error} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <HeartbeatPulse health={worker.health} />
        <StatusPill value={worker.status} />
        <StatusPill value={worker.health} />
        <span className="text-sm text-slate-400">age {formatAge(worker.heartbeatAgeMs)}</span>
      </div>
      <h2 className="mb-2 text-sm font-semibold text-slate-200">Recent heartbeats</h2>
      <DataTable
        rows={worker.heartbeats ?? []}
        rowKey={(beat) => beat.id}
        empty={<p className="text-sm text-slate-500">No heartbeat records yet.</p>}
        columns={[
          {
            header: "Recorded",
            cell: (beat) => <span className="text-slate-400">{formatTime(beat.recordedAt)}</span>,
          },
          { header: "Status", cell: (beat) => <StatusPill value={beat.status} /> },
          { header: "Active", cell: (beat) => beat.activeJobCount },
          { header: "Processed", cell: (beat) => beat.processedJobCount },
        ]}
      />
    </div>
  );
}
