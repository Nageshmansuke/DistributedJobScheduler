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
  const email = `phase9.${Date.now()}.${Math.random().toString(16).slice(2)}@example.com`;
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

async function sleep(ms: number) {
  await new Promise((resolve) => setTimeout(resolve, ms));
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

async function createProject(
  token: string,
  retryPolicy: {
    strategy: "FIXED" | "LINEAR" | "EXPONENTIAL";
    maxAttempts: number;
    baseDelayMs: number;
    maxDelayMs: number;
    jitterEnabled: boolean;
  },
) {
  const org = await request(app)
    .post("/api/v1/organizations")
    .set(auth(token))
    .send({ name: "Retry Org", slug: `rorg-${Date.now()}-${Math.random().toString(16).slice(2)}` });
  createdSlugs.push(org.body.data.organization.slug);
  const project = await request(app)
    .post("/api/v1/projects")
    .set(auth(token))
    .send({ organizationId: org.body.data.organization.id, name: "Retry Project" });
  const queue = await request(app)
    .post("/api/v1/queues")
    .set(auth(token))
    .send({
      projectId: project.body.data.project.id,
      name: "inbox",
      concurrency: 2,
      retryPolicy,
    });
  return {
    projectId: project.body.data.project.id as string,
    queueId: queue.body.data.queue.id as string,
  };
}

async function createJob(token: string, queueId: string, body: Record<string, unknown>) {
  const response = await request(app).post(`/api/v1/queues/${queueId}/jobs`).set(auth(token)).send(body);
  expect(response.status).toBe(201);
  return response.body.data.job as { id: string; maxAttempts: number };
}

async function runWorker(projectId: string) {
  const worker = new WorkerProcess({
    projectId,
    name: `retry-${Date.now()}-${Math.random().toString(16).slice(2)}`,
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

describe("retry engine", () => {
  it("re-queues a failed job after a FIXED delay and stops at maxAttempts", async () => {
    const { token } = await register();
    const { projectId, queueId } = await createProject(token, {
      strategy: "FIXED",
      maxAttempts: 2,
      baseDelayMs: 80,
      maxDelayMs: 80,
      jitterEnabled: false,
    });
    const created = await createJob(token, queueId, { handler: "fail", payload: {} });
    expect(created.maxAttempts).toBe(2);

    const worker = await runWorker(projectId);
    const waiting = await waitForJob(created.id, "QUEUED");
    expect(waiting.attempts).toBe(1);
    expect(waiting.workerId).toBeNull();
    expect(waiting.lastError).toMatch(/fail requested/i);
    expect(waiting.availableAt.getTime()).toBeGreaterThan(Date.now() - 20);

    const logs = await prisma.jobLog.findMany({ where: { jobId: created.id }, orderBy: { createdAt: "asc" } });
    expect(logs.map((row) => row.event)).toContain("retry_scheduled");

    await worker.pollOnce();
    expect((await prisma.job.findUnique({ where: { id: created.id } }))?.status).toBe("QUEUED");
    expect((await prisma.job.findUnique({ where: { id: created.id } }))?.attempts).toBe(1);

    const waitMs = Math.max(0, waiting.availableAt.getTime() - Date.now()) + 20;
    await sleep(waitMs);
    await worker.pollOnce();
    const terminal = await waitForJob(created.id, "DEAD_LETTER");
    expect(terminal.attempts).toBe(2);
    expect(terminal.availableAt.getTime()).toBeLessThanOrEqual(Date.now());

    const executions = await prisma.jobExecution.findMany({
      where: { jobId: created.id },
      orderBy: { attempt: "asc" },
    });
    expect(executions).toHaveLength(2);
    expect(executions.every((row) => row.status === "FAILED")).toBe(true);
    const dead = await prisma.deadLetterJob.findUnique({ where: { jobId: created.id } });
    expect(dead?.status).toBe("OPEN");
    expect(dead?.attemptCount).toBe(2);
    await worker.shutdown();
  });

  it("records LINEAR and EXPONENTIAL delay metadata on retry_scheduled", async () => {
    const { token } = await register();
    const linear = await createProject(token, {
      strategy: "LINEAR",
      maxAttempts: 3,
      baseDelayMs: 100,
      maxDelayMs: 10_000,
      jitterEnabled: false,
    });
    const exponential = await createProject(token, {
      strategy: "EXPONENTIAL",
      maxAttempts: 4,
      baseDelayMs: 100,
      maxDelayMs: 10_000,
      jitterEnabled: false,
    });

    const linearJob = await createJob(token, linear.queueId, { handler: "fail", payload: {} });
    const expJob = await createJob(token, exponential.queueId, { handler: "fail", payload: {} });
    const linearWorker = await runWorker(linear.projectId);
    const expWorker = await runWorker(exponential.projectId);
    await waitForJob(linearJob.id, "QUEUED");
    await waitForJob(expJob.id, "QUEUED");

    const linearLog = await prisma.jobLog.findFirst({
      where: { jobId: linearJob.id, event: "retry_scheduled" },
    });
    const expLog = await prisma.jobLog.findFirst({
      where: { jobId: expJob.id, event: "retry_scheduled" },
    });
    expect((linearLog?.metadata as { strategy?: string; delayMs?: number }).strategy).toBe("LINEAR");
    expect((linearLog?.metadata as { delayMs?: number }).delayMs).toBe(100);
    expect((expLog?.metadata as { strategy?: string; delayMs?: number }).strategy).toBe("EXPONENTIAL");
    expect((expLog?.metadata as { delayMs?: number }).delayMs).toBe(100);

    const linearWait = await prisma.job.findUnique({ where: { id: linearJob.id } });
    await sleep(Math.max(0, (linearWait?.availableAt.getTime() ?? 0) - Date.now()) + 20);
    await linearWorker.pollOnce();
    await waitForJob(linearJob.id, "QUEUED");
    const linearSecond = await prisma.jobLog.findMany({
      where: { jobId: linearJob.id, event: "retry_scheduled" },
      orderBy: { createdAt: "asc" },
    });
    expect((linearSecond.at(-1)?.metadata as { delayMs?: number }).delayMs).toBe(200);

    const expWait = await prisma.job.findUnique({ where: { id: expJob.id } });
    await sleep(Math.max(0, (expWait?.availableAt.getTime() ?? 0) - Date.now()) + 20);
    await expWorker.pollOnce();
    await waitForJob(expJob.id, "QUEUED");
    await sleep(Math.max(0, ((await prisma.job.findUnique({ where: { id: expJob.id } }))?.availableAt.getTime() ?? 0) - Date.now()) + 20);
    await expWorker.pollOnce();
    await waitForJob(expJob.id, "QUEUED");
    const expLogs = await prisma.jobLog.findMany({
      where: { jobId: expJob.id, event: "retry_scheduled" },
      orderBy: { createdAt: "asc" },
    });
    expect(expLogs.map((row) => (row.metadata as { delayMs?: number }).delayMs)).toEqual([100, 200, 400]);

    await linearWorker.shutdown();
    await expWorker.shutdown();
  });

  it("allows cancel while a retry is waiting", async () => {
    const { token } = await register();
    const { projectId, queueId } = await createProject(token, {
      strategy: "FIXED",
      maxAttempts: 3,
      baseDelayMs: 5_000,
      maxDelayMs: 5_000,
      jitterEnabled: false,
    });
    const created = await createJob(token, queueId, { handler: "fail", payload: {} });
    const worker = await runWorker(projectId);
    await waitForJob(created.id, "QUEUED");

    const cancelled = await request(app).post(`/api/v1/jobs/${created.id}/cancel`).set(auth(token));
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data.job.status).toBe("CANCELLED");
    await worker.shutdown();
  });
});
