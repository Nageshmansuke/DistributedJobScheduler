import axios, { AxiosError } from "axios";
import type {
  ApiSuccess,
  AuthPayload,
  DeadLetter,
  FailureAnalysis,
  FailureDiagnostic,
  Job,
  Organization,
  Page,
  ProcessMetrics,
  Project,
  ProjectMetrics,
  Queue,
  User,
  Worker,
  Workflow,
} from "../types/api";

const TOKEN_KEY = "pq_token";

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null): void {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

export const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL ?? "http://localhost:4000",
});

api.interceptors.request.use((config) => {
  const token = getToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  config.headers["x-request-id"] = crypto.randomUUID();
  return config;
});

export function apiErrorMessage(error: unknown): string {
  if (error instanceof AxiosError) {
    const message = error.response?.data?.error?.message;
    if (typeof message === "string" && message.length > 0) {
      return message;
    }
    return error.message;
  }
  return "Request failed";
}

function data<T>(response: { data: ApiSuccess<T> }): T {
  return response.data.data;
}

export const authApi = {
  register: (body: { email: string; password: string; name: string }) =>
    api.post<ApiSuccess<AuthPayload>>("/api/v1/auth/register", body).then(data),
  login: (body: { email: string; password: string }) =>
    api.post<ApiSuccess<AuthPayload>>("/api/v1/auth/login", body).then(data),
  me: () => api.get<ApiSuccess<{ user: User }>>("/api/v1/auth/me").then(data),
};

export const orgApi = {
  list: () => api.get<ApiSuccess<Page<Organization>>>("/api/v1/organizations").then(data),
  create: (body: { name: string; slug?: string }) =>
    api.post<ApiSuccess<{ organization: Organization }>>("/api/v1/organizations", body).then(data),
  get: (id: string) =>
    api.get<ApiSuccess<{ organization: Organization }>>(`/api/v1/organizations/${id}`).then(data),
};

export const projectApi = {
  list: (organizationId: string) =>
    api
      .get<ApiSuccess<Page<Project>>>("/api/v1/projects", { params: { organizationId, pageSize: 100 } })
      .then(data),
  create: (body: { organizationId: string; name: string }) =>
    api.post<ApiSuccess<{ project: Project }>>("/api/v1/projects", body).then(data),
  metrics: (id: string) =>
    api.get<ApiSuccess<{ metrics: ProjectMetrics }>>(`/api/v1/projects/${id}/metrics`).then(data),
};

export const queueApi = {
  list: (projectId: string) =>
    api.get<ApiSuccess<Page<Queue>>>("/api/v1/queues", { params: { projectId, pageSize: 100 } }).then(data),
  get: (id: string) => api.get<ApiSuccess<{ queue: Queue }>>(`/api/v1/queues/${id}`).then(data),
  create: (body: {
    projectId: string;
    name: string;
    concurrency?: number;
    retryPolicy?: {
      strategy: "FIXED" | "LINEAR" | "EXPONENTIAL";
      maxAttempts: number;
      baseDelayMs: number;
      maxDelayMs: number;
      jitterEnabled: boolean;
    };
  }) => api.post<ApiSuccess<{ queue: Queue }>>("/api/v1/queues", body).then(data),
  pause: (id: string) => api.post<ApiSuccess<{ queue: Queue }>>(`/api/v1/queues/${id}/pause`).then(data),
  resume: (id: string) => api.post<ApiSuccess<{ queue: Queue }>>(`/api/v1/queues/${id}/resume`).then(data),
  enqueue: (id: string, body: Record<string, unknown>) =>
    api.post<ApiSuccess<{ job?: Job; scheduledJob?: unknown; batch?: unknown; replayed: boolean }>>(
      `/api/v1/queues/${id}/jobs`,
      body,
    ).then(data),
};

export const jobApi = {
  list: (params: { queueId?: string; status?: string; page?: number }) =>
    api.get<ApiSuccess<Page<Job>>>("/api/v1/jobs", { params: { pageSize: 20, ...params } }).then(data),
  get: (id: string) =>
    api.get<ApiSuccess<{ job: Job; diagnostic: FailureDiagnostic | null }>>(`/api/v1/jobs/${id}`).then(data),
  cancel: (id: string) => api.post<ApiSuccess<{ job: Job }>>(`/api/v1/jobs/${id}/cancel`).then(data),
  workflow: (id: string) =>
    api.get<ApiSuccess<{ workflow: Workflow }>>(`/api/v1/workflows/${id}`).then(data),
  addDependency: (jobId: string, body: { dependsOnJobId: string; failurePolicy?: "BLOCK" | "SKIP" | "CONTINUE" }) =>
    api.post<ApiSuccess<{ dependency: unknown }>>(`/api/v1/jobs/${jobId}/dependencies`, body).then(data),
  removeDependency: (jobId: string, dependencyId: string) =>
    api.delete<ApiSuccess<{ deleted: boolean; id: string }>>(`/api/v1/jobs/${jobId}/dependencies/${dependencyId}`).then(data),
  failureAnalysis: (id: string) =>
    api
      .get<ApiSuccess<{ enabled: boolean; analysis: FailureAnalysis | null; source: string | null }>>(
        `/api/v1/jobs/${id}/failure-analysis`,
      )
      .then(data),
  requestFailureAnalysis: (id: string) =>
    api
      .post<ApiSuccess<{ enabled: boolean; analysis: FailureAnalysis | null; source: string | null }>>(
        `/api/v1/jobs/${id}/failure-analysis`,
      )
      .then(data),
};

export const workerApi = {
  list: (projectId: string) =>
    api.get<ApiSuccess<Page<Worker> & { thresholds?: { healthyMs: number; timeoutMs: number } }>>(
      "/api/v1/workers",
      { params: { projectId, pageSize: 50 } },
    ).then(data),
  get: (id: string) =>
    api.get<ApiSuccess<{ worker: Worker; thresholds: { healthyMs: number; timeoutMs: number } }>>(
      `/api/v1/workers/${id}`,
    ).then(data),
};

export const deadLetterApi = {
  list: (params: { queueId?: string; status?: string }) =>
    api
      .get<ApiSuccess<Page<DeadLetter>>>("/api/v1/dead-letter-jobs", { params: { pageSize: 20, ...params } })
      .then(data),
  replay: (id: string) =>
    api.post<ApiSuccess<{ deadLetter: DeadLetter }>>(`/api/v1/dead-letter-jobs/${id}/replay`).then(data),
  discard: (id: string) =>
    api.post<ApiSuccess<{ deadLetter: DeadLetter }>>(`/api/v1/dead-letter-jobs/${id}/discard`).then(data),
};

export const processApi = {
  health: () => api.get<ApiSuccess<{ status: string; service: string }>>("/health").then(data),
  metrics: () => api.get<ApiSuccess<ProcessMetrics>>("/metrics").then(data),
};
