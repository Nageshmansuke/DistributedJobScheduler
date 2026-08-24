# PulseQueue

PulseQueue is a distributed job scheduler. The idea is simple: you put work on a queue, several worker processes pick jobs from PostgreSQL, and a dashboard shows what is running, what failed, and which workers are still alive.

The system is split into four processes that share one database:

- **API** (`backend`) — login, orgs/projects/queues, enqueue jobs, metrics
- **Worker** — claims a job, runs a handler, writes the result
- **Scheduler** — promotes delayed/cron jobs, marks dead workers offline, recovers stuck jobs
- **Dashboard** (`frontend`) — React UI at http://localhost:5173

Postgres holds all state. Redis is started with Docker Compose but the application never connects to it. Job execution is at-least-once: a job can run more than once if a worker dies mid-run, but ingest with the same idempotency key does not create a duplicate row.

---

## 1. What we used

### Language and runtime

- TypeScript
- Node.js 20+

### Backend

| Piece | Why |
| --- | --- |
| Express 5 | HTTP API |
| Prisma + PostgreSQL 16 | schema, migrations, queries |
| JWT + bcrypt | login / register |
| Zod | request validation |
| Pino | logs |
| Helmet, CORS, express-rate-limit | basic API hardening |
| cron-parser | cron schedules |
| Vitest + Supertest | tests (not required to run the app) |
| tsx | run TypeScript in development |

Workers claim jobs with `SELECT … FOR UPDATE SKIP LOCKED` so two workers cannot take the same row. Queue concurrency is enforced in the same transaction.

### Frontend

| Piece | Why |
| --- | --- |
| React 19 | UI |
| Vite | dev server (port 5173) |
| React Router | pages |
| Axios | calls `/api/v1` |
| Tailwind CSS 4 | layout |
| Recharts | overview / metrics charts |
| lucide-react | icons |

### Infrastructure

- Docker Compose — Postgres 16 and Redis 7
- Postgres is published on **55432** (not 5432) so it does not clash with a local Windows Postgres install

### Job handlers (allowlist)

Workers only run these handlers. Arbitrary code is not loaded.

| Handler | What it does |
| --- | --- |
| `echo` | succeeds and returns the payload |
| `fail` | throws, used to demo retry and dead letter |
| `sleep` | waits, used to see RUNNING / concurrency |
| `timeout` | sleeps longer than `timeoutMs`, used to demo timeout recovery |

Optional: if `AI_API_KEY` is set, a failed job can request a written summary (OpenAI or Gemini). This is off by default and is not on the claim or scheduler path.

---

## 2. Prerequisites

Install these before the first run:

1. **Node.js 20 or newer** — `node -v`
2. **npm** (comes with Node)
3. **Docker Desktop** (Windows) so `docker compose` works
4. A browser (Chrome / Edge / Firefox)

You need **several terminals**. Typical layout:

1. Docker (postgres)
2. API (`npm run dev`)
3. Scheduler (`npm run scheduler`)
4. One or more workers (`npm run worker`)
5. Frontend (`npm run dev`)

Ports used:

| Port | Service |
| --- | --- |
| 55432 | PostgreSQL |
| 6379 | Redis (Compose only; unused by our code) |
| 4000 | API |
| 5173 | Dashboard |

---

## 3. How to run

Commands below are for Windows PowerShell from the project root.

### 3.1 Env files

```powershell
copy .env.example .env
cd backend
copy ..\.env.example .env
cd ..
```

Leave `WORKER_PROJECT_ID` empty for now. You fill it after you create a project in the UI.

Default database URL:

```
postgresql://pulsequeue:pulsequeue@localhost:55432/pulsequeue
```

### 3.2 Start Postgres

```powershell
docker compose up -d postgres redis
```

Wait until the postgres container is healthy (`docker compose ps`).

### 3.3 Backend — migrate and start API

```powershell
cd backend
npm install
npx prisma migrate deploy
npx prisma generate
npm run dev
```

Check: http://localhost:4000/health

### 3.4 Frontend

New terminal:

```powershell
cd frontend
npm install
npm run dev
```

Open http://localhost:5173

### 3.5 Scheduler and workers

Do this **after** you have created an organization, project, and queue in the UI (next section). Copy the project id from the header on Overview into `backend/.env`:

