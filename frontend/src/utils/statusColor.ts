export const STATUS_FILL: Record<string, string> = {
  QUEUED: "#38bdf8",
  SCHEDULED: "#7dd3fc",
  CLAIMED: "#818cf8",
  RUNNING: "#6366f1",
  COMPLETED: "#34d399",
  FAILED: "#fb7185",
  DEAD_LETTER: "#f43f5e",
  RETRYING: "#fbbf24",
  CANCELLED: "#94a3b8",
  SKIPPED: "#64748b",
  HEALTHY: "#34d399",
  UNHEALTHY: "#fb7185",
  DEGRADED: "#fbbf24",
  ACTIVE: "#34d399",
  BUSY: "#818cf8",
  OFFLINE: "#64748b",
  PAUSED: "#fbbf24",
  OPEN: "#fbbf24",
  success: "#34d399",
  "4xx": "#fbbf24",
  "5xx": "#fb7185",
};

export function statusFill(name: string): string {
  return STATUS_FILL[name] ?? "#22d3ee";
}

export const METRIC_TONES = {
  cyan: "border-l-cyan-400",
  emerald: "border-l-emerald-400",
  sky: "border-l-sky-400",
  indigo: "border-l-indigo-400",
  amber: "border-l-amber-400",
  rose: "border-l-rose-400",
} as const;

export type MetricTone = keyof typeof METRIC_TONES;
