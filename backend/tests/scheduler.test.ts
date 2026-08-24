import request from "supertest";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/config/prisma.js";
import { organizationRepository } from "../src/repositories/organization-repository.js";
import { userRepository } from "../src/repositories/user-repository.js";
import { jobClaimService } from "../src/services/job-claim-service.js";
import { schedulerService } from "../src/services/scheduler-service.js";
import { workerRuntimeService } from "../src/services/worker-runtime-service.js";

const app = createApp();
const createdEmails: string[] = [];
const createdSlugs: string[] = [];

function uniqueEmail(): string {
  const email = `phase11.${Date.now()}.${Math.random().toString(16).slice(2)}@example.com`;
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

async function createProject(token: string, maxAttempts = 1) {
  const org = await request(app)
    .post("/api/v1/organizations")
    .set(auth(token))
    .send({ name: "Sched Org", slug: `sorg-${Date.now()}-${Math.random().toString(16).slice(2)}` });
  createdSlugs.push(org.body.data.organization.slug);
  const project = await request(app)
    .post("/api/v1/projects")
    .set(auth(token))
    .send({ organizationId: org.body.data.organization.id, name: "Sched Project" });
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

describe("scheduler", () => {
  it("promotes a due DELAYED job from SCHEDULED to QUEUED", async () => {
    const { token } = await register();
    const { queueId } = await createProject(token);
    const created = await request(app)
      .post(`/api/v1/queues/${queueId}/jobs`)
      .set(auth(token))
      .send({ kind: "DELAYED", handler: "echo", payload: {}, delayMs: 60_000 });
    expect(created.body.data.job.status).toBe("SCHEDULED");

    await prisma.job.update({
      where: { id: created.body.data.job.id },
      data: { availableAt: new Date(Date.now() - 1000) },
    });

    const tick = await schedulerService.tick();
    expect(tick.promoted).toBeGreaterThanOrEqual(1);
    const job = await prisma.job.findUnique({ where: { id: created.body.data.job.id } });
    expect(job?.status).toBe("QUEUED");
    const logs = await prisma.jobLog.findMany({ where: { jobId: job!.id } });
    expect(logs.map((row) => row.event)).toContain("promoted");
  });

  it("expands a due cron definition once per tick", async () => {
    const { token } = await register();
    const { queueId } = await createProject(token);
    const created = await request(app)
      .post(`/api/v1/queues/${queueId}/jobs`)
      .set(auth(token))
      .send({
        kind: "RECURRING",
        handler: "echo",
        name: "due-now",
        cronExpression: "*/5 * * * *",
        payload: { n: 1 },
      });
    const scheduleId = created.body.data.scheduledJob.id as string;
    await prisma.scheduledJob.update({
      where: { id: scheduleId },
      data: { nextRunAt: new Date(Date.now() - 1000) },
    });

    const first = await schedulerService.tick();
    expect(first.expanded).toBeGreaterThanOrEqual(1);
    const jobs = await prisma.job.findMany({ where: { scheduledJobId: scheduleId } });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.status).toBe("QUEUED");
    expect(jobs[0]?.kind).toBe("RECURRING");

    const schedule = await prisma.scheduledJob.findUnique({ where: { id: scheduleId } });
    expect(schedule?.lastRunAt).toBeTruthy();
    expect(schedule?.nextRunAt?.getTime()).toBeGreaterThan(Date.now() - 1000);

    await schedulerService.tick();
    expect(await prisma.job.count({ where: { scheduledJobId: scheduleId } })).toBe(1);
  });

  it("requeues an orphan CLAIMED job and marks the stale worker OFFLINE", async () => {
    const { token } = await register();
    const { projectId, queueId } = await createProject(token);
    const created = await request(app)
      .post(`/api/v1/queues/${queueId}/jobs`)
      .set(auth(token))
      .send({ handler: "echo", payload: {} });
    const worker = await workerRuntimeService.register({
      projectId,
      name: `stale-${Date.now()}`,
    });
    await workerRuntimeService.markActive(worker.id);
    const claimed = await jobClaimService.claimNext(projectId, worker.id);
    expect(claimed?.id).toBe(created.body.data.job.id);

    await prisma.worker.update({
      where: { id: worker.id },
      data: { lastHeartbeatAt: new Date(Date.now() - 60_000) },
    });

    const tick = await schedulerService.tick();
    expect(tick.reclaimedJobs).toBeGreaterThanOrEqual(1);
    expect(tick.staleWorkers).toBeGreaterThanOrEqual(1);

    const job = await prisma.job.findUnique({ where: { id: created.body.data.job.id } });
    expect(job?.status).toBe("QUEUED");
    expect(job?.workerId).toBeNull();
    expect(job?.attempts).toBe(0);

    const execution = await prisma.jobExecution.findFirst({ where: { jobId: job!.id } });
    expect(execution?.status).toBe("CANCELLED");
    expect((await prisma.worker.findUnique({ where: { id: worker.id } }))?.status).toBe("OFFLINE");
  });

  it("fails an orphan RUNNING job through the DLQ path", async () => {
    const { token } = await register();
    const { projectId, queueId } = await createProject(token, 1);
    const created = await request(app)
      .post(`/api/v1/queues/${queueId}/jobs`)
      .set(auth(token))
      .send({ handler: "sleep", payload: { durationMs: 10 } });
    const worker = await workerRuntimeService.register({
      projectId,
      name: `running-stale-${Date.now()}`,
    });
    await workerRuntimeService.markActive(worker.id);
    const claimed = await jobClaimService.claimNext(projectId, worker.id);
    await prisma.job.update({
      where: { id: claimed!.id },
      data: { status: "RUNNING", startedAt: new Date() },
    });
    await prisma.worker.update({
      where: { id: worker.id },
      data: { lastHeartbeatAt: new Date(Date.now() - 60_000) },
    });

    await schedulerService.tick();
    const job = await prisma.job.findUnique({ where: { id: created.body.data.job.id } });
    expect(job?.status).toBe("DEAD_LETTER");
    const dead = await prisma.deadLetterJob.findUnique({ where: { jobId: job!.id } });
    expect(dead?.status).toBe("OPEN");
    expect(dead?.lastError).toMatch(/lease expired/i);
  });
});