```
WORKER_PROJECT_ID=<paste-uuid-here>
```

Restart is not needed for the API, but workers read this file at start.

New terminals, still in `backend`:

```powershell
npm run scheduler
```

```powershell
$env:WORKER_NAME="w1"; npm run worker
```

Second worker (optional):

```powershell
$env:WORKER_NAME="w2"; npm run worker
```

Each worker name must be unique inside the project.

### Stop

- Ctrl+C in API / worker / scheduler / frontend terminals
- `docker compose down` — keeps the database volume
- `docker compose down -v` — wipes Postgres data

---

## 4. How to use the application

### 4.1 Register and sign in

1. Open http://localhost:5173
2. Click **Register**, enter name, email, password (min 8 characters)
3. You land on **Overview**. Later visits use **Sign in**

The account that creates the first organization becomes **ADMIN**. Roles: ADMIN > MANAGER > MEMBER. Members can view and enqueue; pause/resume and some write actions need a higher role.

### 4.2 Create org → project → queue

Overview has a four-step demo path. Do them in order:

1. **Create org** (default name “Demo Org”)
2. **Create project** (default “Demo Project”)
3. **Create queue** — name `inbox`, concurrency **2**, exponential retry, **maxAttempts = 2**, short delays so retries are easy to see
4. Copy the **project id** from the header into `backend/.env` as `WORKER_PROJECT_ID`, then start scheduler + workers as in 3.5

Use the org / project dropdowns in the top bar if you create more than one.

### 4.3 Enqueue jobs

From Overview, after a queue exists:

- **Enqueue echo** — should go QUEUED → CLAIMED → RUNNING → COMPLETED
- **Enqueue fail** — first attempt fails, job is retried after ~1s, second attempt goes to **DEAD_LETTER** (because maxAttempts is 2)

From **Queues → a queue**:

- Kind: `IMMEDIATE` or `DELAYED` (delayed needs `delayMs`; scheduler moves it to QUEUED when due)
- Handler: `echo` / `fail` / `sleep` / `timeout`
- Priority: CRITICAL is claimed first, then HIGH, NORMAL, LOW
- Payload must be valid JSON

Pause / Resume is on the queue page (not for MEMBER). A paused queue is not claimed.

### 4.4 Pages

| Page | What to look at |
| --- | --- |
| Overview | counts, job-status chart, demo enqueue |
| Queues | list + depth bar; open a queue to enqueue |
| Jobs | filter by status; click a row for detail |
| Job detail | timeline, logs, workflow graph, cancel, add dependency |
| Workers | heartbeat, ACTIVE / UNHEALTHY / OFFLINE |
| Dead letter | Replay (new retry budget) or Discard |
| Metrics | snapshot scores for the current project |

### 4.5 Job dependencies (DAG)

On a job detail page you can add “this job depends on &lt;other job id&gt;”.

Failure policy:

- **BLOCK** — dependent stays queued until the parent completes; if the parent is dead-letter / cancelled, this job does not run
- **SKIP** — dependent is marked SKIPPED if the parent failed permanently
- **CONTINUE** — dependent may run even if the parent failed

Cycles and self-edges are rejected. A job with unsatisfied BLOCK edges stays `QUEUED` and is not claimed.

### 4.6 Suggested walkthrough for a demo

1. Register, create org / project / queue, start scheduler + 2 workers
2. Enqueue several `echo` jobs — they spread across workers; at most 2 run at once on that queue
3. Enqueue `fail` — watch retry, then Dead letter → **Replay**
4. Open the failed job — execution list, diagnostic, optional analysis button if an API key is set
5. Stop one worker (Ctrl+C) — Workers page shows UNHEALTHY, then OFFLINE after a scheduler tick
6. Start the worker again — it comes back ACTIVE
7. Enqueue `timeout` or kill a worker during `sleep` to see stuck-job recovery

Health check: `GET http://localhost:4000/health`  
Process counters: `GET http://localhost:4000/metrics`

---

## 5. Database schema

ORM: Prisma. Database: PostgreSQL 16. Schema file: `backend/prisma/schema.prisma`. Tables are applied by the two migrations under `backend/prisma/migrations/`.

### 5.1 How the data is grouped

