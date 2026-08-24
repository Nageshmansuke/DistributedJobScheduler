import request from "supertest";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/config/prisma.js";
import { organizationRepository } from "../src/repositories/organization-repository.js";
import { userRepository } from "../src/repositories/user-repository.js";
import { jobClaimService } from "../src/services/job-claim-service.js";
import { jobExecutionService } from "../src/services/job-execution-service.js";
import { schedulerService } from "../src/services/scheduler-service.js";
import { workerRuntimeService } from "../src/services/worker-runtime-service.js";

const app = createApp();
const createdEmails: string[] = [];
const createdSlugs: string[] = [];

function uniqueEmail(): string {
  const email = `stuck.${Date.now()}.${Math.random().toString(16).slice(2)}@example.com`;
  createdEmails.push(email);
  return email;
}

function auth(token: string) {
  return { Authorization: `Bearer ${token}` };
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

async function createProject(token: string, maxAttempts = 2) {
  const org = await request(app)
    .post("/api/v1/organizations")
    .set(auth(token))
    .send({ name: "Stuck Org", slug: `storg-${Date.now()}-${Math.random().toString(16).slice(2)}` });
  createdSlugs.push(org.body.data.organization.slug);
  const project = await request(app)
    .post("/api/v1/projects")
    .set(auth(token))
    .send({ organizationId: org.body.data.organization.id, name: "Stuck Project" });
  const queue = await request(app)
    .post("/api/v1/queues")
    .set(auth(token))
    .send({
      projectId: project.body.data.project.id,
      name: "inbox",
      concurrency: 2,
      retryPolicy: {
        strategy: "FIXED",
        maxAttempts,
        baseDelayMs: 1,
        maxDelayMs: 1,
        jitterEnabled: false,
      },
    });
  return {
    projectId: project.body.data.project.id as string,
    queueId: queue.body.data.queue.id as string,
  };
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

async function claimRunning(projectId: string, queueId: string, token: string, timeoutMs = 30_000) {
  const created = await request(app)
    .post(`/api/v1/queues/${queueId}/jobs`)
    .set(auth(token))
    .send({ handler: "echo", payload: {}, timeoutMs });
  const worker = await workerRuntimeService.register({
    projectId,
    name: `stuck-${Date.now()}-${Math.random().toString(16).slice(2)}`,
  });
  await workerRuntimeService.markActive(worker.id);
  const claimed = await jobClaimService.claimNext(projectId, worker.id);
  expect(claimed?.id).toBe(created.body.data.job.id);
  await prisma.job.update({
    where: { id: claimed!.id },
    data: { status: "RUNNING", startedAt: new Date() },
  });
  return { jobId: claimed!.id, workerId: worker.id, claimed };
}

describe("stuck job recovery", () => {
  it("does not recover a healthy in-timeout execution", async () => {
    const { token } = await register();
    const { projectId, queueId } = await createProject(token);
    const { jobId, workerId } = await claimRunning(projectId, queueId, token, 60_000);
    await prisma.worker.update({
      where: { id: workerId },
      data: { lastHeartbeatAt: new Date() },
    });
    await schedulerService.tick();
    const job = await prisma.job.findUnique({ where: { id: jobId } });
    expect(job?.status).toBe("RUNNING");
  });

  it("detects a timed-out RUNNING job even if the worker heartbeat is fresh", async () => {
    const { token } = await register();
    const { projectId, queueId } = await createProject(token, 2);
    const { jobId, workerId } = await claimRunning(projectId, queueId, token, 50);
    await prisma.job.update({
      where: { id: jobId },
      data: { startedAt: new Date(Date.now() - 5_000) },
    });
    await prisma.worker.update({
      where: { id: workerId },
      data: { lastHeartbeatAt: new Date() },
    });
    await schedulerService.tick();
    const job = await prisma.job.findUnique({ where: { id: jobId } });
    expect(job?.status).toBe("QUEUED");
    const logs = await prisma.jobLog.findMany({ where: { jobId } });
    expect(logs.map((row) => row.event)).toContain("JOB_EXECUTION_TIMEOUT");
    expect(logs.map((row) => row.event)).toContain("JOB_REQUEUED");
    const timeoutLog = logs.find((row) => row.event === "JOB_EXECUTION_TIMEOUT");
    const meta = timeoutLog?.metadata as { jobId?: string; workerId?: string; reason?: string };
    expect(meta.jobId).toBe(jobId);
    expect(meta.workerId).toBe(workerId);
    expect(meta.reason).toBe("TIMEOUT");
    expect(await prisma.jobExecution.count({ where: { jobId } })).toBe(1);
  });

  it("detects a stale worker and retries through the existing retry engine", async () => {
    const { token } = await register();
    const { projectId, queueId } = await createProject(token, 3);
    const { jobId, workerId } = await claimRunning(projectId, queueId, token);
    await prisma.worker.update({
      where: { id: workerId },
      data: { lastHeartbeatAt: new Date(Date.now() - 60_000) },
    });
    await schedulerService.tick();
    const job = await prisma.job.findUnique({ where: { id: jobId } });
    expect(job?.status).toBe("QUEUED");
    const logs = await prisma.jobLog.findMany({ where: { jobId } });
    expect(logs.map((row) => row.event)).toContain("JOB_STALE_DETECTED");
    expect(logs.map((row) => row.event)).toContain("retry_scheduled");
  });

  it("moves a recovered job to DLQ when attempts are exhausted", async () => {
    const { token } = await register();
    const { projectId, queueId } = await createProject(token, 1);
    const { jobId, workerId } = await claimRunning(projectId, queueId, token, 50);
    await prisma.job.update({
      where: { id: jobId },
      data: { startedAt: new Date(Date.now() - 5_000) },
    });
    await prisma.worker.update({
      where: { id: workerId },
      data: { lastHeartbeatAt: new Date() },
    });
    await schedulerService.tick();
    const job = await prisma.job.findUnique({ where: { id: jobId }, include: { deadLetter: true } });
    expect(job?.status).toBe("DEAD_LETTER");
    expect(job?.deadLetter?.status).toBe("OPEN");
    const logs = await prisma.jobLog.findMany({ where: { jobId } });
    expect(logs.map((row) => row.event)).toContain("JOB_MOVED_TO_DLQ");
  });

  it("keeps heartbeat writes working after recovery", async () => {
    const { token } = await register();
    const { projectId, queueId } = await createProject(token, 1);
    const { workerId } = await claimRunning(projectId, queueId, token, 50);
    await prisma.job.updateMany({
      where: { workerId },
      data: { startedAt: new Date(Date.now() - 5_000) },
    });
    await schedulerService.tick();
    await workerRuntimeService.heartbeat(workerId, "ACTIVE");
    const worker = await prisma.worker.findUnique({ where: { id: workerId } });
    expect(worker?.lastHeartbeatAt).toBeTruthy();
    expect(Date.now() - worker!.lastHeartbeatAt!.getTime()).toBeLessThan(5_000);
  });

  it("handles a race between worker completion and recovery", async () => {
    const { token } = await register();
    const { projectId, queueId } = await createProject(token, 2);
    const { jobId, workerId, claimed } = await claimRunning(projectId, queueId, token, 50);
    await prisma.job.update({
      where: { id: jobId },
      data: { startedAt: new Date(Date.now() - 5_000) },
    });
    await prisma.worker.update({
      where: { id: workerId },
      data: { lastHeartbeatAt: new Date() },
    });

    await Promise.all([
      jobExecutionService.finalize({
        jobId,
        workerId,
        attempt: claimed!.executionAttempt,
        leaseToken: claimed!.leaseToken,
        nextStatus: "COMPLETED",
        executionStatus: "COMPLETED",
        logEvent: "completed",
        logMessage: "Handler completed",
        logLevel: "INFO",
      }),
      schedulerService.tick(),
    ]);

    const job = await prisma.job.findUnique({ where: { id: jobId }, include: { executions: true } });
    const terminal = ["COMPLETED", "QUEUED", "DEAD_LETTER", "FAILED"];
    expect(terminal).toContain(job?.status);
    if (job?.status === "COMPLETED") {
      expect(job.executions.some((row) => row.status === "COMPLETED")).toBe(true);
      expect(job.executions.some((row) => row.status === "FAILED" || row.status === "TIMED_OUT")).toBe(false);
    } else {
      expect(job?.executions.some((row) => row.status === "COMPLETED")).toBe(false);
    }
  });
});
