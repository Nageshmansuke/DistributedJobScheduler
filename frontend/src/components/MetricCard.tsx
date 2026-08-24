import type { MetricTone } from "../utils/statusColor";
import { METRIC_TONES } from "../utils/statusColor";

export function MetricCard({
  label,
  value,
  hint,
  tone = "cyan",
}: {
  label: string;
  value: string | number;
  hint?: string;
  tone?: MetricTone;
}) {
  return (
    <div className={`pq-card border-l-4 p-4 ${METRIC_TONES[tone]}`}>
      <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold tracking-tight text-slate-50">{value}</p>
      {hint ? <p className="mt-2 font-mono text-[11px] leading-snug text-slate-500">{hint}</p> : null}
    </div>
  );
}
