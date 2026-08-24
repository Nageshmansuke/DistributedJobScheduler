# PulseQueue

A PostgreSQL-backed distributed job scheduler with competing workers, retries, and an operations dashboard.

HTTP APIs are a poor place to run slow or unreliable work. PulseQueue moves that work onto named queues. Independent worker processes claim jobs with database row locks, a scheduler handles delayed/cron expansion and crash recovery, and a React console shows what is running, what failed, and which workers are still alive.

---

## Overview

PulseQueue is a **modular monolith**: one TypeScript codebase, three process kinds (API, worker, scheduler), and PostgreSQL as the only source of truth.

It exists to show a complete job-processing path, not a CRUD wrapper around a queue library:

- ingest with idempotency keys
- atomic claim under concurrency limits
- retries with backoff, then a dead-letter queue
- worker liveness and stuck-job recovery
- optional DAG dependencies and optional AI failure summaries

Execution is **at-least-once**. Duplicate HTTP ingest is prevented per queue + idempotency key. Exactly-once handler execution is not claimed.

Redis is started by Docker Compose and is **not used by application code**. There is no Redis client and `REDIS_URL` is not read at runtime.

---

## Key Features

Verified in this repository:

- **Organizations, projects, queues** — JWT auth, bcrypt passwords, org-scoped RBAC (`ADMIN` > `MANAGER` > `MEMBER`)
- **Job ingest** — `IMMEDIATE`, `DELAYED`, `SCHEDULED`, `RECURRING` (cron definitions), and `BATCH` (up to 50 items) via the API
- **Distributed workers** — separate Node processes poll, claim, and run allowlisted handlers: `echo`, `fail`, `sleep`, `timeout`
- **Atomic claiming** — queue `FOR UPDATE` + job `FOR UPDATE SKIP LOCKED`; proven by tests, not by the UI
- **Priority** — `LOW` < `NORMAL` < `HIGH` < `CRITICAL` (PostgreSQL enum order; claim uses `ORDER BY priority DESC`)
- **Concurrency** — per-queue cap on `CLAIMED` + `RUNNING`; per-worker cap (`WORKER_CONCURRENCY`, default 4)
- **Retries** — `FIXED`, `LINEAR`, `EXPONENTIAL` backoff with optional full jitter; durable wait is `QUEUED` + `available_at`
- **Dead-letter queue** — after `maxAttempts`; replay (MANAGER+) or discard
- **Heartbeats** — workers write `last_heartbeat_at`; health is derived (`HEALTHY` / `DEGRADED` / `UNHEALTHY`)
- **Scheduler** — promotes due delayed jobs, expands cron/ONCE definitions, reclaims orphans/timeouts, marks stale workers `OFFLINE`
- **Stuck-job recovery** — `CLAIMED` requeues; `RUNNING` fails then retries/DLQ; `lease_token` blocks a late `COMPLETED`
- **Job dependencies** — DAG edges with `BLOCK` / `SKIP` / `CONTINUE`; cycle detection; `BLOCKED` is display-only
- **AI failure analysis** — optional OpenAI or Gemini; off when `AI_API_KEY` is empty; never on the claim or scheduler path
- **Dashboard** — React app for queues, jobs, workers, DLQ, metrics, workflow graph, and diagnostics
- **Metrics** — in-process API counters (`GET /metrics`) and project snapshot scores (`null` if there is no sample)

The dashboard enqueue form covers **IMMEDIATE** and **DELAYED**. Recurring and batch ingest are available on the API.

---

## Architecture

```mermaid
flowchart TB
    UI[React dashboard :5173]
    API[Express API :4000]
    PG[(PostgreSQL 16 :55432)]
    W[Worker processes]
    S[Scheduler process]
    R[Redis 7 :6379]

    UI -->|JWT REST /api/v1| API
    API --> PG
    W --> PG
    S --> PG

    R -.->|Compose only — no app client| PG
```

| Process | Start | Role |
| --- | --- | --- |
| API | `cd backend && npm run dev` | Auth, ingest, queries, metrics |
| Worker | `cd backend && npm run worker` | Heartbeat, claim, execute |
| Scheduler | `cd backend && npm run scheduler` | Delayed/cron promotion, orphan reclaim |
| Dashboard | `cd frontend && npm run dev` | Operations UI (no BFF) |