```
User ──< membership >── Organization
                              │
                              └── Project
                                    ├── Queue ── RetryPolicy (exactly one)
                                    │     ├── Job
                                    │     ├── Batch
                                    │     ├── ScheduledJob
                                    │     └── DeadLetterJob
                                    └── Worker ── WorkerHeartbeat
```

A **job** is the unit of work. Executions, logs, dependency edges, and failure analyses hang off the job. A worker is assigned to a job only while it is claimed/running; if the worker row is deleted, that assignment is set to null so history stays.

### 5.2 ER diagram

```mermaid
erDiagram
  users ||--o{ organization_members : "user_id"
  organizations ||--o{ organization_members : "organization_id"
  organizations ||--o{ projects : "organization_id"
  projects ||--o{ queues : "project_id"
  projects ||--o{ workers : "project_id"
  queues ||--|| retry_policies : "queue_id"
  queues ||--o{ jobs : "queue_id"
  queues ||--o{ batches : "queue_id"
  queues ||--o{ scheduled_jobs : "queue_id"
  queues ||--o{ dead_letter_jobs : "queue_id"
  batches ||--o{ jobs : "batch_id"
  scheduled_jobs ||--o{ jobs : "scheduled_job_id"
  users ||--o{ jobs : "created_by_id"
  users ||--o{ scheduled_jobs : "created_by_id"
  workers ||--o{ jobs : "worker_id"
  workers ||--o{ job_executions : "worker_id"
  workers ||--o{ worker_heartbeats : "worker_id"
  workers ||--o{ job_logs : "worker_id"
  workers ||--o{ dead_letter_jobs : "worker_id"
  jobs ||--o{ job_executions : "job_id"
  jobs ||--o{ job_logs : "job_id"
  jobs ||--o| dead_letter_jobs : "job_id"
  jobs ||--o{ job_dependencies : "job_id"
  jobs ||--o{ job_dependencies : "depends_on_job_id"
  jobs ||--o{ failure_analyses : "job_id"
  job_executions ||--o{ job_logs : "execution_id"
  job_executions ||--o{ failure_analyses : "execution_id"
```

### 5.3 Tables, primary keys, unique keys

Every table uses UUID `id` as the primary key.

| Table | Primary key | Unique / natural key | Purpose |
| --- | --- | --- | --- |
| `users` | `id` | `email` | login account, password hash |
| `organizations` | `id` | `slug` | tenant |
| `organization_members` | `id` | `(organization_id, user_id)` | who belongs to the org + role |
| `projects` | `id` | `(organization_id, slug)` | workspace for queues and workers |
| `queues` | `id` | `(project_id, name)` | concurrency, pause, default priority |
| `retry_policies` | `id` | `queue_id` (1:1) | max attempts, backoff, jitter |
| `batches` | `id` | — | counters for a group of jobs |
| `scheduled_jobs` | `id` | — | cron or one-shot definition |
| `jobs` | `id` | `(queue_id, idempotency_key)` | work item + status |
| `job_executions` | `id` | `(job_id, attempt)` | one row per attempt |
| `workers` | `id` | `(project_id, name)` | process registration |
| `worker_heartbeats` | `id` | — | heartbeat history |
| `job_logs` | `id` | — | log lines |
| `dead_letter_jobs` | `id` | `job_id` (1:1) | exhausted failures |
| `job_dependencies` | `id` | `(job_id, depends_on_job_id)` | DAG edge |
| `failure_analyses` | `id` | — | optional written summary of a failure |

`idempotency_key` can be null. Postgres treats nulls as distinct, so jobs without a key never collide. The same queue + key returns the original job instead of inserting again.

### 5.4 Foreign keys (what depends on what)

Owned children use **ON DELETE CASCADE**. Optional links (who ran it, who created it) use **ON DELETE SET NULL** so deleting a worker does not wipe job history.

