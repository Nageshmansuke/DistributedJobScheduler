const TONES: Record<string, string> = {
  LOW: "border-slate-500/40 bg-slate-500/15 text-slate-300",
  NORMAL: "border-sky-500/40 bg-sky-500/15 text-sky-300",
  HIGH: "border-amber-500/40 bg-amber-500/15 text-amber-300",
  CRITICAL: "border-rose-500/40 bg-rose-500/15 text-rose-300",
};

const PRIORITIES = ["LOW", "NORMAL", "HIGH", "CRITICAL"] as const;

export type JobPriority = (typeof PRIORITIES)[number];

export function PriorityChip({ value }: { value: string }) {
  return (
    <span
      className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold tracking-wide ${TONES[value] ?? "border-slate-700 bg-slate-800 text-slate-300"}`}
    >
      {value}
    </span>
  );
}

export function PrioritySelect({
  value,
  onChange,
  id,
}: {
  value: string;
  onChange: (value: JobPriority) => void;
  id?: string;
}) {
  return (
    <select
      id={id}
      className="pq-select w-full"
      value={value}
      onChange={(event) => onChange(event.target.value as JobPriority)}
    >
      {PRIORITIES.map((item) => (
        <option key={item} value={item}>
          {item}
        </option>
      ))}
    </select>
  );
}