Workers and the scheduler talk to PostgreSQL through the same Prisma client. They do not call the HTTP API.

Claim path (one transaction per queue): lock an `ACTIVE` queue row, count `CLAIMED`+`RUNNING` against `queues.concurrency`, lock one due `QUEUED` job with `SKIP LOCKED`, set `CLAIMED` and a `lease_token`, insert `job_executions`.

```mermaid
stateDiagram-v2
    [*] --> QUEUED: IMMEDIATE ingest
    [*] --> SCHEDULED: DELAYED / SCHEDULED ingest
    SCHEDULED --> QUEUED: scheduler
    QUEUED --> CLAIMED: worker claim
    CLAIMED --> RUNNING: handler start
    CLAIMED --> QUEUED: orphan reclaim
    RUNNING --> COMPLETED: success
    RUNNING --> FAILED: handler error / timeout recover
    FAILED --> QUEUED: retry with available_at
    FAILED --> DEAD_LETTER: max attempts
    DEAD_LETTER --> QUEUED: replay
    QUEUED --> CANCELLED: cancel
    SCHEDULED --> CANCELLED: cancel
    QUEUED --> SKIPPED: SKIP dependency
```

`RECURRING` ingest writes a `scheduled_jobs` row and no job until the scheduler fires.

---

## Tech stack

| Layer | Choice |
| --- | --- |
| Language | TypeScript, Node.js 20+ |
| API | Express 5, Zod, Pino, Helmet, JWT, bcrypt |
| Data | PostgreSQL 16, Prisma 6 |
| Workers / scheduler | Same backend package, `tsx` |
| UI | React 19, Vite, Tailwind CSS 4, React Router, Axios, Recharts |
| Infra | Docker Compose for Postgres (and unused Redis) |
| Tests | Vitest + Supertest against a live database |

---

## Prerequisites

- Node.js 20+
- Docker Desktop (or Docker Engine + Compose v2)
- Several terminals (API, scheduler, workers, frontend)

| Port | Service |
| --- | --- |
| 55432 | PostgreSQL (mapped from 5432 in the container) |
| 6379 | Redis (Compose only) |
| 4000 | API |
| 5173 | Dashboard |

Postgres uses **55432** so it does not collide with a local Windows install on 5432/5433.

---

## Run locally

Windows PowerShell from the repo root:

```powershell
copy .env.example .env
docker compose up -d postgres
cd backend
copy ..\.env.example .env
npm install
npx prisma migrate deploy
npx prisma generate
npm run dev
```

macOS / Linux: use `cp .env.example .env` instead of `copy`.

API: http://localhost:4000 — `GET /health`

New terminal:

```powershell
cd frontend
npm install
npm run dev
```

Dashboard: http://localhost:5173

Register, then on Overview create an organization, project, and queue. Copy the **project id** into `backend/.env` as `WORKER_PROJECT_ID`.

New terminals, still in `backend`:

```powershell
npm run scheduler
```

```powershell
$env:WORKER_NAME="w1"; npm run worker
```

Use a unique `WORKER_NAME` per process (`w2`, `w3`, …).

Optional: `docker compose up -d redis` as well. The app does not connect to it. `npm run infra:up` in the repo root starts both containers.

Stop: Ctrl+C in Node terminals. `docker compose down` keeps volumes. `docker compose down -v` wipes the database.

### Quick demo

1. Enqueue `echo` — should complete and spread across workers; queue concurrency is enforced.
2. Enqueue `fail` with `maxAttempts` 2 — retry, then Dead letter. Replay resets the retry budget.
3. Stop a worker — health goes UNHEALTHY, then OFFLINE after a scheduler tick.
4. On a job detail page, add a dependency and inspect the workflow graph.

Atomic claiming is covered by `npm run test:mandatory` (cases 4 and 5).

---

## Environment

Copy `.env.example` to `.env` (repo root) and `backend/.env`. The API loads `backend/.env` then the repo-root `.env`. Required for boot: `DATABASE_URL`, `JWT_SECRET` (at least 16 characters).

