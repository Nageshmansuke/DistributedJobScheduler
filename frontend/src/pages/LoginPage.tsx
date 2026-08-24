import { useState, type FormEvent } from "react";
import { Link, Navigate } from "react-router-dom";
import { AuthShell } from "../components/AuthShell";
import { ErrorBanner } from "../components/ErrorBanner";
import { useAuth } from "../hooks/AuthContext";

export function LoginPage() {
  const { user, loading, error, login } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);

  if (!loading && user) {
    return <Navigate to="/" replace />;
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    try {
      await login(email, password);
    } catch {
      setPending(false);
    }
  }

  return (
    <AuthShell title="Sign in" subtitle="Operations console for queues, workers, and DLQ.">
      <form onSubmit={onSubmit} className="space-y-4">
        <ErrorBanner message={error} />
        <label className="pq-label">
          Email
          <input
            className="pq-input mt-1"
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
          />
        </label>
        <label className="pq-label">
          Password
          <input
            className="pq-input mt-1"
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
            minLength={8}
          />
        </label>
        <button type="submit" disabled={pending} className="pq-btn-primary w-full">
          {pending ? "Signing in…" : "Sign in"}
        </button>
        <p className="text-center text-sm text-slate-400">
          No account?{" "}
          <Link to="/register" className="pq-link">
            Register
          </Link>
        </p>
      </form>
    </AuthShell>
  );
}
