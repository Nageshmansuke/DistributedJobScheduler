import request from "supertest";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/config/prisma.js";
import { organizationRepository } from "../src/repositories/organization-repository.js";
import { userRepository } from "../src/repositories/user-repository.js";
import { WorkerProcess } from "../src/workers/worker-process.js";

const app = createApp();
const createdEmails: string[] = [];
const createdSlugs: string[] = [];

function uniqueEmail(): string {
  const email = `phase8.${Date.now()}.${Math.random().toString(16).slice(2)}@example.com`;
  createdEmails.push(email);
  return email;
}

function auth(token: string) {
  return { Authorization: `Bearer ${token}` };
}

async function waitForJob(id: string, status: string, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const row = await prisma.job.findUnique({ where: { id } });
    if (row?.status === status) {
      return row;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  const row = await prisma.job.findUnique({ where: { id } });
  throw new Error(`Timed out waiting for ${status}; last status=${row?.status}`);
}

async function register() {
  const email = uniqueEmail();
  const response = await request(app).post("/api/v1/auth/register").send({
    email,
    password: "password12",
    name: "Nagesh",
  });
  return { token: response.body.data.token as string };
}

async function createProject(token: string, concurrency = 2) {
  const org = await request(app)
    .post("/api/v1/organizations")
    .set(auth(token))
    .send({ name: "Exec Org", slug: `eorg-${Date.now()}-${Math.random().toString(16).slice(2)}` });
  createdSlugs.push(org.body.data.organization.slug);
  const project = await request(app)
    .post("/api/v1/projects")
    .set(auth(token))
    .send({ organizationId: org.body.data.organization.id, name: "Exec Project" });
  const queue = await request(app)
    .post("/api/v1/queues")
    .set(auth(token))
    .send({
      projectId: project.body.data.project.id,
      name: "inbox",
      concurrency,
      retryPolicy: {
        strategy: "FIXED",
        maxAttempts: 1,
        baseDelayMs: 10,
        maxDelayMs: 10,
        jitterEnabled: false,
      },
    });
  return {
    projectId: project.body.data.project.id as string,
    queueId: queue.body.data.queue.id as string,
  };
}

async function createJob(token: string, queueId: string, body: Record<string, unknown>) {
  const response = await request(app).post(`/api/v1/queues/${queueId}/jobs`).set(auth(token)).send(body);
  expect(response.status).toBe(201);
  return response.body.data.job as { id: string };
}

async function runWorker(projectId: string) {
  const worker = new WorkerProcess({
    projectId,
    name: `exec-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    pollIntervalMs: 20_000,
    heartbeatIntervalMs: 20_000,
    workerConcurrency: 2,
  });
  await worker.start();
  return worker;
}

afterEach(async () => {
  if (createdSlugs.length > 0) {
    await organizationRepository.deleteBySlugs([...createdSlugs]);
    createdSlugs.length = 0;
  }
  if (createdEmails.length > 0) {
    await userRepository.deleteByEmails([...createdEmails]);
    createdEmails.length = 0;
  }
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("job execution", () => {
  it("runs echo through QUEUED to COMPLETED with logs and an execution row", async () => {
    const { token } = await register();
    const { projectId, queueId } = await createProject(token);
    const created = await createJob(token, queueId, {
      handler: "echo",
      payload: { message: "hello" },
    });

    const worker = await runWorker(projectId);
    const job = await waitForJob(created.id, "COMPLETED");
    expect(job.startedAt).toBeTruthy();
    expect(job.completedAt).toBeTruthy();
    expect(job.lastError).toBeNull();

    const detail = await request(app).get(`/api/v1/jobs/${created.id}`).set(auth(token));
    expect(detail.status).toBe(200);
    expect(detail.body.data.job.status).toBe("COMPLETED");
    expect(detail.body.data.job.executions).toHaveLength(1);
    expect(detail.body.data.job.executions[0].status).toBe("COMPLETED");
    expect(detail.body.data.job.executions[0].durationMs).toBeGreaterThanOrEqual(0);
    const events = detail.body.data.job.logs.map((log: { event: string }) => log.event);
    expect(events).toContain("started");
    expect(events).toContain("handler");
    expect(events).toContain("completed");

    await worker.shutdown();
  });

  it("marks fail as DEAD_LETTER when maxAttempts is 1", async () => {
    const { token } = await register();
    const { projectId, queueId } = await createProject(token);
    const created = await createJob(token, queueId, { handler: "fail", payload: {} });

    const worker = await runWorker(projectId);
    const job = await waitForJob(created.id, "DEAD_LETTER");
    expect(job.lastError).toMatch(/fail requested/i);
    expect(job.failureCategory).toBe("APPLICATION_ERROR");
    expect(job.attempts).toBe(1);
    expect(job.status).toBe("DEAD_LETTER");

    const execution = await prisma.jobExecution.findFirst({ where: { jobId: created.id } });
    expect(execution?.status).toBe("FAILED");
    const dead = await prisma.deadLetterJob.findUnique({ where: { jobId: created.id } });
    expect(dead?.status).toBe("OPEN");

    const workerRow = await prisma.worker.findUnique({ where: { id: worker.id! } });
    expect(workerRow?.failedJobCount).toBe(1);
    expect(workerRow?.processedJobCount).toBe(0);

    await worker.shutdown();
    const again = await prisma.job.findUnique({ where: { id: created.id } });
    expect(again?.status).toBe("DEAD_LETTER");
  });

  it("times out the timeout handler and records TIMED_OUT", async () => {
    const { token } = await register();
    const { projectId, queueId } = await createProject(token);
    const created = await createJob(token, queueId, {
      handler: "timeout",
      payload: {},
      timeoutMs: 40,
    });

    const worker = await runWorker(projectId);
    const job = await waitForJob(created.id, "DEAD_LETTER");
    expect(job.failureCategory).toBe("TIMEOUT");
    expect(job.lastError).toMatch(/timeout/i);

    const execution = await prisma.jobExecution.findFirst({ where: { jobId: created.id } });
    expect(execution?.status).toBe("TIMED_OUT");
    await worker.shutdown();
  });

  it("updates batch counters when a child completes", async () => {
    const { token } = await register();
    const { projectId, queueId } = await createProject(token);
    const batch = await request(app)
      .post(`/api/v1/queues/${queueId}/jobs`)
      .set(auth(token))
      .send({ kind: "BATCH", name: "import", jobs: [{ handler: "echo", payload: { n: 1 } }] });
    expect(batch.status).toBe(201);
    const jobId = batch.body.data.batch.jobs[0].id as string;

    const worker = await runWorker(projectId);
    await waitForJob(jobId, "COMPLETED");
    const row = await prisma.batch.findUnique({ where: { id: batch.body.data.batch.id } });
    expect(row?.queued).toBe(0);
    expect(row?.running).toBe(0);
    expect(row?.completed).toBe(1);
    expect(row?.failed).toBe(0);
    await worker.shutdown();
  });

  it("rejects cancel after the job is RUNNING or COMPLETED", async () => {
    const { token } = await register();
    const { projectId, queueId } = await createProject(token);
    const created = await createJob(token, queueId, {
      handler: "sleep",
      payload: { durationMs: 250 },
      timeoutMs: 5_000,
    });

    const worker = await runWorker(projectId);
    await waitForJob(created.id, "RUNNING");
    const runningCancel = await request(app).post(`/api/v1/jobs/${created.id}/cancel`).set(auth(token));
    expect(runningCancel.status).toBe(409);

    await waitForJob(created.id, "COMPLETED");
    const doneCancel = await request(app).post(`/api/v1/jobs/${created.id}/cancel`).set(auth(token));
    expect(doneCancel.status).toBe(409);
    await worker.shutdown();
  });

  it("drains in-flight work before going offline", async () => {
    const { token } = await register();
    const { projectId, queueId } = await createProject(token);
    const created = await createJob(token, queueId, {
      handler: "sleep",
      payload: { durationMs: 200 },
      timeoutMs: 5_000,
    });

    const worker = await runWorker(projectId);
    await waitForJob(created.id, "RUNNING");
    await worker.shutdown();

    const job = await prisma.job.findUnique({ where: { id: created.id } });
    expect(job?.status).toBe("COMPLETED");
    const stopped = await prisma.worker.findUnique({ where: { id: worker.id! } });
    expect(stopped?.status).toBe("OFFLINE");
    expect(stopped?.activeJobCount).toBe(0);
  });
});