| Variable | Role |
| --- | --- |
| `DATABASE_URL` | Postgres (`postgresql://pulsequeue:pulsequeue@localhost:55432/pulsequeue`) |
| `JWT_SECRET` / `JWT_EXPIRES_IN` | Bearer tokens |
| `CORS_ORIGIN` | Dashboard origin (`http://localhost:5173`) |
| `WORKER_PROJECT_ID` | Required to start a worker |
| `WORKER_NAME` | Unique per process; otherwise `worker-{hostname}-{pid}` |
| `WORKER_CONCURRENCY` | In-process claim cap (default 4) |
| `WORKER_POLL_INTERVAL_MS` | Claim poll (default 1000) |
| `HEARTBEAT_INTERVAL_MS` / `HEARTBEAT_TIMEOUT_MS` | Liveness (defaults 5000 / 15000) |
| `SCHEDULER_POLL_INTERVAL_MS` | Scheduler tick (default 2000) |
| `AUTH_RATE_LIMIT_MAX` | Register/login throttle |
| `AI_API_KEY` / `AI_PROVIDER` / `AI_MODEL` | Optional failure analysis |

`RATE_LIMIT_MAX` is parsed but not applied to general API routes. `JOB_LEASE_MS` is documented only and is not read. `REDIS_URL` is not read.

---

## Scripts

Root:

```bash
npm run infra:up      # postgres + redis
npm run infra:down
npm run infra:ps
```

Backend (`cd backend`):

```bash
npm run dev           # API
npm run worker
npm run scheduler
npm test              # full Vitest suite (needs live Postgres)
npm run test:mandatory
npx prisma migrate deploy
npx prisma generate
```

Frontend (`cd frontend`):

```bash
npm run dev
npm run build
```

---

## Project layout

```
backend/                 API, worker, scheduler, Prisma, tests
  src/server.ts          API entry
  src/workers/           Worker process
  src/scheduler/         Scheduler process
  prisma/                schema + migrations
frontend/                React dashboard
docker-compose.yml       Postgres 16 + Redis 7
.env.example
docs/                    architecture, API, database, decisions
```

There are no Docker images for the API, worker, scheduler, or frontend.

---

## API and data

REST under `/api/v1` with `{ success, data | error, requestId }`. Register and login are public; other `/api/v1` routes need `Authorization: Bearer`. Endpoint list: [docs/api.md](docs/api.md), [docs/openapi.yaml](docs/openapi.yaml).

Core tables: `organizations` → `projects` → `queues` (1:1 `retry_policies`) → `jobs`. Attempts live in `job_executions`. Workers and `worker_heartbeats` are project-scoped. Exhausted jobs get a `dead_letter_jobs` row. DAG edges are `job_dependencies`. Optional AI rows are `failure_analyses` and never drive job state.

---

## Testing

Tests hit a real Postgres (`DATABASE_URL`). They force `AI_API_KEY` empty so no live model is called.

```bash
cd backend
npm test
npm run test:mandatory
```

`test:mandatory` covers JWT, ingest, unknown handlers, concurrent `claimNext`, two `WorkerProcess` instances, backoff math, retry/DLQ, pause, heartbeat, invalid cancel, and idempotency.

---

## What this demonstrates

- Competing consumers with `SELECT … FOR UPDATE SKIP LOCKED`
- Cluster-wide vs process-local concurrency
- At-least-once delivery vs ingest idempotency
- Lease tokens vs in-flight handler cancellation (the latter is not guaranteed)
- Liveness (heartbeats) vs safety (row locks)
- DAG eligibility in SQL, not only in the UI

---

## Limitations

- Not exactly-once execution
- Redis is unused
- Reliability scores are lifetime snapshots, not a 24-hour SLO
- Handlers are the four allowlisted names above
- AI is optional and cannot change job state
- `/health` does not ping Postgres
- App processes are not containerized

---

## Further reading

| Doc | Contents |
| --- | --- |
| [GUIDE.md](GUIDE.md) | Stack, setup, usage, schema |

