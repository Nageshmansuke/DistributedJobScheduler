import type { ReactNode } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { useAuth } from "./hooks/AuthContext";
import { WorkspaceProvider } from "./hooks/WorkspaceContext";
import { AppLayout } from "./layouts/AppLayout";
import { DeadLetterPage } from "./pages/DeadLetterPage";
import { JobDetailPage } from "./pages/JobDetailPage";
import { JobsPage } from "./pages/JobsPage";
import { LoginPage } from "./pages/LoginPage";
import { MetricsPage } from "./pages/MetricsPage";
import { OverviewPage } from "./pages/OverviewPage";
import { QueueDetailPage } from "./pages/QueueDetailPage";
import { QueuesPage } from "./pages/QueuesPage";
import { RegisterPage } from "./pages/RegisterPage";
import { WorkerDetailPage } from "./pages/WorkerDetailPage";
import { WorkersPage } from "./pages/WorkersPage";

function Protected({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) {
    return <div className="p-8 text-sm text-slate-400">Loading session…</div>;
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  return <WorkspaceProvider>{children}</WorkspaceProvider>;
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route
        element={
          <Protected>
            <AppLayout />
          </Protected>
        }
      >
        <Route path="/" element={<OverviewPage />} />
        <Route path="/queues" element={<QueuesPage />} />
        <Route path="/queues/:id" element={<QueueDetailPage />} />
        <Route path="/jobs" element={<JobsPage />} />
        <Route path="/jobs/:id" element={<JobDetailPage />} />
        <Route path="/workers" element={<WorkersPage />} />
        <Route path="/workers/:id" element={<WorkerDetailPage />} />
        <Route path="/dead-letter" element={<DeadLetterPage />} />
        <Route path="/metrics" element={<MetricsPage />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
