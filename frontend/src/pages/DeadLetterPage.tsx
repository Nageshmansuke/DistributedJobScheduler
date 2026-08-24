import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { DataTable } from "../components/DataTable";
import { EmptyState } from "../components/EmptyState";
import { ErrorBanner } from "../components/ErrorBanner";
import { PageHeader } from "../components/PageHeader";
import { StatusPill } from "../components/StatusPill";
import { useWorkspace } from "../hooks/WorkspaceContext";
import { apiErrorMessage, deadLetterApi } from "../services/api";
import type { DeadLetter } from "../types/api";
import { formatTime, shortId } from "../utils/format";

export function DeadLetterPage() {
  const { role, queues } = useWorkspace();
  const [items, setItems] = useState<DeadLetter[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);

  async function load() {
    const result = await deadLetterApi.list({});
    setItems(result.items);
  }

  useEffect(() => {
    void load().catch((err) => setError(apiErrorMessage(err)));
  }, [queues.length]);

  async function act(id: string, action: "replay" | "discard") {
    setPendingId(id);
    setError(null);
    try {
      if (action === "replay") {
        await deadLetterApi.replay(id);
      } else {
        await deadLetterApi.discard(id);
      }
      await load();
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setPendingId(null);
    }
  }

  return (
    <div>
      <PageHeader title="Dead letter" description="Replay resets the retry budget. Discard is terminal." />
      <ErrorBanner message={error} />
      <DataTable
        rows={items}
        rowKey={(row) => row.id}
        empty={
          <EmptyState title="No dead-letter rows">
            Exhausted fail/timeout jobs land here. Enqueue handler <code>fail</code> with maxAttempts=1 to demo.
          </EmptyState>
        }
        columns={[
          {
            header: "Job",
            cell: (row) => (
              <Link to={`/jobs/${row.jobId}`} className="pq-link font-mono">
                {shortId(row.jobId)}
              </Link>
            ),
          },
          {
            header: "Queue",
            cell: (row) => row.queue?.name ?? shortId(row.queueId),
          },
          {
            header: "Status",
            cell: (row) => <StatusPill value={row.status} />,
          },
          {
            header: "Attempts",
            cell: (row) => row.attemptCount,
          },
          {
            header: "Error",
            className: "max-w-xs truncate",
            cell: (row) => <span className="text-rose-300">{row.lastError ?? "—"}</span>,
          },
          {
            header: "Created",
            cell: (row) => <span className="text-slate-400">{formatTime(row.createdAt)}</span>,
          },
          {
            header: "Actions",
            className: "text-right",
            cell: (row) =>
              row.status === "OPEN" && role !== "MEMBER" ? (
                <span className="flex justify-end gap-2">
                  <button
                    type="button"
                    disabled={pendingId === row.id}
                    onClick={() => void act(row.id, "replay")}
                    className="pq-link min-h-10"
                  >
                    Replay
                  </button>
                  <button
                    type="button"
                    disabled={pendingId === row.id}
                    onClick={() => void act(row.id, "discard")}
                    className="min-h-10 text-rose-300 hover:underline"
                  >
                    Discard
                  </button>
                </span>
              ) : (
                "—"
              ),
          },
        ]}
      />
    </div>
  );
}
