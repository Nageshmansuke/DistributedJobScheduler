export function QueueDepthBar({
  queued = 0,
  running = 0,
  deadLetter = 0,
}: {
  queued?: number;
  running?: number;
  deadLetter?: number;
}) {
  const total = queued + running + deadLetter;
  if (total === 0) {
    return <div className="h-2 w-full rounded-full bg-slate-800" />;
  }

  return (
    <div className="flex h-2 w-full overflow-hidden rounded-full bg-slate-800" title={`queued ${queued} · running ${running} · DLQ ${deadLetter}`}>
      <div className="bg-sky-400" style={{ width: `${(queued / total) * 100}%` }} />
      <div className="bg-indigo-400" style={{ width: `${(running / total) * 100}%` }} />
      <div className="bg-rose-400" style={{ width: `${(deadLetter / total) * 100}%` }} />
    </div>
  );
}
