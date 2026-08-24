import { useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Inbox,
  LayoutDashboard,
  ListTodo,
  LogOut,
  Menu,
  Server,
  X,
} from "lucide-react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../hooks/AuthContext";
import { useWorkspace } from "../hooks/WorkspaceContext";

const NAV = [
  { to: "/", label: "Overview", icon: LayoutDashboard, end: true },
  { to: "/queues", label: "Queues", icon: Inbox },
  { to: "/jobs", label: "Jobs", icon: ListTodo },
  { to: "/workers", label: "Workers", icon: Server },
  { to: "/dead-letter", label: "Dead letter", icon: AlertTriangle },
  { to: "/metrics", label: "Metrics", icon: Activity },
];

export function AppLayout() {
  const location = useLocation();
  const { user, logout } = useAuth();
  const { organizations, projects, organization, project, selectOrganization, selectProject } = useWorkspace();
  const [navOpen, setNavOpen] = useState(false);

  useEffect(() => {
    setNavOpen(false);
  }, [location.pathname]);

  return (
    <div className="flex min-h-screen">
      {navOpen ? (
        <button
          type="button"
          className="fixed inset-0 z-40 bg-slate-950/70 lg:hidden"
          aria-label="Close navigation"
          onClick={() => setNavOpen(false)}
        />
      ) : null}

      <aside className={`pq-nav ${navOpen ? "pq-nav-open" : ""}`}>
        <div className="flex items-center justify-between border-b border-slate-800/80 px-4 py-4">
          <div>
            <p className="text-sm font-semibold tracking-wide text-cyan-300">PulseQueue</p>
            <p className="mt-0.5 text-xs text-slate-500">Operations console</p>
          </div>
          <button
            type="button"
            className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-slate-100 lg:hidden"
            aria-label="Close menu"
            onClick={() => setNavOpen(false)}
          >
            <X size={18} />
          </button>
        </div>
        <nav className="flex flex-1 flex-col gap-1 p-3">
          {NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                `flex min-h-10 items-center gap-2 rounded-lg px-3 py-2 text-sm ${
                  isActive
                    ? "bg-cyan-400/10 text-cyan-100 ring-1 ring-cyan-400/30"
                    : "text-slate-400 hover:bg-slate-800/70 hover:text-slate-100"
                }`
              }
            >
              <item.icon size={16} />
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className="border-t border-slate-800/80 px-4 py-3 text-xs text-slate-500">
          <p className="truncate text-slate-300">{user?.name}</p>
          <p className="truncate">{user?.email}</p>
          <button
            type="button"
            onClick={logout}
            className="mt-2 inline-flex min-h-10 items-center gap-1 text-slate-400 hover:text-slate-100"
          >
            <LogOut size={14} />
            Sign out
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center gap-3 border-b border-slate-800/80 bg-surface/80 px-4 py-3 backdrop-blur sm:px-6">
          <button
            type="button"
            className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800 lg:hidden"
            aria-label="Open menu"
            onClick={() => setNavOpen(true)}
          >
            <Menu size={18} />
          </button>
          <label className="text-xs text-slate-500">
            Organization
            <select
              className="pq-select ml-2"
              value={organization?.id ?? ""}
              onChange={(event) => selectOrganization(event.target.value)}
            >
              {organizations.length === 0 ? <option value="">None</option> : null}
              {organizations.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs text-slate-500">
            Project
            <select
              className="pq-select ml-2"
              value={project?.id ?? ""}
              onChange={(event) => selectProject(event.target.value)}
            >
              {projects.length === 0 ? <option value="">None</option> : null}
              {projects.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          {project ? (
            <button
              type="button"
              className="rounded-lg border border-slate-800 px-2 py-2 font-mono text-xs text-slate-400 hover:text-slate-100"
              title="Copy as WORKER_PROJECT_ID"
              aria-label="Copy project id for WORKER_PROJECT_ID"
              onClick={() => void navigator.clipboard.writeText(project.id)}
            >
              {project.id.slice(0, 8)}…
            </button>
          ) : null}
        </header>
        <main className="flex-1 overflow-auto px-4 py-5 sm:px-6 sm:py-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
