import { Link } from "react-router-dom";
import { StatusPill } from "./StatusPill";
import type { Workflow } from "../types/api";

function topologicalOrder(workflow: Workflow): string[] {
  const incoming = new Map<string, number>();
  for (const node of workflow.nodes) {
    incoming.set(node.id, 0);
  }
  for (const edge of workflow.edges) {
    incoming.set(edge.jobId, (incoming.get(edge.jobId) ?? 0) + 1);
  }
  const ready = workflow.nodes.filter((node) => (incoming.get(node.id) ?? 0) === 0).map((node) => node.id);
  const ordered: string[] = [];
  while (ready.length > 0) {
    const id = ready.shift()!;
    ordered.push(id);
    for (const edge of workflow.edges.filter((item) => item.dependsOnJobId === id)) {
      const next = (incoming.get(edge.jobId) ?? 1) - 1;
      incoming.set(edge.jobId, next);
      if (next === 0) {
        ready.push(edge.jobId);
      }
    }
  }
  for (const node of workflow.nodes) {
    if (!ordered.includes(node.id)) {
      ordered.push(node.id);
    }
  }
  return ordered;
}

export function WorkflowGraph({
  workflow,
  originJobId,
  onRemove,
  removing,
}: {
  workflow: Workflow;
  originJobId: string;
  onRemove?: (jobId: string, dependencyId: string) => void;
  removing?: boolean;
}) {
  if (workflow.nodes.length === 0) {
    return <p className="text-sm text-slate-500">No workflow nodes.</p>;
  }
  if (workflow.edges.length === 0) {
    return <p className="text-sm text-slate-500">This job has no dependencies.</p>;
  }

  const byId = new Map(workflow.nodes.map((node) => [node.id, node]));
  const ordered = topologicalOrder(workflow);

  return (
    <ol className="space-y-0">
      {ordered.map((id, index) => {
        const node = byId.get(id);
        if (!node) {
          return null;
        }
        const incoming = workflow.edges.filter((edge) => edge.jobId === id);
        const parents = incoming.map(
          (edge) => `${byId.get(edge.dependsOnJobId)?.handler ?? edge.dependsOnJobId.slice(0, 8)} (${edge.failurePolicy})`,
        );
        return (
          <li key={id} className="flex flex-col items-start">
            {index > 0 ? (
              <div className="ml-6 flex h-6 flex-col items-center text-slate-600" aria-hidden>
                <span className="h-full w-px bg-slate-700" />
                <span className="-mt-1 text-xs">↓</span>
              </div>
            ) : null}
            <div
              className={`w-full max-w-md rounded-xl border px-3 py-2 ${
                id === originJobId ? "border-cyan-500/40 bg-cyan-400/5" : "border-slate-800/80 bg-slate-900/40"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <Link to={`/jobs/${id}`} className="font-medium text-slate-100 hover:underline">
                  {node.handler}
                </Link>
                <StatusPill value={node.displayStatus} />
              </div>
              <p className="mt-1 font-mono text-xs text-slate-500">{id.slice(0, 8)}</p>
              {parents.length > 0 ? (
                <p className="mt-1 text-xs text-slate-500">Depends on {parents.join(", ")}</p>
              ) : null}
              {onRemove
                ? incoming.map((edge) => (
                    <button
                      key={edge.id}
                      type="button"
                      disabled={removing}
                      onClick={() => onRemove(id, edge.id)}
                      className="mt-2 min-h-10 text-xs text-slate-400 hover:text-rose-300"
                    >
                      Remove {edge.failurePolicy} edge
                    </button>
                  ))
                : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
