import request from "supertest";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/config/prisma.js";
import { organizationRepository } from "../src/repositories/organization-repository.js";
import { userRepository } from "../src/repositories/user-repository.js";
import { jobClaimService } from "../src/services/job-claim-service.js";
import { workerRuntimeService } from "../src/services/worker-runtime-service.js";
import { WorkerProcess } from "../src/workers/worker-process.js";

const app = createApp();
const createdEmails: string[] = [];
const createdSlugs: string[] = [];

function uniqueEmail(): string {
  const email = `phase7.${Date.now()}.${Math.random().toString(16).slice(2)}@example.com`;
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

async function createProject(token: string, concurrency = 1) {
  const org = await request(app)
    .post("/api/v1/organizations")
    .set(auth(token))
    .send({ name: "Claim Org", slug: `corg-${Date.now()}-${Math.random().toString(16).slice(2)}` });
  createdSlugs.push(org.body.data.organization.slug);
  const project = await request(app)
    .post("/api/v1/projects")
    .set(auth(token))
    .send({ organizationId: org.body.data.organization.id, name: "Claim Project" });
  const queue = await request(app)
    .post("/api/v1/queues")
    .set(auth(token))
    .send({ projectId: project.body.data.project.id, name: "inbox", concurrency });
  return {
    projectId: project.body.data.project.id as string,
    queueId: queue.body.data.queue.id as string,
  };
}

async function createJob(
  token: string,
  queueId: string,
  body: Record<string, unknown> = { handler: "echo", payload: {} },
) {
  const response = await request(app).post(`/api/v1/queues/${queueId}/jobs`).set(auth(token)).send(body);
  expect(response.status).toBe(201);
  return response.body.data.job as { id: string; status: string; priority: string };
}

async function registerWorker(projectId: string, name: string) {
  const worker = await workerRuntimeService.register({ projectId, name });
  await workerRuntimeService.markActive(worker.id);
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

describe("atomic claiming", () => {
  it("lets exactly one of many concurrent claimers win a single job", async () => {
    const { token } = await register();
    const { projectId, queueId } = await createProject(token, 8);
    const job = await createJob(token, queueId);

    const workers = await Promise.all(
      Array.from({ length: 12 }, (_, index) =>
        registerWorker(projectId, `race-${index}-${Date.now()}-${Math.random().toString(16).slice(2)}`),
      ),
    );

    const results = await Promise.all(workers.map((worker) => jobClaimService.claimNext(projectId, worker.id)));
    const winners = results.filter((claimed) => claimed !== null);

    expect(winners).toHaveLength(1);
    expect(winners[0]?.id).toBe(job.id);

    const row = await prisma.job.findUnique({ where: { id: job.id } });
    expect(row?.status).toBe("CLAIMED");
    expect(row?.workerId).toBe(winners[0]?.workerId);
    expect(row?.attempts).toBe(1);
    expect(row?.claimedAt).toBeTruthy();

    const executions = await prisma.jobExecution.findMany({ where: { jobId: job.id } });
    expect(executions).toHaveLength(1);
    expect(executions[0]?.status).toBe("STARTED");
    expect(executions[0]?.attempt).toBe(1);
    expect(executions[0]?.workerId).toBe(winners[0]?.workerId);
  }, 20_000);

  it("keeps a second job QUEUED when queue concurrency is 1", async () => {
    const { token } = await register();
    const { projectId, queueId } = await createProject(token, 1);
    const first = await createJob(token, queueId, { handler: "echo", payload: { n: 1 } });
    const second = await createJob(token, queueId, { handler: "echo", payload: { n: 2 } });

    const workerA = await registerWorker(projectId, `limit-a-${Date.now()}`);
    const workerB = await registerWorker(projectId, `limit-b-${Date.now()}`);

    const claimed = await jobClaimService.claimNext(projectId, workerA.id);
    const blocked = await jobClaimService.claimNext(projectId, workerB.id);

    expect(claimed?.id).toBe(first.id);
    expect(blocked).toBeNull();

    const remaining = await prisma.job.findUnique({ where: { id: second.id } });
    expect(remaining?.status).toBe("QUEUED");
    expect(remaining?.workerId).toBeNull();
  });

  it("claims CRITICAL before LOW", async () => {
    const { token } = await register();
    const { projectId, queueId } = await createProject(token, 2);
    await createJob(token, queueId, { handler: "echo", payload: {}, priority: "LOW" });
    const critical = await createJob(token, queueId, { handler: "echo", payload: {}, priority: "CRITICAL" });

    const worker = await registerWorker(projectId, `prio-${Date.now()}`);
    const claimed = await jobClaimService.claimNext(projectId, worker.id);

    expect(claimed?.id).toBe(critical.id);
  });

  it("does not claim SCHEDULED or paused-queue jobs", async () => {
    const { token } = await register();
    const { projectId, queueId } = await createProject(token, 4);
    await createJob(token, queueId, {
      kind: "DELAYED",
      handler: "sleep",
      payload: { durationMs: 10 },
      delayMs: 60_000,
    });
    const worker = await registerWorker(projectId, `skip-${Date.now()}`);
    expect(await jobClaimService.claimNext(projectId, worker.id)).toBeNull();

    const { projectId: pausedProjectId, queueId: pausedId } = await createProject(token, 1);
    await createJob(token, pausedId);
    await request(app).post(`/api/v1/queues/${pausedId}/pause`).set(auth(token));
    const pausedWorker = await registerWorker(pausedProjectId, `paused-${Date.now()}`);
    expect(await jobClaimService.claimNext(pausedProjectId, pausedWorker.id)).toBeNull();
    const pausedJob = await prisma.job.findFirst({ where: { queueId: pausedId } });
    expect(pausedJob?.status).toBe("QUEUED");
  });

  it("stops a worker at WORKER_CONCURRENCY even when the queue allows more", async () => {
    const { token } = await register();
    const { projectId, queueId } = await createProject(token, 4);
    await createJob(token, queueId, {
      handler: "sleep",
      payload: { durationMs: 400 },
      timeoutMs: 10_000,
    });
    await createJob(token, queueId, {
      handler: "sleep",
      payload: { durationMs: 400 },
      timeoutMs: 10_000,
    });

    const worker = new WorkerProcess({
      projectId,
      name: `cap-${Date.now()}`,
      pollIntervalMs: 20_000,
      heartbeatIntervalMs: 20_000,
      workerConcurrency: 1,
    });
    await worker.start();
    expect(worker.claimedJobIds).toHaveLength(1);
    expect(await worker.pollOnce()).toBe(0);
    expect(await prisma.job.count({ where: { queueId, status: "QUEUED" } })).toBe(1);
    await worker.shutdown();
  });
});
