const TONE: Record<string, string> = {
  HEALTHY: "bg-emerald-400",
  UNHEALTHY: "bg-rose-400",
  DEGRADED: "bg-amber-400",
  ACTIVE: "bg-emerald-400",
  BUSY: "bg-indigo-400",
  OFFLINE: "bg-slate-500",
  FAILED: "bg-rose-400",
};

export function HeartbeatPulse({ health }: { health: string }) {
  const tone = TONE[health] ?? "bg-slate-500";
  const ping = health === "OFFLINE" || health === "FAILED" ? "" : "animate-ping";

  return (
    <span className="relative inline-flex h-2.5 w-2.5" aria-hidden>
      {ping ? <span className={`absolute inset-0 rounded-full opacity-50 ${ping} ${tone}`} /> : null}
      <span className={`relative inline-flex h-2.5 w-2.5 rounded-full ${tone}`} />
    </span>
  );
}