| Child column | Parent | On delete | Meaning |
| --- | --- | --- | --- |
| `organization_members.organization_id` | `organizations.id` | CASCADE | membership dies with the org |
| `organization_members.user_id` | `users.id` | CASCADE | membership dies with the user |
| `projects.organization_id` | `organizations.id` | CASCADE | project belongs to one org |
| `queues.project_id` | `projects.id` | CASCADE | queue belongs to one project |
| `workers.project_id` | `projects.id` | CASCADE | worker belongs to one project |
| `retry_policies.queue_id` | `queues.id` | CASCADE | one policy per queue |
| `batches.queue_id` | `queues.id` | CASCADE | batch belongs to a queue |
| `scheduled_jobs.queue_id` | `queues.id` | CASCADE | schedule belongs to a queue |
| `scheduled_jobs.created_by_id` | `users.id` | SET NULL | creator optional |
| `jobs.queue_id` | `queues.id` | CASCADE | job lives on one queue |
| `jobs.batch_id` | `batches.id` | SET NULL | optional batch |
| `jobs.scheduled_job_id` | `scheduled_jobs.id` | SET NULL | optional cron parent |
| `jobs.worker_id` | `workers.id` | SET NULL | current assignee |
| `jobs.created_by_id` | `users.id` | SET NULL | who enqueued it |
| `job_executions.job_id` | `jobs.id` | CASCADE | attempts belong to the job |
| `job_executions.worker_id` | `workers.id` | SET NULL | which worker ran it |
| `worker_heartbeats.worker_id` | `workers.id` | CASCADE | heartbeat history |
| `job_logs.job_id` | `jobs.id` | CASCADE | logs belong to the job |
| `job_logs.execution_id` | `job_executions.id` | SET NULL | optional attempt link |
| `job_logs.worker_id` | `workers.id` | SET NULL | optional worker link |
| `dead_letter_jobs.job_id` | `jobs.id` | CASCADE | at most one DLQ row per job |
| `dead_letter_jobs.queue_id` | `queues.id` | CASCADE | listed per queue |
| `dead_letter_jobs.worker_id` | `workers.id` | SET NULL | last worker |
| `job_dependencies.job_id` | `jobs.id` | CASCADE | the waiting job |
| `job_dependencies.depends_on_job_id` | `jobs.id` | CASCADE | the parent job |
| `failure_analyses.job_id` | `jobs.id` | CASCADE | analysis belongs to the job |
| `failure_analyses.execution_id` | `job_executions.id` | SET NULL | optional attempt link |

`job_dependencies` is a self-relation on `jobs`: `job_id` waits on `depends_on_job_id`. Check constraint: the two ids cannot be equal.

### 5.5 Important columns on `jobs`

| Column | Role |
| --- | --- |
| `status` | QUEUED, SCHEDULED, CLAIMED, RUNNING, COMPLETED, FAILED, RETRYING, DEAD_LETTER, CANCELLED, SKIPPED |
| `priority` | LOW &lt; NORMAL &lt; HIGH &lt; CRITICAL (enum order; claim uses `ORDER BY priority DESC`) |
| `available_at` | claim only after this time (backoff / delay) |
| `lease_token` | set on claim; finish/recover no-op if the token no longer matches |
| `attempts` / `max_attempts` | retry vs dead letter |
| `handler` | `echo`, `fail`, `sleep`, or `timeout` |

### 5.6 Extra checks (in SQL, not only Prisma)

- `queues.concurrency >= 1`
- `retry_policies.max_attempts >= 1` and `max_delay_ms >= base_delay_ms`
- `jobs.attempts >= 0`, `max_attempts >= 1`
- `job_executions.attempt >= 1`
- batch counters are non-negative
- `failure_analyses.confidence` is null or between 0 and 1

Indexes worth knowing: claim path on queued jobs (`priority`, `available_at`, `created_at`), active jobs per queue, due scheduled jobs, worker `last_heartbeat_at`.

---

## 6. Job status path (short)

```
enqueue IMMEDIATE  →  QUEUED  →  CLAIMED  →  RUNNING  →  COMPLETED
                                              │
                                              └── FAILED → retry → QUEUED (later available_at)
                                                         → DEAD_LETTER if attempts used up

DELAYED / cron     →  SCHEDULED  →  (scheduler)  →  QUEUED
cancel             →  CANCELLED   (from QUEUED or SCHEDULED)
SKIP policy        →  SKIPPED
```

Claim order: highest priority, then oldest `available_at`, then oldest `created_at`. A queue with `concurrency = 2` will not have more than two CLAIMED+RUNNING jobs at once.
