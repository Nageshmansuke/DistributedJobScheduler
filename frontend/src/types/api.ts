export type ApiError = {
  success: false;
  error: { code: string; message: string; details?: Record<string, unknown> };
  requestId: string;
};

export type ApiSuccess<T> = {
  success: true;
  data: T;
  requestId: string;
};

export type Page<T> = {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
};

export type User = {
  id: string;
  email: string;
  name: string;
  createdAt: string;
};

export type AuthPayload = {
  user: User;
  token: string;
  tokenType: "Bearer";
  expiresIn: string;
};

export type Organization = {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  role?: "ADMIN" | "MANAGER" | "MEMBER";
};

export type Project = {
  id: string;
  organizationId: string;
  name: string;
  slug: string;
  description: string | null;
};

export type QueueStats = {
  depth: number;
  queued: number;
  scheduled: number;
  claimed: number;
  running: number;
  completed: number;
  failed: number;
  skipped?: number;
  deadLetter: number;
};

export type RetryPolicy = {
  strategy: "FIXED" | "LINEAR" | "EXPONENTIAL";
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
  jitterEnabled: boolean;
};

export type Queue = {
  id: string;
  projectId: string;
  name: string;
  description: string | null;
  status: "ACTIVE" | "PAUSED";
  concurrency: number;
  defaultPriority: "LOW" | "NORMAL" | "HIGH" | "CRITICAL";
  retryPolicy?: RetryPolicy;
  stats?: QueueStats;
};

export type Job = {
  id: string;
  queueId: string;
  status: string;
  kind: string;
  handler: string;
  payload: Record<string, unknown>;
  priority: string;
  attempts: number;
  maxAttempts: number;
  availableAt: string;
  createdAt: string;
  lastError: string | null;
  queue?: { id: string; name: string };
  executions?: Execution[];
  logs?: JobLog[];
  deadLetter?: DeadLetter | null;
};

export type Execution = {
  id: string;
  attempt: number;
  status: string;
  workerId?: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  error: string | null;
};

export type FailureDiagnostic = {
  source: "rules";
  whatFailed: string;
  probableReason: string;
  attempts: number;
  maxAttempts: number;
  workerId: string | null;
  recommendedAction: string;
};

export type FailureAnalysis = {
  id: string;
  jobId: string;
  executionId: string | null;
  status: "READY" | "FAILED" | "UNAVAILABLE";
  category: string | null;
  summary: string | null;
  probableCause: string | null;
  recommendation: string | null;
  confidence: number | null;
  provider: string;
  model: string;
  error: string | null;
  createdAt: string;
};

export type WorkflowNode = {
  id: string;
  handler: string;
  status: string;
  queueId: string;
  displayStatus: string;
};

export type WorkflowEdge = {
  id: string;
  jobId: string;
  dependsOnJobId: string;
  failurePolicy: "BLOCK" | "SKIP" | "CONTINUE";
};

export type Workflow = {
  originJobId: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
};

export type JobLog = {
  id: string;
  level: string;
  event: string;
  message: string;
  createdAt: string;
};

export type Worker = {
  id: string;
  projectId: string;
  name: string;
  status: string;
  health: "HEALTHY" | "DEGRADED" | "UNHEALTHY";
  heartbeatAgeMs: number | null;
  lastHeartbeatAt: string | null;
  activeJobCount: number;
  processedJobCount: number;
  failedJobCount: number;
  hostname: string | null;
  startedAt: string;
  stoppedAt: string | null;
  heartbeats?: Heartbeat[];
};

export type Heartbeat = {
  id: string;
  status: string;
  activeJobCount: number;
  processedJobCount: number;
  recordedAt: string;
};

export type DeadLetter = {
  id: string;
  jobId: string;
  queueId: string;
  status: "OPEN" | "REPLAYED" | "DISCARDED";
  reason: string | null;
  lastError: string | null;
  attemptCount: number;
  createdAt: string;
  job?: { id: string; status: string; handler: string };
  queue?: { id: string; name: string };
};

export type ReliabilityScores = {
  successRate: number | null;
  deadLetterRate: number | null;
  retryRate: number | null;
  workerHealthScore: number | null;
  queueReliability: number | null;
  sample: {
    settled: number;
    completed: number;
    deadLetter: number;
    cancelled: number;
    settledWithRetry: number;
    workers: number;
  };
};

export type ProjectMetrics = {
  projectId: string;
  generatedAt: string;
  jobs: Record<string, number>;
  queues: Record<string, number>;
  deadLetter: Record<string, number>;
  workers: {
    byStatus: Record<string, number>;
    byHealth: Record<string, number>;
  };
  failures?: Record<string, number>;
  scores?: ReliabilityScores;
  queueScores?: Array<ReliabilityScores & { queueId: string; name: string }>;
  formulas?: Record<string, string>;
  thresholds: { healthyMs: number; timeoutMs: number };
};

export type ProcessMetrics = {
  service: string;
  startedAt: string;
  uptimeMs: number;
  requests: {
    total: number;
    success: number;
    clientError: number;
    serverError: number;
    avgDurationMs: number;
    maxDurationMs: number;
  };
};
