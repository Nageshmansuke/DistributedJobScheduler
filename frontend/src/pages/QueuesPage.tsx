import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { DataTable } from "../components/DataTable";
import { EmptyState } from "../components/EmptyState";
import { ErrorBanner } from "../components/ErrorBanner";
import { PageHeader } from "../components/PageHeader";
import { PriorityChip } from "../components/PriorityChip";
import { QueueDepthBar } from "../components/QueueDepthBar";
import { StatusPill } from "../components/StatusPill";
import { useWorkspace } from "../hooks/WorkspaceContext";
import { apiErrorMessage, queueApi } from "../services/api";

export function QueuesPage() {
  const { project, queues, refresh, role } = useWorkspace();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onCreate(event: FormEvent) {
    event.preventDefault();
    if (!project) {
      return;
    }
    setPending(true);
    setError(null);
    try {
      await queueApi.create({ projectId: project.id, name });
      setName("");
      await refresh();
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="Queues"
        description="Pause, resume, and enqueue from the queue detail page."
        actions={
          project && role !== "MEMBER" ? (
            <form onSubmit={onCreate} className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
              <input
                className="pq-input"
                placeholder="Queue name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                required
              />
              <button className="pq-btn-primary" disabled={pending}>
                Create
              </button>
            </form>
          ) : null
        }
      />
      <ErrorBanner message={error} />
      {!project ? (
        <EmptyState title="Select a project">Use Overview to create an organization and project first.</EmptyState>
      ) : queues.length === 0 ? (
        <EmptyState title="No queues in this project">Create inbox to start enqueueing jobs.</EmptyState>
      ) : (
        <DataTable
          rows={queues}
          rowKey={(queue) => queue.id}
          columns={[
            {
              header: "Name",
              cell: (queue) => (
                <Link to={`/queues/${queue.id}`} className="pq-link font-medium">
                  {queue.name}
                </Link>
              ),
            },
            {
              header: "Status",
              cell: (queue) => <StatusPill value={queue.status} />,
            },
            {
              header: "Priority",
              cell: (queue) => <PriorityChip value={queue.defaultPriority} />,
            },
            {
              header: "Concurrency",
              cell: (queue) => queue.concurrency,
            },
            {
              header: "Depth",
              className: "min-w-40",
              cell: (queue) => (
                <div className="w-36">
                  <QueueDepthBar
                    queued={(queue.stats?.queued ?? 0) + (queue.stats?.scheduled ?? 0)}
                    running={(queue.stats?.running ?? 0) + (queue.stats?.claimed ?? 0)}
                    deadLetter={queue.stats?.deadLetter ?? 0}
                  />
                  <p className="mt-1 text-xs text-slate-500">{queue.stats?.depth ?? 0} waiting</p>
                </div>
              ),
            },
            {
              header: "Completed",
              cell: (queue) => queue.stats?.completed ?? 0,
            },
            {
              header: "DLQ",
              cell: (queue) => <span className="text-rose-300">{queue.stats?.deadLetter ?? 0}</span>,
            },
          ]}
        />
      )}
    </div>
  );
}
