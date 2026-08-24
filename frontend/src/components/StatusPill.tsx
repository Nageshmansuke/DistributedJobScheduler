const TONES: Record<string, string> = {
  HEALTHY: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  ACTIVE: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  COMPLETED: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  QUEUED: "bg-sky-500/15 text-sky-300 border-sky-500/30",
  SCHEDULED: "bg-sky-500/15 text-sky-300 border-sky-500/30",
  CLAIMED: "bg-indigo-500/15 text-indigo-300 border-indigo-500/30",
  RUNNING: "bg-indigo-500/15 text-indigo-300 border-indigo-500/30",
  BUSY: "bg-indigo-500/15 text-indigo-300 border-indigo-500/30",
  DEGRADED: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  RETRYING: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  PAUSED: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  OPEN: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  UNHEALTHY: "bg-rose-500/15 text-rose-300 border-rose-500/30",
  FAILED: "bg-rose-500/15 text-rose-300 border-rose-500/30",
  DEAD_LETTER: "bg-rose-500/15 text-rose-300 border-rose-500/30",
  OFFLINE: "bg-slate-500/15 text-slate-300 border-slate-500/30",
  SKIPPED: "bg-slate-500/15 text-slate-300 border-slate-500/30",
  BLOCKED: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  CANCELLED: "bg-slate-500/15 text-slate-300 border-slate-500/30",
  DISCARDED: "bg-slate-500/15 text-slate-300 border-slate-500/30",
  REPLAYED: "bg-sky-500/15 text-sky-300 border-sky-500/30",
  INFO: "bg-sky-500/15 text-sky-300 border-sky-500/30",
  WARN: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  ERROR: "bg-rose-500/15 text-rose-300 border-rose-500/30",
};

export function StatusPill({ value }: { value: string }) {
  return (
    <span
      className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium tracking-wide ${TONES[value] ?? "bg-slate-800 text-slate-300 border-slate-700"}`}
    >
      {value}
    </span>
  );
}
