import type { ReactNode } from "react";
import { Activity } from "lucide-react";

export function AuthShell({ children, title, subtitle }: { children: ReactNode; title: string; subtitle: string }) {
  return (
    <div className="pq-grid flex min-h-screen">
      <aside className="relative hidden w-[44%] flex-col justify-between overflow-hidden border-r border-slate-800/80 bg-surface px-10 py-12 lg:flex">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_20%_20%,rgba(34,211,238,0.16),transparent_42%)]" />
        <div className="relative">
          <div className="inline-flex items-center gap-2 text-cyan-300">
            <Activity size={22} />
            <span className="text-lg font-semibold tracking-tight">PulseQueue</span>
          </div>
          <h1 className="mt-10 max-w-sm text-3xl font-semibold leading-tight tracking-tight text-slate-50">
            Operations console for distributed job queues.
          </h1>
          <p className="mt-4 max-w-sm text-sm leading-6 text-slate-400">
            Watch queues, workers, retries, and dead letters in one place — with named priority, not opaque numbers.
          </p>
        </div>
        <dl className="relative grid grid-cols-3 gap-4 text-xs text-slate-400">
          <div>
            <dt className="uppercase tracking-wide text-slate-500">Claim order</dt>
            <dd className="mt-1 text-slate-200">CRITICAL first</dd>
          </div>
          <div>
            <dt className="uppercase tracking-wide text-slate-500">Recovery</dt>
            <dd className="mt-1 text-slate-200">Lease + DLQ</dd>
          </div>
          <div>
            <dt className="uppercase tracking-wide text-slate-500">Health</dt>
            <dd className="mt-1 text-slate-200">Heartbeat live</dd>
          </div>
        </dl>
      </aside>
      <main className="flex flex-1 items-center justify-center px-4 py-10">
        <div className="pq-card pq-glow w-full max-w-sm p-6">
          <div className="mb-5 lg:hidden">
            <p className="text-sm font-semibold tracking-wide text-cyan-300">PulseQueue</p>
          </div>
          <h2 className="text-lg font-semibold text-slate-50">{title}</h2>
          <p className="mt-1 text-sm text-slate-400">{subtitle}</p>
          <div className="mt-5">{children}</div>
        </div>
      </main>
    </div>
  );
}
