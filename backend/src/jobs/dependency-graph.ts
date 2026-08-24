import { prisma } from "../config/prisma.js";

type Edge = { jobId: string; dependsOnJobId: string };

async function loadProjectEdges(projectId: string): Promise<Edge[]> {
  return prisma.$queryRaw<Edge[]>`
    SELECT d.job_id::text AS "jobId", d.depends_on_job_id::text AS "dependsOnJobId"
    FROM job_dependencies d
    INNER JOIN jobs j ON j.id = d.job_id
    INNER JOIN queues q ON q.id = j.queue_id
    WHERE q.project_id = ${projectId}::uuid
  `;
}

function adjacency(edges: Edge[]): Map<string, string[]> {
  const graph = new Map<string, string[]>();
  for (const edge of edges) {
    const next = graph.get(edge.jobId) ?? [];
    next.push(edge.dependsOnJobId);
    graph.set(edge.jobId, next);
  }
  return graph;
}

export function wouldCreateCycle(edges: Edge[], jobId: string, dependsOnJobId: string): boolean {
  if (jobId === dependsOnJobId) {
    return true;
  }
  const graph = adjacency([...edges, { jobId, dependsOnJobId }]);
  const seen = new Set<string>();
  const stack = [dependsOnJobId];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current === jobId) {
      return true;
    }
    if (seen.has(current)) {
      continue;
    }
    seen.add(current);
    for (const next of graph.get(current) ?? []) {
      stack.push(next);
    }
  }
  return false;
}

export async function addingEdgeCreatesCycle(
  projectId: string,
  jobId: string,
  dependsOnJobId: string,
): Promise<boolean> {
  const edges = await loadProjectEdges(projectId);
  return wouldCreateCycle(edges, jobId, dependsOnJobId);
}
